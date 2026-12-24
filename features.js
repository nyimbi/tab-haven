'use strict';

// Background features: archive, search, snooze, snapshots, nudge, page text, bookmarks.
// Loaded by background.js after shared.js, core.js and db.js; uses its readConfig and createGroup.
const DB = self.THDB;
const WEB_ORIGINS = ['http://*/*', 'https://*/*'];
const MINUTE_ALARM = 'th-minute';
const HOURLY_ALARM = 'th-hourly';
const SNAPSHOT_KEEP = 30;
const PAGE_KEEP = 3000;
const PAGE_MAX_AGE = 90 * TH.DAY;

const dataQueue = TH.serialQueue();
const ageQueue = TH.serialQueue();
let corpus = null;
const dirty = () => { corpus = null; };
const newId = (prefix) => prefix + '-' + crypto.randomUUID();
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]));

const has = (permissions, origins) => chrome.permissions.contains({ permissions, origins: origins || [] });

async function sessionStart() {
  const data = await chrome.storage.session.get('thSessionStart');
  if (data.thSessionStart) return data.thSessionStart;
  const now = Date.now();
  await chrome.storage.session.set({ thSessionStart: now });
  return now;
}

// ---------- ages ----------
function refreshAges(activatedTabId) {
  return ageQueue(async () => {
    const [tabs, rows, start] = await Promise.all([chrome.tabs.query({}), DB.all('ages'), sessionStart()]);
    const ages = byKey(rows);
    const now = Date.now();
    const next = {};
    for (const tab of tabs) {
      if (tab.incognito || !TH.isArchivable(TH.tabUrl(tab))) continue;
      const key = TH.urlKey(TH.tabUrl(tab));
      const rec = TH.updateAge(next[key] || ages[key], tab, now, start);
      if (tab.id === activatedTabId) rec.lastUsed = now;
      next[key] = rec;
    }
    await DB.putMany('ages', Object.values(next));
    const expired = rows.filter((r) => !next[r.key] && now - r.lastUsed > 180 * TH.DAY).map((r) => r.key);
    if (expired.length) await DB.delMany('ages', expired);
    return { ...ages, ...next };
  });
}

function markReviewed(tabId, undo) {
  return refreshAges().then(() => ageQueue(async () => {
    const tab = await chrome.tabs.get(tabId);
    const rec = await DB.get('ages', TH.urlKey(TH.tabUrl(tab)));
    if (rec) await DB.put('ages', { ...rec, reviewedAt: undo ? 0 : Date.now() });
    return { ok: true };
  }));
}

// Per-tab extras merged into getState.
async function tabExtras(tabs) {
  const [ageRows, noteRows] = await Promise.all([DB.all('ages'), DB.all('notes')]);
  const ages = byKey(ageRows);
  const notes = byKey(noteRows);
  const firstSeen = {};
  const tabNotes = {};
  for (const tab of tabs) {
    const key = TH.urlKey(TH.tabUrl(tab));
    if (ages[key]) firstSeen[String(tab.id)] = ages[key].firstSeen;
    if (notes[key]) tabNotes[tab.id] = notes[key].note;
  }
  return { firstSeen, notes: tabNotes };
}

// ---------- closing safely ----------
// Closing every tab would quit Chrome, so leave a blank one behind.
async function removeTabs(ids) {
  const all = await chrome.tabs.query({});
  if (all.length > 0 && all.every((t) => ids.includes(t.id))) await chrome.tabs.create({});
  const removed = [];
  for (const id of ids) {
    try {
      await chrome.tabs.remove(id);
      removed.push(id);
    } catch (e) {
      // Already gone or being dragged; its record is rolled back by the caller.
    }
  }
  return removed;
}

async function selectedTabs(tabIds) {
  const wanted = new Set(tabIds || []);
  const tabs = await chrome.tabs.query({});
  return tabs.filter((t) => wanted.has(t.id) && !t.incognito && TH.isArchivable(TH.tabUrl(t)));
}

// ---------- archive ----------
function archiveTabs(tabIds, reason) {
  return dataQueue(async () => {
    const tabs = await selectedTabs(tabIds);
    const batchId = newId('batch');
    if (tabs.length === 0) return { archived: 0, skipped: (tabIds || []).length, batchId };
    const ages = await refreshAges();
    const [groups, notes, existing] = await Promise.all([
      chrome.tabGroups.query({}).catch(() => []), DB.all('notes').then(byKey), DB.all('archive')]);
    const entries = new Map();
    for (const tab of tabs) {
      const key = TH.urlKey(TH.tabUrl(tab));
      const url = TH.tabUrl(tab);
      entries.set(url, {
        tabIds: (entries.get(url) ? entries.get(url).tabIds : []).concat(tab.id),
        entry: TH.makeArchiveEntry(tab, {
          id: newId('a'), batchId, reason, now: Date.now(), groups, record: ages[key], note: notes[key] && notes[key].note
        })
      });
    }
    // Save before closing, so a failure can never lose a page.
    await DB.putMany('archive', Array.from(entries.values(), (e) => e.entry));
    await keepCopies(tabs).catch(console.error);
    const removed = new Set(await removeTabs(tabs.map((t) => t.id)));
    const failed = [];
    const replaced = [];
    for (const [url, e] of entries) {
      if (!e.tabIds.some((id) => removed.has(id))) failed.push(e.entry.id);
      else replaced.push(...existing.filter((x) => x.url === url && x.reason !== 'bookmark').map((x) => x.id));
    }
    await DB.delMany('archive', failed.concat(replaced));
    await mirrorRemove(existing.filter((x) => replaced.includes(x.id)));
    await mirrorAdd(Array.from(entries.values(), (e) => e.entry).filter((e) => !failed.includes(e.id)));
    dirty();
    if (removed.size) await logAction('Archived ' + removed.size + ' tabs', { type: 'undoBatch', batchId });
    return { archived: removed.size, skipped: tabIds.length - removed.size, batchId };
  });
}

// `made` maps a saved unnamed group to the one rebuilt for it, for the length of one restore.
async function joinGroup(tab, row, made) {
  const { groupTitle: title, groupColor: color, groupKey: key } = row;
  if (tab.pinned || (!title && !color)) return;
  const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
  const slot = tab.windowId + ' ' + (key || color);
  const found = title ? groups.find((g) => g.title === title && (!color || g.color === color)) : groups.find((g) => g.id === made.get(slot));
  ourGrouping(tab.id);
  if (found) await chrome.tabs.group({ tabIds: [tab.id], groupId: found.id });
  else {
    const groupId = await createGroup(tab.windowId, [tab.id], title || '');
    if (color) await chrome.tabGroups.update(groupId, { color });
    made.set(slot, groupId);
  }
}

