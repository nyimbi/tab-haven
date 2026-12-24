'use strict';

importScripts('shared.js', 'core.js', 'insights.js', 'video-links.js', 'db.js', 'agent.js');

const TH = self.TH;

const FIRST_SEEN_KEY = 'thFirstSeen';
const CONFIG_KEY = 'thConfig';
const AUTO_SLEEP_ALARM = 'th-auto-sleep';

async function readConfig() {
  const data = await chrome.storage.local.get([CONFIG_KEY]);
  return { ...TH.defaultConfig(), ...(data[CONFIG_KEY] || {}) };
}

async function writeConfig(config) {
  await chrome.storage.local.set({ [CONFIG_KEY]: config });
}

async function readFirstSeen() {
  const data = await chrome.storage.local.get([FIRST_SEEN_KEY]);
  return data[FIRST_SEEN_KEY] || {};
}

async function writeFirstSeen(map) {
  await chrome.storage.local.set({ [FIRST_SEEN_KEY]: map });
}

// One read-modify-write at a time: many tabs open at once.
const seenQueue = TH.serialQueue();

// Changes waiting to be written: a time to record, or 0 to forget. Changes that arrive together
// are written together, because tabs open and close hundreds at a time.
const unseen = new Map();

function saveFirstSeen(tabId, at) {
  if (tabId != null) unseen.set(String(tabId), at);
  return seenQueue(async () => {
    if (unseen.size === 0) return;
    const changes = Array.from(unseen);
    unseen.clear();
    const map = await readFirstSeen();
    for (const [key, time] of changes) {
      if (!time) delete map[key];
      else if (!map[key]) map[key] = time;
    }
    await writeFirstSeen(map);
  });
}

const markFirstSeen = (tabId, ts) => saveFirstSeen(tabId, ts || Date.now());
const removeFirstSeen = (tabId) => saveFirstSeen(tabId, 0);

function ensureFirstSeenForAllTabs() {
  return seenQueue(async () => {
  const tabs = await chrome.tabs.query({});
  const map = await readFirstSeen();
  let changed = false;
  const now = Date.now();
  for (const tab of tabs) {
    const key = String(tab.id);
    if (!map[key]) {
      // Best guess: use lastAccessed if present, else now.
      map[key] = tab.lastAccessed || now;
      changed = true;
    }
  }
  // Prune ids that no longer exist.
  const live = new Set(tabs.map((t) => String(t.id)));
  for (const key of Object.keys(map)) {
    if (!live.has(key)) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) await writeFirstSeen(map);
  });
}

async function syncAutoSleepAlarm() {
  const cfg = await readConfig();
  await chrome.alarms.clear(AUTO_SLEEP_ALARM);
  if (cfg.autoSleepEnabled) {
    chrome.alarms.create(AUTO_SLEEP_ALARM, { periodInMinutes: 1 });
  }
}

async function runAutoSleep() {
  const cfg = await readConfig();
  if (!cfg.autoSleepEnabled) return { discarded: 0 };
  const thresholdMs = Math.max(1, Number(cfg.autoSleepMinutes) || 60) * 60 * 1000;
  const now = Date.now();
  const tabs = await chrome.tabs.query({});
  const toDiscard = [];
  for (const tab of tabs) {
    if (tab.active) continue;
    if (tab.pinned) continue;
    if (tab.audible) continue;
    if (tab.discarded) continue;
    if (!tab.id) continue;
    // Don't discard tabs that are loading or have no URL.
    if (tab.status === 'loading') continue;
    const url = tab.url || '';
    if (!url || url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('edge://')) continue;
    const last = tab.lastAccessed || 0;
    if (!last) continue;
    if ((now - last) >= thresholdMs) toDiscard.push(tab.id);
  }
  let discarded = 0;
  for (const id of toDiscard) {
    try {
      await chrome.tabs.discard(id);
      discarded += 1;
    } catch (e) {
      // Some tabs cannot be discarded; ignore.
    }
  }
  return { discarded, considered: toDiscard.length };
}

