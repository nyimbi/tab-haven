'use strict';

// Weekly backup, Chrome sync, reading list, offline copies, highlights and shareable pages.
const BACKUP_EVERY = 7 * TH.DAY;
const SYNC_PREFIX = 'thSync';
// Small enough that a chunk of any characters fits Chrome's 8 KB item limit.
const SYNC_CHUNK = 1300;
// What this machine's owner agreed to stays on this machine.
const LOCAL_ONLY = ['heapEnabled', 'textIndexEnabled', 'autoSleepEnabled', 'autoSleepMinutes', 'sleepCollapsedEnabled',
  'sleepCollapsedMinutes', 'autoArchiveEnabled', 'bookmarkMirror', 'syncEnabled', 'autoBackupEnabled', 'offlineCopyEnabled'];
const syncQueue = TH.serialQueue();

const base64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(out);
};

// ---------- backup ----------
async function backupNow() {
  if (!(await has(['downloads']))) return { error: 'Downloads access is not granted.' };
  const at = Date.now();
  await chrome.downloads.download({
    url: 'data:application/json;base64,' + base64(JSON.stringify(await exportData())),
    filename: 'tab-haven/backup-' + new Date(at).toISOString().slice(0, 10) + '.json', conflictAction: 'overwrite', saveAs: false
  });
  await chrome.storage.local.set({ thLastBackup: at });
  return { ok: true };
}

async function weeklyBackup() {
  if (!(await readConfig()).autoBackupEnabled) return;
  const { thLastBackup = 0 } = await chrome.storage.local.get('thLastBackup');
  if (Date.now() - thLastBackup >= BACKUP_EVERY) await backupNow();
}

// ---------- sync ----------
const shared = (config) => Object.fromEntries(Object.entries(config).filter(([k]) => !LOCAL_ONLY.includes(k)));

// Sorted, so the same content is the same text on every machine.
const syncBody = (cfg, notes, gone) => JSON.stringify({
  config: shared(cfg),
  notes: notes.slice().sort((a, b) => (a.key < b.key ? -1 : 1)),
  gone: Object.fromEntries(Object.entries(gone).sort())
});

let syncTimer = 0;
// Notes are saved as they are typed; sync has a write limit.
function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncPush().catch(console.error), 3000);
}

function syncPush() {
  return syncQueue(async () => {
    const cfg = await readConfig();
    if (!cfg.syncEnabled) return { ok: false };
    const { thNoteGone = {} } = await chrome.storage.local.get('thNoteGone');
    const body = syncBody(cfg, await DB.all('notes'), thNoteGone);
    const { thSynced } = await chrome.storage.local.get('thSynced');
    if (body === thSynced) return { ok: true };
    const chunks = {};
    for (let i = 0; i * SYNC_CHUNK < body.length; i += 1) chunks[SYNC_PREFIX + i] = body.slice(i * SYNC_CHUNK, (i + 1) * SYNC_CHUNK);
    const stale = Object.keys(await chrome.storage.sync.get(null)).filter((k) => k.startsWith(SYNC_PREFIX) && !(k in chunks));
    try {
      await chrome.storage.sync.set(chunks);
    } catch (e) {
      return { error: 'Too much for Chrome sync (100 KB). Use a backup file instead.' };
    }
    await chrome.storage.sync.remove(stale);
    await chrome.storage.local.set({ thSynced: body });
    return { ok: true };
  });
}

function syncPull() {
  return syncQueue(async () => {
    if (!(await readConfig()).syncEnabled) return false;
    const all = await chrome.storage.sync.get(null);
    let body = '';
    for (let i = 0; all[SYNC_PREFIX + i] !== undefined; i += 1) body += all[SYNC_PREFIX + i];
    const { thSynced } = await chrome.storage.local.get('thSynced');
    if (!body || body === thSynced) return false;
    let data;
    let gone;
    try {
      const raw = JSON.parse(body);
      data = TH.parseBackup(JSON.stringify({ app: 'tab-haven', version: 1, ...raw }));
      gone = Object.fromEntries(Object.entries(raw.gone || {}).filter(([, at]) => Number.isFinite(at)));
    } catch (e) {
      return false;
    }
    if (data.config) {
      const current = await readConfig();
      await applyConfig({ ...data.config, ...Object.fromEntries(LOCAL_ONLY.map((k) => [k, current[k]])) });
    }
    const ahead = await dataQueue(async () => {
      const mine = await DB.all('notes');
      const { thNoteGone = {} } = await chrome.storage.local.get('thNoteGone');
      const merged = TH.mergeNotes(mine, thNoteGone, data.notes, gone);
      const notes = new Map(merged.notes.map((n) => [n.key, n]));
      await DB.replace('notes', mine.map((n) => n.key), merged.notes);
      await chrome.storage.local.set({ thNoteGone: merged.gone });
      const changed = new Set(mine.filter((n) => (notes.get(n.key) || {}).note !== n.note).map((n) => n.key));
      for (const n of merged.notes) if (!mine.some((m) => m.key === n.key)) changed.add(n.key);
      const entries = (await DB.all('archive')).filter((e) => changed.has(e.key));
      await DB.putMany('archive', entries.map((e) => ({ ...e, note: (notes.get(e.key) || {}).note || '' })));
      dirty();
      // Whether we hold something the other side has not seen.
      return syncBody(await readConfig(), merged.notes, merged.gone) !== body;
    });
    // Only after the merge lands: a failure above must not mark the remote body as taken.
    await chrome.storage.local.set({ thSynced: body });
    return ahead;
  });
}