async function openTab(row, active) {
  // The page may already be open somewhere; focus that copy instead of making a duplicate.
  const open = (await chrome.tabs.query({})).find((t) => TH.urlKey(TH.tabUrl(t)) === TH.urlKey(row.url));
  if (open) {
    await focusTab(open.id, open.windowId);
    return { ...open, existing: true };
  }
  const windows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter((w) => !w.incognito);
  if (windows.length === 0) {
    const win = await chrome.windows.create({ url: row.url });
    return row.pinned ? chrome.tabs.update(win.tabs[0].id, { pinned: true }) : win.tabs[0];
  }
  const home = { windowId: (windows.find((w) => w.id === row.windowId) || windows.find((w) => w.focused) || windows[0]).id };
  return chrome.tabs.create({ ...home, url: row.url, active: !!active, pinned: !!row.pinned });
}

async function restoreEntry(entry, active, made) {
  if (entry.reason === 'bookmark' && entry.parentId && chrome.bookmarks) {
    const bookmark = { title: entry.title, url: entry.url };
    await chrome.bookmarks.create({ ...bookmark, parentId: entry.parentId })
      .catch(() => chrome.bookmarks.create(bookmark));
    return;
  }
  const tab = await openTab(entry, active);
  // An already-open page is left where it is; grouping it would pull it out of its group.
  if (!tab.existing) await joinGroup(tab, entry, made).catch(() => {});
}

function restoreArchive(filter) {
  return dataQueue(async () => {
    const entries = (await DB.all('archive')).filter(filter);
    const done = [];
    const made = new Map();
    for (const entry of entries) {
      try {
        await restoreEntry(entry, entries.length === 1, made);
        done.push(entry.id);
      } catch (e) {
        // Keep the entry if Chrome refuses to reopen it.
      }
    }
    await DB.delMany('archive', done);
    await mirrorRemove(entries.filter((e) => done.includes(e.id)));
    dirty();
    return { restored: done.length, failed: entries.length - done.length };
  });
}

async function autoArchive(preview) {
  const cfg = await readConfig();
  if (!preview && !cfg.autoArchiveEnabled) return { archived: 0 };
  const ages = await refreshAges();
  const picked = TH.autoArchiveCandidates(await chrome.tabs.query({ windowType: 'normal' }), {
    ages, now: Date.now(), sessionStart: await sessionStart(), days: cfg.autoArchiveDays, exclude: cfg.archiveExclude
  });
  if (preview) return { tabs: picked.map((t) => ({ id: t.id, title: t.title, url: t.url })) };
  if (picked.length === 0) return { archived: 0 };
  return archiveTabs(picked.map((t) => t.id), 'auto');
}

async function triage(limit) {
  const ages = await refreshAges();
  const queue = TH.triageQueue(await chrome.tabs.query({ windowType: 'normal' }), { ages, now: Date.now(), sessionStart: await sessionStart(), limit: Math.min(50, limit) });
  const [groups, notes] = await Promise.all([chrome.tabGroups.query({}).catch(() => []), DB.all('notes').then(byKey)]);
  return {
    tabs: queue.map((t) => {
      const group = groups.find((g) => g.id === t.groupId);
      const note = notes[TH.urlKey(TH.tabUrl(t))];
      return { ...t, group: group ? { title: group.title || '(unnamed group)', color: group.color } : null, note: note ? note.note : '' };
    })
  };
}

// Stored keys follow the address rule, so they are worked out again after an update.
function rekey() {
  return dataQueue(async () => {
    for (const store of ['notes', 'pages', 'archive', 'snoozed']) {
      const stale = (await DB.all(store)).filter((r) => r.url && r.key !== TH.urlKey(r.url));
      if (!stale.length) continue;
      // Notes and pages are stored under the key itself, so the old row has to go.
      const keyed = store === 'notes' || store === 'pages';
      const moved = new Map();
      for (const r of stale) {
        const next = { ...r, key: TH.urlKey(r.url) };
        const id = keyed ? next.key : next.id;
        const other = moved.get(id) || (keyed && await DB.get(store, id));
        // Two notes landing on one address are both kept.
        if (store === 'notes' && other && other.note !== next.note) next.note = other.note + '\n' + next.note;
        moved.set(id, next);
      }
      await DB.replace(store, keyed ? stale.map((r) => r.key) : [], Array.from(moved.values()));
    }
    dirty();
  });
}

// ---------- notes ----------
function setNote(url, note) {
  return dataQueue(async () => {
    if (!TH.isArchivable(url)) return { error: 'Notes need a web or file page.' };
    const key = TH.urlKey(url);
    const text = String(note || '').trim().slice(0, 2000);
    const { thNoteGone = {} } = await chrome.storage.local.get('thNoteGone');
    delete thNoteGone[key];
    if (text) await DB.put('notes', { key, url, note: text, at: Date.now() });
    else {
      await DB.delMany('notes', [key]);
      thNoteGone[key] = Date.now();
    }
    await chrome.storage.local.set({ thNoteGone });
    const archived = (await DB.all('archive')).filter((e) => e.key === key);
    await DB.putMany('archive', archived.map((e) => ({ ...e, note: text })));
    dirty();
    syncSoon();
    return { ok: true };
  });
}

// ---------- snooze ----------
function snoozeTabs(tabIds, wakeAt) {
  return dataQueue(async () => {
    if (!(wakeAt > Date.now())) return { error: 'Pick a time in the future.' };
    const tabs = await selectedTabs(tabIds);
    const notes = byKey(await DB.all('notes'));
    const groups = await chrome.tabGroups.query({}).catch(() => []);
    const rows = tabs.map((t) => {
      const url = TH.tabUrl(t);
      const key = TH.urlKey(url);
      const group = groups.find((g) => g.id === t.groupId);
      return {
        id: newId('s'), tabId: t.id, key, url, title: t.title || url, wakeAt, note: notes[key] ? notes[key].note : '',
        pinned: !!t.pinned, windowId: t.windowId, groupTitle: (group && group.title) || '', groupColor: (group && group.color) || '', groupKey: group ? String(group.id) : ''
      };
    });
    await DB.putMany('snoozed', rows);
    const removed = new Set(await removeTabs(rows.map((r) => r.tabId)));
    await DB.delMany('snoozed', rows.filter((r) => !removed.has(r.tabId)).map((r) => r.id));
    dirty();
    if (removed.size) await logAction('Snoozed ' + removed.size + ' tabs', { type: 'wakeSnoozed', ids: rows.filter((r) => removed.has(r.tabId)).map((r) => r.id) });
    return { snoozed: removed.size };
  });
}

