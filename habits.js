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
    over: (cfg.tabBudgetEnabled ? TH.excessTabs(tabs, cfg.tabBudget) : []).map(brief)
  };
}

Object.assign(FEATURES, {
  tidy: () => tidyReport(),
  budget: async () => ({ excess: (await budgetExcess()).length }),
  archiveExcess: () => archiveExcess(),
  getNote: async (m) => ({ note: ((await DB.get('notes', TH.urlKey(m.url))) || {}).note || '' }),
  jumpBack: () => jumpBack()
});

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId != null && tab.pendingUrl && !tab.incognito) recordTrail(tab.id, tab.pendingUrl, tab.openerTabId).catch(console.error);
  updateBudgetBadge().catch(console.error);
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
chrome.action.setBadgeBackgroundColor({ color: '#A06A2C' });
