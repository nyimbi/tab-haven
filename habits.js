'use strict';

// Tab budget, trails, jump back, and the Tidy view.
const CAME_FROM = 'thCameFrom';
const CAME_FROM_KEEP = 2000;
const habitQueue = TH.serialQueue();

// ---------- tab budget ----------
async function budgetExcess() {
  const cfg = await readConfig();
  return cfg.tabBudgetEnabled ? TH.excessTabs(await chrome.tabs.query({ windowType: 'normal' }), cfg.tabBudget) : [];
}

// The global badge, so a tab's own "dup" mark still wins.
function updateBudgetBadge() {
  return habitQueue(async () => {
    const over = (await budgetExcess()).length;
    await chrome.action.setBadgeText({ text: over ? '+' + over : '' });
  });
}

async function archiveExcess() {
  const ids = (await budgetExcess()).map((t) => t.id);
  return ids.length ? archiveTabs(ids, 'manual') : { archived: 0 };
}

// ---------- which page opened which ----------
// Once per tab: only its first page came from the tab that opened it.
function recordTrail(tabId, url, openerTabId) {
  return habitQueue(async () => {
    const { thTrailed = [] } = await chrome.storage.session.get('thTrailed');
    if (thTrailed.includes(tabId) || !TH.isArchivable(url)) return;
    const opener = await chrome.tabs.get(openerTabId).catch(() => null);
    if (!opener || opener.incognito || !TH.isArchivable(TH.tabUrl(opener))) return;
    await chrome.storage.session.set({ thTrailed: thTrailed.concat(tabId).slice(-CAME_FROM_KEEP) });
    const key = TH.urlKey(url);
    const from = TH.urlKey(TH.tabUrl(opener));
    if (key === from) return;
    const map = (await chrome.storage.local.get(CAME_FROM))[CAME_FROM] || {};
    delete map[key];
    map[key] = from;
    const keys = Object.keys(map);
    for (const old of keys.slice(0, Math.max(0, keys.length - CAME_FROM_KEEP))) delete map[old];
    await chrome.storage.local.set({ [CAME_FROM]: map });
  });
}

// ---------- back to the previous tab ----------
function remember(tabId) {
  return habitQueue(async () => {
    const { thRecent = [] } = await chrome.storage.session.get('thRecent');
    if (thRecent[0] !== tabId) await chrome.storage.session.set({ thRecent: [tabId, ...thRecent.filter((id) => id !== tabId)].slice(0, 20) });
  });
}

async function jumpBack() {
  const [current] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const { thRecent = [] } = await chrome.storage.session.get('thRecent');
  for (const id of thRecent) {
    if (current && id === current.id) continue;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab) return focusTab(tab.id, tab.windowId);
  }
  return { ok: false };
}

// ---------- tidy ----------
async function tidyReport() {
  const own = chrome.runtime.getURL('');
  const tabs = (await chrome.tabs.query({ windowType: 'normal' }))
    .map((t) => ({ ...t, url: TH.tabUrl(t) })).filter((t) => !t.incognito && !t.url.startsWith(own) && TH.isArchivable(t.url));
  const [pages, stored, cfg] = await Promise.all([DB.all('pages'), chrome.storage.local.get([CAME_FROM]), readConfig()]);
  const text = new Map(pages.map((p) => [p.key, p.text]));
  const brief = (t) => ({ id: t.id, title: t.title || t.url, url: t.url, pinned: t.pinned });
  const byId = new Map(tabs.map((t) => [t.id, t]));
  return {
    near: TH.nearDuplicates(tabs.map((t) => ({ id: t.id, url: t.url, title: t.title, text: text.get(TH.urlKey(t.url)) })))
      .map((ids) => ids.map((id) => byId.get(id)).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0)).map(brief)),
    finished: tabs.filter((t) => !t.pinned && !t.active && TH.finishedKind(t)).map((t) => ({ ...brief(t), kind: TH.finishedKind(t) })),
    trails: TH.trails(tabs, stored[CAME_FROM] || {}).map((g) => ({ title: g.title, tabs: g.tabs.map(brief) })),
    suggestions: await ruleSuggestions(),
    over: (cfg.tabBudgetEnabled ? TH.excessTabs(tabs, cfg.tabBudget) : []).map(brief)
  };
}