function wakeSnoozed(filter) {
  return dataQueue(async () => {
    const made = new Map();
    const due = (await DB.all('snoozed')).filter(filter);
    const done = [];    for (const row of due) {
      try {
        const tab = await openTab(row, false);
        done.push(row.id);
        if (!tab.existing) await joinGroup(tab, row, made).catch(() => {});
      } catch (e) {
        // Retried on the next minute.
      }
    }
    if (done.length) {
      await DB.delMany('snoozed', done);
      dirty();
    }
    return { woken: done.length };
  });
}

// Push a snoozed tab's return time further out without waking it.
function extendSnoozed(ids, wakeAt) {
  return dataQueue(async () => {
    if (!(wakeAt > Date.now())) return { error: 'Pick a time in the future.' };
    const rows = (await DB.all('snoozed')).filter((s) => (ids || []).includes(s.id));
    if (!rows.length) return { error: 'Nothing to extend.' };
    await DB.putMany('snoozed', rows.map((r) => ({ ...r, wakeAt })));
    dirty();
    return { extended: rows.length };
  });
}

// ---------- snapshots ----------
function takeSnapshot(reason) {
  return dataQueue(async () => {
    const [tabs, groups, rows] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({}).catch(() => []), DB.all('snapshots')]);
    const snap = TH.buildSnapshot(tabs, groups, { id: newId('snap'), now: Date.now(), reason });
    if (snap.count === 0) return { saved: false };
    rows.sort((a, b) => b.at - a.at);
    if (reason === 'daily' && rows[0] && TH.snapshotSignature(rows[0]) === TH.snapshotSignature(snap)) return { saved: false };
    await DB.put('snapshots', snap);
    await DB.delMany('snapshots', TH.snapshotsToDrop(rows.concat(snap), SNAPSHOT_KEEP));
    return { saved: true, id: snap.id };
  });
}

async function dailySnapshot() {
  if (!(await readConfig()).snapshotsEnabled) return;
  const latest = (await DB.all('snapshots')).filter((s) => s.reason === 'daily').sort((a, b) => b.at - a.at)[0];
  if (!latest || Date.now() - latest.at >= TH.DAY) await takeSnapshot('daily');
}

async function restoreSnapshot(id) {
  const snap = await DB.get('snapshots', id);
  if (!snap) return { error: 'Snapshot not found.' };
  return openSaved(snap);
}

async function restoreLatestSnapshot() {
  const rows = await DB.all('snapshots');
  if (!rows.length) return { error: 'No snapshot yet.' };
  const latest = rows.reduce((a, b) => (b.at > a.at ? b : a));
  return restoreSnapshot(latest.id);
}

async function openSaved(snap) {
  let opened = 0;
  const made = new Map();
  for (const saved of snap.windows) {
    let windowId = null;
    for (const row of saved.tabs) {
      try {
        let tab;
        if (windowId == null) {
          const win = await chrome.windows.create({ url: row.url });
          windowId = win.id;
          tab = win.tabs[0];
          if (row.pinned) tab = await chrome.tabs.update(tab.id, { pinned: true });
        } else {
          tab = await chrome.tabs.create({ windowId, url: row.url, active: false, pinned: row.pinned });
        }
        opened += 1;
        await joinGroup({ ...tab, windowId }, row, made);
      } catch (e) {
        // One refused URL should not stop the rest.
      }
    }
  }
  return { opened };
}

// ---------- "already open" nudge ----------
// What makes a tab a copy of another, or '' for a tab that is never counted.
function duplicateKey(tab, cfg) {
  const url = TH.tabUrl(tab);
  if (!cfg.nudgeEnabled || !TH.isArchivable(url) || TH.isDomainWhitelisted(TH.getDomain(url), cfg.dupeWhitelist)) return '';
  const opts = { stripHash: cfg.stripHashForDuplicates, stripTracking: cfg.stripTrackingForDuplicates };
  return (tab.incognito ? 'private ' : '') + TH.canonicalizeUrl(url, opts);
}

async function duplicateOf(tab) {
  const cfg = await readConfig();
  const key = duplicateKey(tab, cfg);
  if (!key) return null;
  return (await chrome.tabs.query({})).find((t) => t.id !== tab.id && duplicateKey(t, cfg) === key) || null;
}

const badgeQueue = TH.serialQueue();
const badgePending = new Set();
let badgePass = null;

// Changes that arrive while a pass is waiting join it, and each pass reads the tabs once.
function updateBadges(changedTabId) {
  if (changedTabId != null) badgePending.add(changedTabId);
  if (badgePass) return badgePass;
  badgePass = badgeQueue(async () => {
    badgePass = null;
    const [data, cfg, tabs] = await Promise.all([chrome.storage.session.get('thBadged'), readConfig(), chrome.tabs.query({})]);
    const badged = new Set(data.thBadged || []);
    const check = new Set([...badged, ...badgePending]);
    badgePending.clear();
    const byId = new Map(tabs.map((t) => [t.id, t]));
    // Nothing to compare when nudges are off.
    const keys = new Map(cfg.nudgeEnabled ? tabs.map((t) => [t.id, duplicateKey(t, cfg)]) : []);
    const counts = new Map();
    for (const key of keys.values()) if (key) counts.set(key, (counts.get(key) || 0) + 1);
    for (const id of check) {
      const dup = byId.has(id) && counts.get(keys.get(id)) > 1;
      if (byId.has(id)) await chrome.action.setBadgeText({ tabId: id, ...(dup && { text: 'dup' }) }).catch(() => {});
      if (dup) badged.add(id);
      else badged.delete(id);
    }
    await chrome.storage.session.set({ thBadged: Array.from(badged) });
  });
  return badgePass;
}

async function nudgeFor(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const other = await duplicateOf(tab);
  return { other: other && { id: other.id, windowId: other.windowId, title: other.title } };
}

async function jumpToDuplicate(tabId) {
  const { other } = await nudgeFor(tabId);
  if (!other) return { ok: false };
  await focusTab(other.id, other.windowId);
  await removeTabs([tabId]);
  return { ok: true };
}