// Take in what arrived, then send back anything newer that we hold.
const syncBoth = async () => ((await syncPull()) ? syncPush() : { ok: true });

// ---------- reading list ----------
async function readLater(tabIds) {
  if (!chrome.readingList || !(await has(['readingList']))) return { error: 'Reading list access is not granted.' };
  const rows = (await reopenRows(tabIds || [])).filter((r) => /^https?:/.test(r.url));
  const done = [];
  for (const row of rows) {
    const tab = await chrome.tabs.get(row.tabId).catch(() => null);
    if (!tab) continue;
    try {
      if (!(await chrome.readingList.query({ url: row.url })).length) await chrome.readingList.addEntry({ url: row.url, title: tab.title || row.url, hasBeenRead: false });
      done.push(row);
    } catch (e) {
      // Chrome refused this address, so its tab stays open.
    }
  }
  await removeTabs(done.map((r) => r.tabId));
  if (done.length) await logAction('Sent ' + done.length + ' tabs to the reading list', { type: 'reopen', rows: done });
  return { added: done.length };
}

// ---------- offline copies ----------
// Called while tabs are being archived, inside the data queue.
async function keepCopies(tabs) {
  const cfg = await readConfig();
  if (!cfg.offlineCopyEnabled || !(await has(['scripting'], WEB_ORIGINS))) return;
  for (const tab of tabs) {
    const url = TH.tabUrl(tab);
    if (tab.discarded || !/^https?:/.test(url) || TH.isDomainWhitelisted(TH.getDomain(url), cfg.textExclude)) continue;
    // A page that will not answer must not hold up the archive.
    const read = chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (limit) => ((document.body && document.body.innerText) || '').slice(0, limit), args: [TH.TEXT_LIMIT] });
    const [frame] = await withTimeout(read, 3000).catch(() => []) || [];
    if (frame && frame.result) await DB.put('pages', { key: TH.urlKey(url), url, title: tab.title || url, text: frame.result, at: Date.now(), keep: true });
  }
}

// ---------- highlights ----------
async function saveHighlight(url, title, text) {
  const quote = String(text || '').trim().slice(0, 5000);
  if (!quote || !TH.isArchivable(url)) return false;
  await DB.put('highlights', { id: newId('h'), url, title: title || url, text: quote, at: Date.now() });
  dirty();
  return true;
}

// ---------- share a group ----------
async function shareGroup(tab) {
  if (tab.groupId === -1) return false;
  const [group, members] = await Promise.all([chrome.tabGroups.get(tab.groupId), chrome.tabs.query({ groupId: tab.groupId })]);
  const title = group.title || 'Links';
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (name, text) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    },
    args: [(title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim() || 'links') + '.html', TH.shareHtml(title, members.sort((a, b) => a.index - b.index).map((t) => ({ url: TH.tabUrl(t), title: t.title })))]
  });
  return true;
}

// Opens a saved list in the current window, optionally as one group.
async function openList(text, name, windowId) {
  const urls = TH.parseLinkList(text).slice(0, 500);
  if (!urls.length) return { error: 'No web addresses in that file.' };
  const tabIds = [];
  for (const url of urls) tabIds.push((await chrome.tabs.create({ url, windowId, active: false })).id);
  if (name) await addToGroup({ tabIds, name, windowId, auto: true });
  return { opened: tabIds.length };
}

Object.assign(FEATURES, {
  openList: (m) => openList(m.text, m.name, m.windowId),
  backupNow: () => backupNow(),
  syncNow: async () => { await syncPull(); return syncPush(); },
  readLater: (m) => readLater(m.tabIds),
  deleteHighlight: (m) => DB.delMany('highlights', [m.id]).then(() => { dirty(); return { ok: true }; }),
  pageText: async (m) => ({ text: ((await DB.get('pages', TH.urlKey(m.url))) || {}).text || '' })
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync') syncBoth().catch(console.error);
  if (area !== 'local' || !changes.thConfig) return;
  const turnedOn = changes.thConfig.newValue.syncEnabled && !(changes.thConfig.oldValue || {}).syncEnabled;
  (turnedOn ? syncPull().then(syncPush) : syncPush()).catch(console.error);
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== HOURLY_ALARM) return;
  weeklyBackup().catch(console.error);
  syncPull().then(syncPush).catch(console.error);
});