// ---------- projects ----------
function saveProject(name, windowId, putAway) {
  return habitQueue(async () => {
    const title = String(name || '').trim().slice(0, 60);
    if (!title) return { error: 'Give the project a name.' };
    const [tabs, groups] = await Promise.all([chrome.tabs.query({ windowId }), chrome.tabGroups.query({ windowId })]);
    const own = chrome.runtime.getURL('');
    const mine = tabs.filter((t) => !t.incognito && !TH.tabUrl(t).startsWith(own) && TH.isArchivable(TH.tabUrl(t)));
    if (!mine.length) return { error: 'That window has no tabs that can be saved.' };
    const project = { ...TH.buildSnapshot(mine, groups, { id: newId('p'), now: Date.now(), reason: 'project' }), name: title };
    // Saved before anything is closed.
    await DB.put('projects', project);
    if (putAway) await removeTabs(mine.map((t) => t.id));
    return { saved: project.count, id: project.id };
  });
}

async function openProject(id) {
  const project = await DB.get('projects', id);
  return project ? openSaved(project) : { error: 'Project not found.' };
}

// ---------- rules from habit ----------
function learnGrouping(tabId) {
  return habitQueue(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.incognito || tab.groupId === -1) return;
    const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
    const domain = TH.safeHostname(TH.tabUrl(tab)) && TH.getDomain(TH.tabUrl(tab));
    // A group named after the site teaches nothing.
    if (!group || !group.title || !domain || group.title.toLowerCase() === domain) return;
    const { thLearned = [] } = await chrome.storage.session.get('thLearned');
    const mark = tabId + ' ' + group.title;
    if (thLearned.includes(mark)) return;
    await chrome.storage.session.set({ thLearned: thLearned.concat(mark).slice(-2000) });
    const { thHabits = {} } = await chrome.storage.local.get('thHabits');
    const sites = thHabits[domain] || (thHabits[domain] = {});
    sites[group.title] = (sites[group.title] || 0) + 1;
    await chrome.storage.local.set({ thHabits });
  });
}

async function ruleSuggestions() {
  const [{ thHabits = {} }, cfg] = await Promise.all([chrome.storage.local.get('thHabits'), readConfig()]);
  return TH.suggestRules(thHabits, cfg.groupRules);
}

async function acceptRule(domain, group) {
  const cfg = await readConfig();
  await applyConfig({ groupRules: cfg.groupRules.concat({ id: newId('rule'), name: domain, match: 'domain', pattern: domain, groupName: group, enabled: true, auto: true }) });
  return { ok: true };
}

// ---------- group by date opened ----------
async function groupByDate(windowId, tabIds) {
  const [ages, seen, tabs] = await Promise.all([refreshAges(), readFirstSeen(), chrome.tabs.query({ windowId })]);
  const buckets = new Map();
  for (const t of tabs.filter((x) => tabIds.includes(x.id))) {
    const age = ages[TH.urlKey(TH.tabUrl(t))];
    const name = TH.dateBucket((age && age.firstSeen) || seen[t.id] || Date.now(), Date.now());
    buckets.set(name, (buckets.get(name) || []).concat(t.id));
  }
  const groups = await chrome.tabGroups.query({ windowId });
  let ok = buckets.size > 0;
  for (const [name, ids] of buckets) {
    const found = groups.find((g) => g.title === name);
    const r = await addToGroup(found ? { tabIds: ids, groupId: found.id } : { tabIds: ids, name, windowId });
    ok = ok && !r.error;
  }
  return ok;
}

// ---------- windows ----------
async function windowList() {
  const [windows, groups, { thWindowNames = {} }] = await Promise.all([
    chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }), chrome.tabGroups.query({}), chrome.storage.local.get('thWindowNames')]);
  return {
    windows: windows.filter((w) => !w.incognito).map((w, i) => ({
      id: w.id, name: thWindowNames[w.id] || 'Window ' + (i + 1),
      tabs: w.tabs.map((t) => ({ id: t.id, title: t.title || TH.tabUrl(t), groupId: t.groupId, pinned: t.pinned })),
      groups: groups.filter((g) => g.windowId === w.id).map((g) => ({ id: g.id, title: g.title || '(unnamed group)', color: g.color }))
    }))
  };
}