// ---------- page text (opt-in) ----------
async function indexTab(tabId) {
  const cfg = await readConfig();
  if (!cfg.textIndexEnabled || !(await has(['scripting'], WEB_ORIGINS))) return false;
  const tab = await chrome.tabs.get(tabId);
  const url = TH.tabUrl(tab);
  if (tab.incognito || tab.discarded || !/^https?:/.test(url) || TH.isDomainWhitelisted(TH.getDomain(url), cfg.textExclude)) return false;
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (limit) => ((document.body && document.body.innerText) || '').slice(0, limit),
    args: [TH.TEXT_LIMIT]
  });
  if (!frame || !frame.result) return false;
  await dataQueue(async () => {
    // The switch may have been turned off while the page was being read.
    if (!(await readConfig()).textIndexEnabled) return;
    const key = TH.urlKey(url);
    const keep = !!((await DB.get('pages', key)) || {}).keep;
    await DB.put('pages', { key, url, title: tab.title || url, text: frame.result, at: Date.now(), keep });
    dirty();
  });
  return true;
}

async function indexAllTabs() {
  let indexed = 0;
  for (const tab of await chrome.tabs.query({})) {
    if (await indexTab(tab.id).catch(() => false)) indexed += 1;
  }
  return { indexed };
}

function prunePages() {
  return dataQueue(async () => {
    const [pages, archive, tabs, cfg] = await Promise.all([DB.all('pages'), DB.all('archive'), chrome.tabs.query({}), readConfig()]);
    const kept = new Set(archive.map((e) => e.key).concat(tabs.map((t) => TH.urlKey(TH.tabUrl(t)))));
    pages.sort((a, b) => b.at - a.at);
    const gone = pages.filter((p, i) => i >= PAGE_KEEP || TH.isDomainWhitelisted(TH.getDomain(p.url), cfg.textExclude) ||
      (!kept.has(p.key) && Date.now() - p.at > PAGE_MAX_AGE) ||
      // With indexing off, only the offline copies of pages still archived or open stay.
      (!cfg.textIndexEnabled && !(p.keep && kept.has(p.key)))).map((p) => p.key);
    if (gone.length) await DB.delMany('pages', gone);
    dirty();
  });
}

// ---------- unified search ----------
async function storedCorpus() {
  if (!corpus) {
    const [archive, snoozed, notes, pages, highlights] = await Promise.all(['archive', 'snoozed', 'notes', 'pages', 'highlights'].map((s) => DB.all(s)));
    corpus = { archive, snoozed, notes: byKey(notes), pages: byKey(pages), highlights };
  }
  return corpus;
}

async function search(query, limit) {
  const q = String(query || '').trim();
  if (!q) return { results: [] };
  const data = await storedCorpus();
  const extra = (key) => ({ note: data.notes[key] && data.notes[key].note, text: data.pages[key] && data.pages[key].text });
  const own = chrome.runtime.getURL('');
  const items = (await chrome.tabs.query({})).filter((t) => !TH.tabUrl(t).startsWith(own)).map((t) => ({
    source: 'open', url: TH.tabUrl(t), title: t.title, tabId: t.id, windowId: t.windowId, at: t.lastAccessed, ...extra(TH.urlKey(TH.tabUrl(t)))
  }));
  for (const e of data.archive) items.push({ source: 'archive', url: e.url, title: e.title, id: e.id, at: e.archivedAt, ...extra(e.key), note: e.note });
  for (const s of data.snoozed) items.push({ source: 'snoozed', url: s.url, title: s.title, id: s.id, at: s.wakeAt, note: s.note });
  for (const h of data.highlights) items.push({ source: 'highlight', url: h.url, title: h.title, note: h.text, at: h.at });
  const first = q.split(/\s+/)[0];
  if (chrome.history && await has(['history'])) {
    for (const h of await chrome.history.search({ text: first, startTime: 0, maxResults: 200 })) {
      if (h.url.startsWith(own)) continue;
      items.push({ source: 'history', url: h.url, title: h.title, at: h.lastVisitTime });
    }
  }
  if (chrome.bookmarks && await has(['bookmarks'])) {
    for (const b of await chrome.bookmarks.search(first)) {
      if (b.url) items.push({ source: 'bookmark', url: b.url, title: b.title, at: b.dateAdded });
    }
  }
  return { results: TH.searchItems(q, items, limit) };
}

async function openResult(result, disposition) {
  if (result.source === 'open' && result.tabId) return focusTab(result.tabId, result.windowId);
  if (result.source === 'archive' && result.id) return restoreArchive((e) => e.id === result.id);
  if (result.source === 'snoozed' && result.id) return wakeSnoozed((s) => s.id === result.id);
  if (!TH.isArchivable(result.url)) return { error: 'Cannot open that address.' };
  if (disposition === 'currentTab') await chrome.tabs.update({ url: result.url });
  else await chrome.tabs.create({ url: result.url, active: disposition !== 'newBackgroundTab' });
  return { ok: true };
}

chrome.omnibox.setDefaultSuggestion({ description: 'Search open tabs, archive, history and bookmarks' });
chrome.omnibox.onInputChanged.addListener((text, suggest) => {
  search(text, 20).then((r) => suggest(TH.omniboxSuggestions(r.results))).catch(() => {});
});
chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  (async () => {
    if (!TH.isArchivable(text)) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('library.html?q=' + encodeURIComponent(text)) });
      return;
    }
    const open = (await chrome.tabs.query({})).find((t) => TH.urlKey(TH.tabUrl(t)) === TH.urlKey(text));
    if (open) await focusTab(open.id, open.windowId);
    else await openResult({ source: 'link', url: text }, disposition);
  })().catch(() => {});
});

// ---------- bookmarks (opt-in) ----------
async function bookmarkReport(years) {
  if (!chrome.bookmarks || !(await has(['bookmarks']))) return { error: 'Bookmark access is not granted.' };
  const tree = await chrome.bookmarks.getTree();
  return TH.analyzeBookmarks(tree, { now: Date.now(), years: Math.max(1, Number(years) || 3), skip: await mirrorSkip(tree) });
}