function hasDebuggerPermission() {
  return chrome.permissions.contains({ permissions: ['debugger'] });
}

async function getState() {
  const [found, groups, firstSeen, cfg, heapAvailable] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups.query({}).catch(() => []),
    readFirstSeen(),
    readConfig(),
    hasDebuggerPermission()
  ]);
  // A tab still loading has only its destination; lists and exports must not drop it.
  const tabs = found.map((t) => ({ ...t, url: TH.tabUrl(t) }));

  // Tab Haven's own pages are hidden by default, so they never count as duplicates.
  const dupMap = TH.computeDuplicateMap(tabs.filter((t) => !(t.url || '').startsWith(chrome.runtime.getURL(''))), {
    stripHash: cfg.stripHashForDuplicates,
    stripTracking: cfg.stripTrackingForDuplicates,
    whitelist: cfg.dupeWhitelist || []
  });

  const dupCounts = {};
  dupMap.forEach((group) => {
    group.forEach((t) => { dupCounts[t.id] = group.length; });
  });

  const extras = await tabExtras(tabs);

  return {
    tabs,
    groups,
    firstSeen: { ...firstSeen, ...extras.firstSeen },
    notes: extras.notes,
    config: cfg,
    duplicates: Array.from(dupMap.entries()).map(([key, group]) => ({
      key,
      tabIds: group.map((t) => t.id),
      count: group.length
    })),
    dupCounts,
    heapAvailable,
    now: Date.now()
  };
}

async function discardTabs(tabIds) {
  let discarded = 0;
  for (const id of tabIds || []) {
    try {
      const tab = await chrome.tabs.get(id);
      if (!tab || tab.active || tab.discarded) continue;
      await chrome.tabs.discard(id);
      discarded += 1;
    } catch (e) {
      // ignore
    }
  }
  return { discarded };
}

async function snapshotBeforeClose(count, always) {
  if (always || (count >= 5 && (await readConfig()).snapshotsEnabled)) await takeSnapshot('before-close').catch(console.error);
}

const configQueue = TH.serialQueue();
function applyConfig(patch) {
  return configQueue(async () => {
    const before = await readConfig();
    const next = TH.sanitizeConfig({ ...before, ...(patch || {}) });
    await writeConfig(next);
    await syncAutoSleepAlarm();
    if (before.textIndexEnabled !== next.textIndexEnabled || String(before.textExclude) !== String(next.textExclude)) await prunePages();
    return { config: next };
  });
}

async function closeTabs(tabIds) {
  const ids = (tabIds || []).filter((id) => id != null);
  if (ids.length === 0) return { closed: 0 };
  await snapshotBeforeClose(ids.length);
  const rows = await reopenRows(ids);
  const closed = await removeTabs(ids);
  // The history id lets a caller offer "Undo" straight from its own toast.
  const historyId = closed.length ? await logAction('Closed ' + closed.length + ' tabs', { type: 'reopen', rows: rows.filter((r) => closed.includes(r.tabId)) }) : null;
  return { closed: closed.length, historyId };
}

async function focusTab(tabId, windowId) {
  if (windowId != null) {
    await chrome.windows.update(windowId, { focused: true }).catch(() => {});
  }
  await chrome.tabs.update(tabId, { active: true });
  return { ok: true };
}

async function ungroupTabs(tabIds) {
  const ids = (tabIds || []).filter((id) => id != null);
  if (ids.length === 0) return { ungrouped: 0 };
  try {
    await chrome.tabs.ungroup(ids);
  } catch (e) {
    // Some tabs may not be grouped; try one by one.
    let n = 0;
    for (const id of ids) {
      try { await chrome.tabs.ungroup(id); n += 1; } catch (_) {}
    }
    return { ungrouped: n };
  }
  return { ungrouped: ids.length };
}

// Tabs the extension grouped itself, which must not be read as the user's habit.
const groupedByUs = new Set();
const ourGrouping = (ids) => [].concat(ids).forEach((id) => groupedByUs.add(id));