function nameWindow(windowId, name) {
  return habitQueue(async () => {
    const [{ thWindowNames = {} }, windows] = await Promise.all([chrome.storage.local.get('thWindowNames'), chrome.windows.getAll()]);
    // Window ids are not reused after a restart, so old names are dropped.
    const live = new Set(windows.map((w) => String(w.id)));
    for (const id of Object.keys(thWindowNames)) if (!live.has(id)) delete thWindowNames[id];
    thWindowNames[windowId] = String(name || '').trim().slice(0, 60);
    await chrome.storage.local.set({ thWindowNames });
    return { ok: true };
  });
}

async function moveToWindow(msg) {
  const windowId = msg.windowId === 'new' ? null : Number(msg.windowId);
  const ids = msg.groupId != null ? (await chrome.tabs.query({ groupId: msg.groupId })).map((t) => t.id) : msg.tabIds || [];
  const tabs = (await chrome.tabs.query({})).filter((t) => ids.includes(t.id) && !t.incognito && t.windowId !== windowId);
  if (!tabs.length) return { moved: 0 };
  let dest = windowId;
  let blank = null;
  if (dest == null) {
    const made = await chrome.windows.create({ focused: false });
    dest = made.id;
    blank = made.tabs[0].id;
  }
  if (msg.groupId != null) await chrome.tabGroups.move(msg.groupId, { windowId: dest, index: -1 });
  else {
    for (const t of tabs) {
      await chrome.tabs.move(t.id, { windowId: dest, index: -1 });
      if (t.pinned) await chrome.tabs.update(t.id, { pinned: true });
    }
  }
  if (blank != null) await chrome.tabs.remove(blank);
  return { moved: tabs.length, windowId: dest };
}

// ---------- sleeping collapsed groups ----------
function noteCollapsed(group) {
  return habitQueue(async () => {
    const { thCollapsed = {} } = await chrome.storage.session.get('thCollapsed');
    if (!group.collapsed) delete thCollapsed[group.id];
    else if (!thCollapsed[group.id]) thCollapsed[group.id] = Date.now();
    await chrome.storage.session.set({ thCollapsed });
  });
}

async function sleepCollapsed(now) {
  const cfg = await readConfig();
  if (!cfg.sleepCollapsedEnabled) return { discarded: 0 };
  const { thCollapsed = {} } = await chrome.storage.session.get('thCollapsed');
  let discarded = 0;
  for (const group of await chrome.tabGroups.query({ collapsed: true })) {
    if (!thCollapsed[group.id] || now - thCollapsed[group.id] < cfg.sleepCollapsedMinutes * 60000) continue;
    const ids = (await chrome.tabs.query({ groupId: group.id })).filter((t) => !t.active && !t.audible && !t.discarded).map((t) => t.id);
    if (ids.length) discarded += (await discardTabs(ids)).discarded;
  }
  return { discarded };
}

// ---------- recent bulk actions ----------
function logAction(label, undo) {
  return habitQueue(async () => {
    const { thHistory = [] } = await chrome.storage.local.get('thHistory');
    await chrome.storage.local.set({ thHistory: [{ id: newId('h'), at: Date.now(), label, undo }, ...thHistory].slice(0, 30) });
  });
}

const reopenRows = async (ids) => {
  const [tabs, groups] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({})]);
  return tabs.filter((t) => ids.includes(t.id) && !t.incognito && TH.isArchivable(TH.tabUrl(t))).map((t) => {
    const g = groups.find((x) => x.id === t.groupId);
    return { tabId: t.id, url: TH.tabUrl(t), pinned: t.pinned, windowId: t.windowId, groupTitle: (g && g.title) || '', groupColor: (g && g.color) || '', groupKey: g ? String(g.id) : '' };
  });
};

async function reopen(rows) {
  const made = new Map();
  for (const row of rows || []) {
    const tab = await openTab(row, false);
    await joinGroup(tab, row, made).catch(() => {});
  }
  return { restored: (rows || []).length };
}