function archiveBookmarks(bookmarkIds) {
  return dataQueue(async () => {
    if (!chrome.bookmarks || !(await has(['bookmarks']))) return { error: 'Bookmark access is not granted.' };
    const batchId = newId('batch');
    let archived = 0;
    for (const id of bookmarkIds || []) {
      let entryId = null;
      try {
        const [b] = await chrome.bookmarks.get(id);
        if (!b || !b.url || b.unmodifiable) continue;
        entryId = newId('a');
        await DB.put('archive', {
          id: entryId, key: TH.urlKey(b.url), url: b.url, title: b.title || b.url, parentId: b.parentId,
          firstSeen: b.dateAdded || 0, lastUsed: 0, archivedAt: Date.now(), reason: 'bookmark', batchId, note: ''
        });
        await chrome.bookmarks.remove(id);
        archived += 1;
      } catch (e) {
        if (entryId) await DB.delMany('archive', [entryId]);
      }
    }
    dirty();
    return { archived, batchId };
  });
}

// ---------- backup ----------
async function exportData() {
  const [config, archive, notes, snoozed, highlights, projects] = await Promise.all([readConfig(), ...['archive', 'notes', 'snoozed', 'highlights', 'projects'].map((s) => DB.all(s))]);
  return TH.buildBackup({ config, archive, notes, snoozed, highlights, projects }, Date.now());
}

async function importData(text) {
  const data = TH.parseBackup(text);
  // What runs, reads pages or leaves this machine is a consent; an imported file cannot give it.
  if (data.config) {
    const current = await readConfig();
    await applyConfig({ ...data.config, ...Object.fromEntries(LOCAL_ONLY.map((k) => [k, current[k]])) });
  }
  await dataQueue(async () => {
    // Remember which entries already have a bookmark copy on this machine.
    const mirrored = new Map((await DB.all('archive')).map((e) => [e.id, e.mirrorId]));
    await DB.putMany('archive', data.archive.map((e) => (mirrored.get(e.id) ? { ...e, mirrorId: mirrored.get(e.id) } : e)));
    // A note already here may be newer than the file's, and nothing says which; keep it.
    const noted = new Set((await DB.all('notes')).map((n) => n.key));
    await DB.putMany('notes', data.notes.filter((n) => !noted.has(n.key)));
    // Overdue snoozed tabs would all open at once, or reopen ones already woken: file them instead.
    const due = data.snoozed.filter((s) => s.wakeAt <= Date.now());
    await DB.putMany('snoozed', data.snoozed.filter((s) => s.wakeAt > Date.now()));
    await DB.putMany('archive', due.map(({ wakeAt, ...s }) => ({ ...s, archivedAt: Date.now(), reason: 'manual', batchId: 'import' })));
    await DB.putMany('highlights', data.highlights);
    await DB.putMany('projects', data.projects);
    dirty();
  });
  return { archive: data.archive.length, notes: data.notes.length, snoozed: data.snoozed.length };
}

// ---------- topics ----------
async function groupExplicit(groups) {
  return enqueueRuleWork(async () => {
    const tabs = new Map((await chrome.tabs.query({ windowType: 'normal' })).map((t) => [t.id, t]));
    const tabIds = [];
    for (const g of groups || []) {
      const windows = new Map();
      for (const id of g.tabIds || []) {
        const t = tabs.get(id);
        if (!t || t.pinned) continue;
        if (!windows.has(t.windowId)) windows.set(t.windowId, []);
        windows.get(t.windowId).push(t);
      }
      for (const [windowId, members] of windows) {
        try {
          const done = await placeInRuleGroup(windowId, String(g.name).slice(0, 40), members);
          if (done.grouped) tabIds.push(...members.map((t) => t.id));
        } catch (e) {
          // A tab may have closed since the preview.
        }
      }
    }
    return { grouped: tabIds.length, tabIds };
  });
}

// ---------- order within groups ----------
async function arrangeGroup(groupId, order) {
  const members = await chrome.tabs.query({ groupId });
  if (members.length < 2) return null;
  const before = members.sort((a, b) => a.index - b.index).map((t) => t.id);
  const wanted = order(members).filter((id) => before.includes(id));
  const target = wanted.concat(before.filter((id) => !wanted.includes(id)));
  if (target.join() === before.join()) return null;
  const start = members[0].index;
  for (const [i, id] of target.entries()) await chrome.tabs.move(id, { index: start + i });
  // Put back any tab that Chrome dropped from the group while moving it.
  const lost = (await Promise.all(target.map((id) => chrome.tabs.get(id).catch(() => null))))
    .filter((t) => t && t.groupId !== groupId).map((t) => t.id);
  ourGrouping(lost);
  if (lost.length) await chrome.tabs.group({ groupId, tabIds: lost });
  return { groupId, tabIds: before };
}

function arrangeGroups(jobs) {
  return enqueueRuleWork(async () => {
    const previous = [];
    let failed = 0;
    for (const job of jobs) {
      try {
        const done = await arrangeGroup(job.groupId, job.order);
        if (done) previous.push(done);
      } catch (e) {
        failed += 1;
      }
    }
    return { sorted: previous.length, failed, previous };
  });
}

async function sortGroups(groupIds, how) {
  if (!Object.hasOwn(TH.GROUP_ORDERS, how)) return { error: 'Unknown order.' };
  const { firstSeen, groups } = await getState();
  const wanted = Array.isArray(groupIds) ? groupIds : groups.map((g) => g.id);
  return arrangeGroups(wanted.map((groupId) => ({ groupId, order: (tabs) => TH.groupOrder(tabs, how, firstSeen) })));
}

// ---------- page to Markdown ----------
async function pageMarkdown(tabId, folder = '', shot = false) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.discarded) return { error: 'That tab is asleep. Open it first.' };
  if (!TH.isArchivable(TH.tabUrl(tab))) return { error: 'Chrome does not allow reading this page.' };
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['page-markdown.js'] });
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: () => globalThis.thPageMarkdown() });
    const page = frame && frame.result;
    return page ? withPictures(page, tabId, folder, shot) : { error: 'The page returned nothing.' };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

// The page could not read these (mostly pictures from other sites); the worker can, given website access.
async function fetchPicture(url, limit, pageUrl) {
  if (!TH.mayFetchPicture(url, pageUrl)) return '';
  try {
    const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
    const blob = response.ok && TH.mayFetchPicture(response.url, pageUrl) && await response.blob();
    if (!blob || !blob.type.startsWith('image/') || blob.size > limit) return '';
    return await new Promise((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result);
      reader.onerror = fail;
      reader.readAsDataURL(blob);
    });
  } catch (e) {
    return '';
  }
}