// Without createProperties, Chrome moves the tabs into the current window.
async function createGroup(windowId, tabIds, name) {
  const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
  await chrome.tabGroups.update(groupId, {
    title: String(name).slice(0, 83),
    color: TH.colorForGroupName(name)
  });
  return groupId;
}

async function groupTabsByMode(mode, scopeTabIds) {
  const tabs = await chrome.tabs.query({});
  const scope = Array.isArray(scopeTabIds) && scopeTabIds.length > 0
    ? new Set(scopeTabIds)
    : null;
  const targets = tabs.filter((t) => !scope || scope.has(t.id));

  const buckets = new Map();
  for (const tab of targets) {
    if (tab.pinned) continue; // don't drag pinned tabs into groups
    // Groups already made are left alone unless their tabs were picked.
    if (!scope && tab.groupId !== -1) continue;
    const key = TH.groupKeyForTab(tab, mode);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tab);
  }

  let groupsCreated = 0;
  let tabsGrouped = 0;
  const groups = await chrome.tabGroups.query({});
  for (const [name, members] of buckets.entries()) {
    // Group per window to avoid cross-window errors.
    const byWindow = new Map();
    for (const t of members) {
      if (!byWindow.has(t.windowId)) byWindow.set(t.windowId, []);
      byWindow.get(t.windowId).push(t.id);
    }
    for (const [windowId, ids] of byWindow.entries()) {
      const found = groups.find((g) => g.windowId === windowId && g.title === String(name).slice(0, 83));
      if (ids.length < 2 && !found) continue; // avoid singleton noise
      try {
        ourGrouping(ids);
        if (found) await chrome.tabs.group({ tabIds: ids, groupId: found.id });
        else await createGroup(windowId, ids, name);
        groupsCreated += 1;
        tabsGrouped += ids.length;
      } catch (e) {
        // ignore grouping failures for individual buckets
      }
    }
  }
  return { groupsCreated, tabsGrouped };
}

// Rule grouping runs one at a time so tabs loading together cannot each
// create their own copy of the same group.
let ruleQueue = Promise.resolve();
function enqueueRuleWork(fn) {
  const run = ruleQueue.then(fn);
  ruleQueue = run.catch(() => {});
  return run;
}

// Joins the window's existing group of that name, else creates one for 2+ tabs.
async function placeInRuleGroup(windowId, name, members) {
  const groups = await chrome.tabGroups.query({ windowId });
  const existing = groups.find((g) => (g.title || '') === name);
  const ids = members.filter((t) => !existing || t.groupId !== existing.id).map((t) => t.id);
  ourGrouping(ids);
  if (existing) {
    if (ids.length > 0) await chrome.tabs.group({ tabIds: ids, groupId: existing.id });
    return { created: 0, grouped: ids.length };
  }
  if (ids.length < 2) return { created: 0, grouped: 0 };
  await createGroup(windowId, ids, name);
  return { created: 1, grouped: ids.length };
}

function bucketByRule(tabs, rules) {
  const buckets = new Map();
  for (const tab of tabs) {
    if (!tab.id || tab.pinned) continue;
    const rule = TH.matchingRuleForTab(tab, rules);
    if (!rule) continue;
    const name = String(TH.ruleGroupName(tab, rule)).slice(0, 40);
    const key = JSON.stringify([tab.windowId, name]);
    if (!buckets.has(key)) buckets.set(key, { windowId: tab.windowId, name, members: [] });
    buckets.get(key).members.push(tab);
  }
  return Array.from(buckets.values());
}

async function applyGroupRules(scopeTabIds) {
  return enqueueRuleWork(async () => {
    const cfg = await readConfig();
    const rules = TH.normalizeRules(cfg.groupRules).filter((r) => r.enabled);
    if (rules.length === 0) return { applied: 0, groupsCreated: 0 };
    const tabs = await chrome.tabs.query({ windowType: 'normal' });
    const scope = Array.isArray(scopeTabIds) && scopeTabIds.length > 0 ? new Set(scopeTabIds) : null;
    let applied = 0;
    let groupsCreated = 0;
    for (const b of bucketByRule(tabs.filter((t) => !scope || scope.has(t.id)), rules)) {
      try {
        const r = await placeInRuleGroup(b.windowId, b.name, b.members);
        applied += r.grouped;
        groupsCreated += r.created;
      } catch (e) {
        // A tab may have closed mid-run; carry on with the other buckets.
      }
    }
    return { applied, groupsCreated };
  });
}