async function undoAction(id) {
  const { thHistory = [] } = await chrome.storage.local.get('thHistory');
  const entry = thHistory.find((h) => h.id === id);
  if (!entry) return { error: 'That action is no longer listed.' };
  const result = entry.undo.type === 'reopen' ? await reopen(entry.undo.rows) : await FEATURES[entry.undo.type](entry.undo);
  if (result && result.error) return result;
  await habitQueue(async () => {
    const now = (await chrome.storage.local.get('thHistory')).thHistory || [];
    await chrome.storage.local.set({ thHistory: now.filter((h) => h.id !== id) });
  });
  return { ok: true };
}

// ---------- digest and memory ----------
function countOpened() {
  return habitQueue(async () => {
    const { thOpened = {} } = await chrome.storage.local.get('thOpened');
    const day = new Date().toISOString().slice(0, 10);
    thOpened[day] = (thOpened[day] || 0) + 1;
    await chrome.storage.local.set({ thOpened: Object.fromEntries(Object.entries(thOpened).sort().slice(-14)) });
  });
}

async function insights(measure) {
  const [tabs, ages, archive, { thOpened = {} }, cfg, canMeasure] = await Promise.all([
    chrome.tabs.query({ windowType: 'normal' }), refreshAges(), DB.all('archive'), chrome.storage.local.get('thOpened'), readConfig(), hasDebuggerPermission()]);
  const mine = tabs.filter((t) => !t.incognito);
  const heap = {};
  if (measure && canMeasure && cfg.heapEnabled) {
    const { results } = await measureHeapForTabs(mine.filter((t) => !t.discarded).map((t) => t.id));
    for (const [id, r] of Object.entries(results)) heap[id] = r.usedSize || 0;
  }
  const d = TH.digest({ opened: thOpened, archive, tabs: mine, ages }, Date.now());
  return {
    ...d, untouched: d.untouched.map((t) => ({ id: t.id, title: t.title, url: TH.tabUrl(t) })),
    sites: TH.siteReport(mine, heap), canMeasure: canMeasure && cfg.heapEnabled
  };
}

Object.assign(FEATURES, {
  insights: (m) => insights(m.measure),
  saveProject: (m) => saveProject(m.name, m.windowId, m.putAway),
  openProject: (m) => openProject(m.id),
  deleteProject: (m) => DB.delMany('projects', [m.id]).then(() => ({ ok: true })),
  acceptRule: (m) => acceptRule(m.domain, m.group),
  windowList: () => windowList(),
  nameWindow: (m) => nameWindow(m.windowId, m.name),
  moveToWindow: (m) => moveToWindow(m),
  sleepCollapsed: (m) => sleepCollapsed(m.now || Date.now()),
  history: async () => ({ items: ((await chrome.storage.local.get('thHistory')).thHistory || []).map(({ id, at, label }) => ({ id, at, label })) }),
  undoAction: (m) => undoAction(m.id),
  tidy: () => tidyReport(),
  budget: async () => ({ excess: (await budgetExcess()).length }),
  archiveExcess: () => archiveExcess(),
  getNote: async (m) => ({ note: ((await DB.get('notes', TH.urlKey(m.url))) || {}).note || '' }),
  jumpBack: () => jumpBack()
});

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId != null && tab.pendingUrl && !tab.incognito) recordTrail(tab.id, tab.pendingUrl, tab.openerTabId).catch(console.error);
  updateBudgetBadge().catch(console.error);
  if (!tab.incognito) countOpened().catch(console.error);
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  const url = change.url || (change.status === 'complete' && tab.url);
  if (url && tab.openerTabId != null && !tab.incognito) recordTrail(tabId, url, tab.openerTabId).catch(console.error);
});
chrome.tabs.onRemoved.addListener(() => { updateBudgetBadge().catch(console.error); });
chrome.tabs.onActivated.addListener((info) => { remember(info.tabId).catch(console.error); });
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId < 0) return;
  chrome.tabs.query({ active: true, windowId }).then(([t]) => t && remember(t.id)).catch(console.error);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.thConfig) updateBudgetBadge().catch(console.error);
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  // A new group has no name until it is typed.
  if (change.groupId > -1) setTimeout(() => learnGrouping(tabId).catch(console.error), 4000);
});
chrome.tabGroups.onUpdated.addListener((group) => { noteCollapsed(group).catch(console.error); });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === MINUTE_ALARM) sleepCollapsed(Date.now()).catch(console.error);
});
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
});
chrome.action.setBadgeBackgroundColor({ color: '#A06A2C' });