// Writes one picture beside the document and returns the path to it from there, or '' if it could
// not. Named by content, so saving a page again never changes what an older copy shows.
async function filePicture(data, folder) {
  const ext = TH.pictureKind(data);
  if (!chrome.downloads || !ext) return '';
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
    const name = folder + '/' + Array.from(new Uint8Array(digest, 0, 8), (b) => b.toString(16).padStart(2, '0')).join('') + '.' + ext;
    await chrome.downloads.download({ url: data, filename: name, conflictAction: 'overwrite', saveAs: false });
    return name;
  } catch (e) {
    return '';
  }
}

async function captureShot(tabId) {
  if (!(chrome.tabs && chrome.tabs.captureVisibleTab)) return '';
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (e) { return ''; }
  const [before] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  try {
    if (!before || before.id !== tabId) {
      await chrome.tabs.update(tabId, { active: true });
      await new Promise((r) => setTimeout(r, 350));
    }
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    return '';
  } finally {
    if (before && before.id !== tabId) await chrome.tabs.update(before.id, { active: true }).catch(() => {});
  }
}

// Puts each picture under its label: a file in the page's folder, else its data, else its address.
async function withPictures({ images, extra, limit, budget, total, ...page }, tabId, folder = '', shot = false) {
  const missing = images.filter((i) => !i.data);
  const fetched = [];
  for (let n = 0; n < missing.length; n += 6) {
    fetched.push(...await Promise.all(missing.slice(n, n + 6).map((i) => fetchPicture(i.url, limit, page.url))));
  }
  missing.forEach((item, n) => {
    if (total + fetched[n].length > budget) return;
    total += fetched[n].length;
    item.data = fetched[n];
  });
  // Drawings are cleaned in the page, which has a parser; one that cannot be cleaned stays a link.
  for (const i of images) if (!TH.pictureKind(i.data)) i.data = '';
  const drawings = images.filter((i) => TH.pictureKind(i.data) === 'svg');
  if (drawings.length) {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId }, func: (list) => globalThis.thCleanDrawings(list), args: [drawings.map((i) => i.data)]
    });
    drawings.forEach((item, n) => { item.data = (frame && frame.result && frame.result[n]) || ''; });
  }
  // A picture of the page as it looked. It has to be the visible tab, so it is raised and put back.
  let shotPath = '';
  if (shot) {
    const data = await captureShot(tabId);
    if (data) {
      const imagesDir0 = page.filename.replace(/\.md$/, '') + '-images';
      shotPath = await filePicture(data, folder ? folder + '/' + imagesDir0 : imagesDir0);
    }
  }
  const imagesDir = page.filename.replace(/\.md$/, '') + '-images';
  const downloadDir = folder ? folder + '/' + imagesDir : imagesDir;
  // One at a time: each is a download.
  const places = [];
  for (const i of images) places.push((await filePicture(i.data, downloadDir)) || i.data || i.url || '#not-saved');
  if (shotPath) {
    const cut = page.markdown.indexOf('\n\n');
    page.markdown = page.markdown.slice(0, cut) + '\n\n![Screenshot of the page][shot]' + page.markdown.slice(cut);
    images.push({ label: 'shot' });
    places.push(shotPath);
  }
  if (extra) page.markdown += '\n*' + extra + ' more pictures were not saved.*\n';
  // Inside a saved folder the link is relative to the document; at the root the path is the link.
  const links = places.map((p) => (folder && p.startsWith(folder + '/')) ? p.slice(folder.length + 1) : p);
  const definitions = images.length ? images.map((i, n) => '[' + i.label + ']: ' + links[n]).join('\n') : '';
  return definitions ? { ...page, markdown: page.markdown + '\n' + definitions + '\n' } : page;
}

// ---------- add selected tabs to a group ----------
const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

function addToGroup(msg) {
  return enqueueRuleWork(async () => {
    const wanted = new Set(msg.tabIds || []);
    const all = await chrome.tabs.query({ windowType: 'normal' });
    const groups = await chrome.tabGroups.query({});
    const snapshot = (list) => list.map((t) => {
      const g = groups.find((x) => x.id === t.groupId);
      return { id: t.id, windowId: t.windowId, index: t.index, group: g ? { id: g.id, title: g.title || '', color: g.color, collapsed: g.collapsed } : null };
    });
    if (msg.ungroup) {
      const members = all.filter((t) => wanted.has(t.id) && t.groupId !== -1);
      if (members.length === 0) return { error: 'None of those tabs are in a group.' };
      const previous = snapshot(members);
      await chrome.tabs.ungroup(members.map((t) => t.id));
      return { grouped: members.length, skipped: wanted.size - members.length, name: '', previous };
    }
    const target = msg.groupId != null ? groups.find((g) => g.id === msg.groupId) : null;
    if (msg.groupId != null && !target) return { error: 'That group no longer exists.' };
    const name = String(msg.name || '').trim().slice(0, 40);
    if (!target && !name) return { error: 'Give the group a name.' };
    const windowId = target ? target.windowId : msg.windowId;
    const home = all.find((t) => t.windowId === windowId);
    if (windowId != null && !home) return { error: 'That window no longer exists.' };

    // Pinned tabs stay pinned, and Chrome cannot move tabs into or out of incognito.
    const tabs = all.filter((t) => wanted.has(t.id) && !t.pinned && (!home || t.incognito === home.incognito) &&
      !(target && t.groupId === target.id));
    if (tabs.length === 0) return { error: 'None of the selected tabs can be added. Pinned tabs and tabs already there are left alone.' };
    const before = snapshot(tabs);

    const buckets = new Map();
    for (const t of tabs) {
      const key = windowId != null ? windowId : t.windowId;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(t);
    }
    let grouped = 0;
    if (msg.auto) ourGrouping(tabs.map((t) => t.id));
    for (const [dest, members] of buckets) {
      for (const t of members) if (t.windowId !== dest) await chrome.tabs.move(t.id, { windowId: dest, index: -1 });
      const ids = members.map((t) => t.id);
      if (target) {
        await chrome.tabs.group({ groupId: target.id, tabIds: ids });
      } else {
        // Without a forced window, a window that already has a group of this name takes the tabs.
        const same = windowId == null && groups.find((g) => g.windowId === dest && g.title === name);
        const groupId = same ? same.id : await createGroup(dest, ids, name);
        if (same) await chrome.tabs.group({ groupId, tabIds: ids });
        else if (GROUP_COLORS.includes(msg.color)) await chrome.tabGroups.update(groupId, { color: msg.color });
      }
      grouped += ids.length;
    }
    await logAction('Grouped ' + grouped + ' tabs', { type: 'undoAddToGroup', previous: before });
    return { grouped, skipped: wanted.size - grouped, name: target ? target.title : name, previous: before };
  });
}