// Auto rules only touch ungrouped tabs, so manual grouping is never overridden.
async function applyAutoGroupRulesForTab(tabId) {
  return enqueueRuleWork(async () => {
    const cfg = await readConfig();
    const rules = TH.normalizeRules(cfg.groupRules).filter((r) => r.enabled && r.auto);
    if (rules.length === 0) return;
    const tab = await chrome.tabs.get(tabId);
    if (!tab || tab.pinned || tab.groupId !== -1) return;
    const tabs = await chrome.tabs.query({ windowId: tab.windowId, windowType: 'normal' });
    const bucket = bucketByRule(tabs.filter((t) => t.groupId === -1), rules)
      .find((b) => b.members.some((t) => t.id === tab.id));
    if (bucket) await placeInRuleGroup(bucket.windowId, bucket.name, bucket.members);
  });
}

const HEAP_TIMEOUT_MS = 5000;

function withTimeout(promise, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

async function measureHeapForTab(id) {
  const tab = await chrome.tabs.get(id);
  if (tab.discarded) return { error: 'Sleeping' };
  if (!TH.isMeasurableUrl(tab.url)) return { error: 'Internal page' };
  const target = { tabId: id };
  const attaching = chrome.debugger.attach(target, '1.3');
  let finished = false;
  // A timeout does not cancel the attach; if it lands late, detach it so the banner does not stay.
  attaching.then(() => { if (finished) chrome.debugger.detach(target).catch(() => {}); }).catch(() => {});
  try {
    await withTimeout(attaching, HEAP_TIMEOUT_MS);
    const command = (method) => withTimeout(chrome.debugger.sendCommand(target, method), HEAP_TIMEOUT_MS);
    // Chrome rejects Runtime.getHeapUsage from extensions; Performance metrics are allowed.
    await command('Performance.enable');
    const { metrics } = await command('Performance.getMetrics');
    const value = (name) => (metrics.find((m) => m.name === name) || {}).value;
    const usedSize = value('JSHeapUsedSize');
    if (typeof usedSize !== 'number') return { error: 'Chrome returned no heap metric' };
    return { usedSize, totalSize: value('JSHeapTotalSize'), url: tab.url, measuredAt: Date.now() };
  } finally {
    finished = true;
    await chrome.debugger.detach(target).catch(() => {});
  }
}

async function measureHeapForTabs(tabIds) {
  const ids = Array.isArray(tabIds) ? tabIds.filter((id) => id != null) : [];
  if (ids.length === 0) return { results: {}, error: 'No tabs selected.' };
  const cfg = await readConfig();
  if (!cfg.heapEnabled) return { results: {}, error: 'Memory measurement is switched off.' };
  if (!(await hasDebuggerPermission())) {
    return { results: {}, error: 'This build has no debugger permission. Run: npm run memory:on' };
  }
  const results = {};
  for (const id of ids) {
    try {
      results[id] = await measureHeapForTab(id);
    } catch (e) {
      results[id] = { error: String((e && e.message) || e) };
    }
  }
  return { results };
}

async function sleepDuplicates(strategy, scopeTabIds, alwaysSnapshot) {
  const state = await getState();
  const scope = Array.isArray(scopeTabIds) && scopeTabIds.length > 0
    ? new Set(scopeTabIds)
    : null;
  const toClose = [];

  for (const entry of state.duplicates) {
    const group = entry.tabIds
      .map((id) => state.tabs.find((t) => t.id === id))
      .filter(Boolean)
      .filter((t) => !scope || scope.has(t.id));
    if (group.length < 2) continue;

    // Never auto-close active tabs; prefer keeping pinned tabs.
    const keepId = TH.pickKeepTab(group, strategy || 'recent');
    for (const t of group) {
      if (t.id === keepId) continue;
      if (t.active) continue;
      if (t.pinned) continue;
      toClose.push(t.id);
    }
  }

  if (toClose.length === 0) return { closed: 0 };
  await snapshotBeforeClose(toClose.length, alwaysSnapshot);
  // One tab may have closed since the list was read; close the rest rather than none.
  const closed = await removeTabs(toClose);
  return { closed: closed.length };
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const existing = await chrome.storage.local.get([CONFIG_KEY]);
  if (!existing[CONFIG_KEY]) await writeConfig(TH.defaultConfig());
  await ensureFirstSeenForAllTabs();
  await syncAutoSleepAlarm();
  if (details.reason === 'install') await chrome.tabs.create({ url: 'welcome.html' });
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureFirstSeenForAllTabs();
  await syncAutoSleepAlarm();
});

chrome.tabs.onCreated.addListener((tab) => {
  markFirstSeen(tab.id, Date.now()).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete' || changeInfo.title || changeInfo.url) {
    applyAutoGroupRulesForTab(tabId).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  removeFirstSeen(tabId).catch(() => {});
});

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  seenQueue(async () => {
    const map = await readFirstSeen();
    const old = String(removedTabId);
    const next = String(addedTabId);
    if (!map[next]) map[next] = map[old] || Date.now();
    delete map[old];
    await writeFirstSeen(map);
  }).catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_SLEEP_ALARM) {
    runAutoSleep().catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'archive-and-next') {
    await archiveAndNext();
  } else if (command === 'discard-selected-tab') {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    for (const tab of tabs) {
      if (!tab || tab.active || tab.pinned || tab.audible || tab.discarded) continue;
      try { await chrome.tabs.discard(tab.id); } catch (e) {}
    }
  } else if (command === 'open-library') {
    await chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
  } else if (command === 'jump-back') {
    await jumpBack();
  } else if (command === 'open-dashboard') {
    chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  (async () => {
    const type = msg && msg.type;
    switch (type) {
      case 'TH_AGENT_CALL':
        return await AGENT_CALL(msg, sender);
      case 'getState':
        return await getState();
      case 'discardTabs':
        return await discardTabs(msg.tabIds || []);
      case 'closeTabs':
        return await closeTabs(msg.tabIds || []);
      case 'focusTab':
        return await focusTab(msg.tabId, msg.windowId);
      case 'groupTabs':
        return await groupTabsByMode(msg.mode || 'domain', msg.tabIds || null);
      case 'ungroupTabs':
        return await ungroupTabs(msg.tabIds || []);
      case 'sleepDuplicates':
        return await sleepDuplicates(msg.strategy || 'recent', msg.tabIds || null);
      case 'applyGroupRules':
        return await applyGroupRules(msg.tabIds || null);
      case 'measureHeap':
        return await measureHeapForTabs(msg.tabIds || []);
      case 'newSubgroup':
        return await newSubgroup(msg.tabIds, msg.name);
      case 'setTabColor':
        return await setTabColor(msg.tabIds, msg.color);
      case 'colorJump':
        return await jumpToColor(msg.color);
      case 'repaintTab':
        return sender.tab ? { ok: await paintTab(sender.tab) } : { ok: false };
      case 'setConfig':
        return await applyConfig(msg.patch);
      case 'runAutoSleep':
        return await runAutoSleep();
      default:
        if (Object.hasOwn(FEATURES, type)) return await FEATURES[type](msg);
        return { error: 'unknown_message' };
    }
  })().then(sendResponse).catch((err) => {
    sendResponse({ ok: false, error: String(err && err.message || err) });
  });
  return true;
});

// Loaded last: it uses the declarations above while it is being evaluated.
importScripts('features.js', 'organizer.js', 'colors.js', 'subgroups.js', 'habits.js', 'keep.js', 'menus.js', 'video.js');