// Folds whole groups into one, which keeps its name, colour and window. Members are read
// here so that tabs hidden from the dashboard come along too.
async function mergeGroups(msg) {
  const sources = new Set((msg.groupIds || []).filter((id) => id !== msg.intoId));
  const tabIds = (await chrome.tabs.query({ windowType: 'normal' })).filter((t) => sources.has(t.groupId)).map((t) => t.id);
  if (tabIds.length === 0) return { error: 'Choose at least two groups to merge.' };
  const r = await addToGroup({ tabIds, groupId: msg.intoId, auto: true });
  return r.error ? r : { ...r, merged: sources.size + 1 };
}

// Puts each tab back in its window, position and group.
function undoAddToGroup(previous) {
  return enqueueRuleWork(async () => {
    ourGrouping((previous || []).map((r) => r.id));
    const rows = [];
    for (const row of previous || []) {
      const tab = await chrome.tabs.get(row.id).catch(() => null);
      if (tab) rows.push({ ...row, now: tab });
    }
    rows.sort((a, b) => a.windowId - b.windowId || a.index - b.index);
    const grouped = rows.filter((r) => r.now.groupId !== -1).map((r) => r.id);
    if (grouped.length) await chrome.tabs.ungroup(grouped);

    const windows = new Set((await chrome.windows.getAll()).map((w) => w.id));
    const reopened = new Map();
    const place = async () => {
      for (const r of rows) {
        let windowId = reopened.get(r.windowId) || r.windowId;
        if (!windows.has(windowId)) {
          // Moving every tab out closed the window, so open it again around the first one.
          windowId = (await chrome.windows.create({ tabId: r.id, focused: false })).id;
          windows.add(windowId);
          reopened.set(r.windowId, windowId);
        }
        await chrome.tabs.move(r.id, { windowId, index: r.index });
      }
    };
    await place();

    const sets = new Map();
    for (const r of rows) {
      if (!r.group) continue;
      if (!sets.has(r.group.id)) sets.set(r.group.id, { group: r.group, windowId: reopened.get(r.windowId) || r.windowId, ids: [] });
      sets.get(r.group.id).ids.push(r.id);
    }
    for (const [groupId, set] of sets) {
      const alive = await chrome.tabGroups.get(groupId).catch(() => null);
      if (alive) {
        await chrome.tabs.group({ groupId, tabIds: set.ids });
      } else {
        const made = await createGroup(set.windowId, set.ids, set.group.title);
        await chrome.tabGroups.update(made, { color: set.group.color, collapsed: set.group.collapsed });
      }
    }
    // Joining a group can shift tabs; settle positions, then drop any accidental membership.
    await place();
    for (const r of rows) {
      const tab = await chrome.tabs.get(r.id).catch(() => null);
      if (tab && !r.group && tab.groupId !== -1) await chrome.tabs.ungroup(r.id).catch(() => {});
    }
    return { restored: rows.length };
  });
}

// ---------- where groups sit in the strip ----------
async function stripGroups() {
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  const found = new Map();
  for (const t of tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index)) {
    if (t.groupId === -1) continue;
    if (!found.has(t.groupId)) found.set(t.groupId, { groupId: t.groupId, windowId: t.windowId, index: t.index, size: 0 });
    found.get(t.groupId).size += 1;
  }
  return { tabs, groups: Array.from(found.values()) };
}

// Moves every window's groups together, after the pinned tabs or at the end, keeping their order.
function placeGroups(where) {
  return enqueueRuleWork(async () => {
    const { tabs, groups } = await stripGroups();
    const previous = [];
    let failed = 0;
    for (const windowId of new Set(groups.map((g) => g.windowId))) {
      const titles = new Map((await chrome.tabGroups.query({ windowId })).map((g) => [g.id, g.title]));
      const mine = TH.familyOrder(groups.filter((g) => g.windowId === windowId).map((g) => ({ ...g, title: titles.get(g.groupId) || '' })));
      const total = tabs.filter((t) => t.windowId === windowId).length;
      let next = where === 'first' ? tabs.filter((t) => t.windowId === windowId && t.pinned).length
        : total - mine.reduce((n, g) => n + g.size, 0);
      if (mine.every((g, i) => g.index === next + mine.slice(0, i).reduce((n, x) => n + x.size, 0))) continue;
      for (const g of mine) {
        try {
          await chrome.tabGroups.move(g.groupId, { index: where === 'first' ? next : -1 });
          next += g.size;
          previous.push({ groupId: g.groupId, index: g.index });
        } catch (e) {
          failed += 1;
        }
      }
    }
    return { moved: previous.length, failed, previous };
  });
}

// Puts groups back where they were. A group cannot be moved into the middle of another, so groups
// returning leftwards go leftmost first, and groups returning rightwards go rightmost first.
function restoreGroups(previous) {
  return enqueueRuleWork(async () => {
    const now = new Map((await stripGroups()).groups.map((g) => [g.groupId, g.index]));
    const rows = (previous || []).filter((r) => now.has(r.groupId));
    const leftward = rows.filter((r) => r.index < now.get(r.groupId)).sort((a, b) => a.index - b.index);
    const rightward = rows.filter((r) => r.index > now.get(r.groupId)).sort((a, b) => b.index - a.index);
    let failed = 0;
    for (const row of leftward.concat(rightward)) {
      await chrome.tabGroups.move(row.groupId, { index: row.index }).catch(() => { failed += 1; });
    }
    return { restored: rows.length - failed, failed };
  });
}

// Text as a download from the worker: a data URL, capped, so a huge page is refused rather than lost.
const DOWNLOAD_TEXT_LIMIT = 1_500_000;
async function downloadText(name, text, mime = 'text/markdown') {
  const body = String(text || '');
  if (body.length > DOWNLOAD_TEXT_LIMIT) throw new Error('That is too large to save as one file (over 1.5 MB).');
  if (!chrome.downloads) throw new Error('Downloads are not available.');
  await chrome.downloads.download({ url: 'data:' + mime + ';charset=utf-8,' + encodeURIComponent(body), filename: name, conflictAction: 'uniquify', saveAs: false });
  return name;
}

// One folder per run: a file and an image folder per page, plus an index.
async function savePages(m) {
  const ids = new Set((m.tabIds || []).filter((n) => Number.isInteger(n)));
  const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((t) => (m.all ? TH.isArchivable(TH.tabUrl(t)) : ids.has(t.id)));
  if (!tabs.length) return { error: 'Nothing selected.' };
  if (tabs.length > 50) return { error: 'At most 50 tabs at a time.' };
  const root = 'tab-haven/saved/' + TH.fileStamp(new Date());
  // A screenshot raises each tab in turn; that is fine for a handful, not for fifty.
  const shots = m.shots !== false && tabs.length <= 12;
  const rows = [];
  const failed = [];
  for (const [n, tab] of tabs.entries()) {
    if (!TH.isArchivable(TH.tabUrl(tab))) {
      failed.push({ title: tab.title || tab.url, error: 'Chrome does not allow reading this page.' });
      continue;
    }
    const dir = root + '/' + String(n + 1).padStart(2, '0') + '-' + TH.safeName(tab.title || TH.getDomain(TH.tabUrl(tab)), 40);
    const page = await pageMarkdown(tab.id, dir, shots);
    if (page.error) {
      failed.push({ title: tab.title || tab.url, error: page.error });
      continue;
    }
    try {
      const file = dir + '/' + page.filename;
      await downloadText(file, page.markdown);
      rows.push({ title: page.title, url: page.url, file });
    } catch (e) {
      failed.push({ title: tab.title || tab.url, error: String((e && e.message) || e) });
    }
  }
  if (!rows.length) return { error: failed.length ? 'Nothing was saved: ' + failed.map((f) => f.error).join('; ') : 'Nothing to save.', failed };
  const index = '# Saved pages, ' + new Date().toISOString().slice(0, 10) + (shots ? '' : ' (no screenshots: too many tabs at once)') + '\n\n' +
    rows.map((r) => '- [' + r.title.replace(/[[\]]/g, '') + '](' + encodeURI(r.file.slice(root.length + 1)) + ') - ' + r.url).join('\n') + '\n';
  await downloadText(root + '/index.md', index);
  return { folder: root, saved: rows.length, failed };
}

const FEATURES = {
  placeGroups: (m) => placeGroups(m.where === 'last' ? 'last' : 'first'),
  restoreGroups: (m) => restoreGroups(m.previous),
  addToGroup: (m) => addToGroup(m),
  mergeGroups: (m) => mergeGroups(m),
  undoAddToGroup: (m) => undoAddToGroup(m.previous),
  pageMarkdown: (m) => pageMarkdown(m.tabId, '', m.shot === true),
  savePages: (m) => savePages(m),
  sortGroups: (m) => sortGroups(m.groupIds, m.how),
  restoreOrder: (m) => arrangeGroups((m.previous || []).map((p) => ({ groupId: p.groupId, order: () => p.tabIds }))),
  groupExplicit: (m) => groupExplicit(m.groups),
  archiveTabs: (m) => archiveTabs(m.tabIds || [], m.reason === 'triage' ? 'triage' : 'manual'),
  restoreArchive: (m) => restoreArchive((e) => (m.ids || []).includes(e.id)),
  undoBatch: (m) => restoreArchive((e) => e.batchId === m.batchId),
  deleteArchive: (m) => dataQueue(async () => {
    const gone = (await DB.all('archive')).filter((e) => (m.ids || []).includes(e.id));
    await DB.delMany('archive', gone.map((e) => e.id));
    await mirrorRemove(gone);
    dirty();
    return { ok: true };
  }),
  autoArchivePreview: () => autoArchive(true),
  runAutoArchive: () => autoArchive(false),
  triage: (m) => triage(m.limit),
  keepTab: (m) => markReviewed(m.tabId, m.undo),
  setNote: (m) => setNote(m.url, m.note),
  snoozeTabs: (m) => snoozeTabs(m.tabIds || [], m.wakeAt),
  wakeSnoozed: (m) => wakeSnoozed((s) => (m.ids || []).includes(s.id)),
  extendSnoozed: (m) => extendSnoozed(m.ids || [], m.wakeAt),
  takeSnapshot: () => takeSnapshot('manual'),
  restoreSnapshot: (m) => restoreSnapshot(m.id),
  restoreLatestSnapshot: () => restoreLatestSnapshot(),
  deleteSnapshots: (m) => DB.delMany('snapshots', m.ids || []).then(() => ({ ok: true })),
  nudge: (m) => nudgeFor(m.tabId),
  jumpToDuplicate: (m) => jumpToDuplicate(m.tabId),
  indexAllTabs: () => indexAllTabs(),
  clearPageText: () => dataQueue(() => DB.clear('pages').then(() => { dirty(); return { ok: true }; })),
  search: (m) => search(m.query, m.limit),
  openResult: (m) => openResult(m.result || {}, m.disposition),
  bookmarkReport: (m) => bookmarkReport(m.years),
  archiveBookmarks: (m) => archiveBookmarks(m.ids || []),
  exportData: () => exportData(),
  importData: (m) => importData(m.text)
};

// ---------- scheduling and events ----------
async function ensureAlarms() {
  if (!(await chrome.alarms.get(MINUTE_ALARM))) await chrome.alarms.create(MINUTE_ALARM, { periodInMinutes: 1 });
  if (!(await chrome.alarms.get(HOURLY_ALARM))) await chrome.alarms.create(HOURLY_ALARM, { delayInMinutes: 5, periodInMinutes: 60 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === MINUTE_ALARM) wakeSnoozed((s) => s.wakeAt <= Date.now()).catch(console.error);
  if (alarm.name === HOURLY_ALARM) {
    (async () => {
      await dailySnapshot();
      await autoArchive(false);
      await prunePages();
    })().catch(console.error);
  }
});

chrome.tabs.onActivated.addListener((info) => { refreshAges(info.tabId).catch(() => {}); });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url) updateBadges(tabId).catch(() => {});
  if (change.status === 'complete') {
    refreshAges().catch(() => {});
    updateBadges(tabId).catch(() => {});
    indexTab(tabId).catch(() => {});
  }
});
chrome.tabs.onRemoved.addListener(() => { updateBadges().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: '#A06A2C' });
  rekey().then(refreshAges).then(dailySnapshot).catch(console.error);
});
chrome.runtime.onStartup.addListener(() => { refreshAges().catch(console.error); });
sessionStart().then(ensureAlarms).catch(console.error);
