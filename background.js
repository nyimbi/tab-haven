'use strict';

importScripts('shared.js');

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

async function markFirstSeen(tabId, ts) {
  if (tabId == null) return;
  const map = await readFirstSeen();
  const key = String(tabId);
  if (!map[key]) {
    map[key] = ts || Date.now();
    await writeFirstSeen(map);
  }
}

async function removeFirstSeen(tabId) {
  if (tabId == null) return;
  const map = await readFirstSeen();
  const key = String(tabId);
  if (map[key]) {
    delete map[key];
    await writeFirstSeen(map);
  }
}

async function ensureFirstSeenForAllTabs() {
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

async function getState() {
  const [tabs, groups, firstSeen, cfg] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabGroups.query({}).catch(() => []),
    readFirstSeen(),
    readConfig()
  ]);

  const dupMap = TH.computeDuplicateMap(tabs, {
    stripHash: cfg.stripHashForDuplicates,
    stripTracking: cfg.stripTrackingForDuplicates,
    whitelist: cfg.dupeWhitelist || []
  });

  const dupCounts = {};
  dupMap.forEach((group) => {
    group.forEach((t) => { dupCounts[t.id] = group.length; });
  });

  return {
    tabs,
    groups,
    firstSeen,
    config: cfg,
    duplicates: Array.from(dupMap.entries()).map(([key, group]) => ({
      key,
      tabIds: group.map((t) => t.id),
      count: group.length
    })),
    dupCounts,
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

async function closeTabs(tabIds) {
  const ids = (tabIds || []).filter((id) => id != null);
  if (ids.length === 0) return { closed: 0 };
  await chrome.tabs.remove(ids);
  return { closed: ids.length };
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

async function groupTabsByMode(mode, scopeTabIds) {
  const tabs = await chrome.tabs.query({});
  const scope = Array.isArray(scopeTabIds) && scopeTabIds.length > 0
    ? new Set(scopeTabIds)
    : null;
  const targets = tabs.filter((t) => !scope || scope.has(t.id));

  const buckets = new Map();
  for (const tab of targets) {
    if (tab.pinned) continue; // don't drag pinned tabs into groups
    const key = TH.groupKeyForTab(tab, mode);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tab);
  }

  let groupsCreated = 0;
  let tabsGrouped = 0;
  for (const [name, members] of buckets.entries()) {
    if (members.length < 2) continue; // avoid singleton noise
    // Group per window to avoid cross-window errors.
    const byWindow = new Map();
    for (const t of members) {
      if (!byWindow.has(t.windowId)) byWindow.set(t.windowId, []);
      byWindow.get(t.windowId).push(t.id);
    }
    for (const [windowId, ids] of byWindow.entries()) {
      if (ids.length < 1) continue;
      try {
        const groupId = await chrome.tabs.group({ tabIds: ids });
        await chrome.tabGroups.update(groupId, {
          title: String(name).slice(0, 40),
          color: TH.colorForGroupName(name)
        });
        groupsCreated += 1;
        tabsGrouped += ids.length;
      } catch (e) {
        // ignore grouping failures for individual buckets
      }
    }
  }
  return { groupsCreated, tabsGrouped };
}

async function applyGroupRules(scopeTabIds) {
  const cfg = await readConfig();
  const rules = TH.normalizeRules(cfg.groupRules || []);
  if (rules.length === 0) return { applied: 0, groupsCreated: 0 };

  const tabs = await chrome.tabs.query({});
  const scope = Array.isArray(scopeTabIds) && scopeTabIds.length > 0 ? new Set(scopeTabIds) : null;
  const targets = tabs.filter((t) => !scope || scope.has(t.id));

  const buckets = new Map();
  for (const tab of targets) {
    if (!tab.id) continue;
    if (tab.pinned) continue;
    const rule = TH.matchingRuleForTab(tab, rules);
    if (!rule) continue;
    const name = TH.ruleGroupName(tab, rule);
    const key = String(name).slice(0, 40);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tab);
  }

  let groupsCreated = 0;
  let tabsGrouped = 0;
  for (const [name, members] of buckets.entries()) {
    if (members.length < 2) continue;
    const byWindow = new Map();
    for (const t of members) {
      if (!byWindow.has(t.windowId)) byWindow.set(t.windowId, []);
      byWindow.get(t.windowId).push(t.id);
    }
    for (const [windowId, ids] of byWindow.entries()) {
      if (ids.length < 2) continue;
      try {
        const groupId = await chrome.tabs.group({ tabIds: ids });
        await chrome.tabGroups.update(groupId, {
          title: String(name).slice(0, 40),
          color: TH.colorForGroupName(name)
        });
        groupsCreated += 1;
        tabsGrouped += ids.length;
      } catch (e) {
        // ignore
      }
    }
  }
  return { applied: tabsGrouped, groupsCreated };
}

async function applyAutoGroupRulesForTab(tabId) {
  try {
    const cfg = await readConfig();
    const rules = TH.normalizeRules(cfg.groupRules || []).filter((r) => r.auto);
    if (rules.length === 0) return;
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !tab.id || tab.pinned) return;
    const rule = TH.matchingRuleForTab(tab, rules);
    if (!rule) return;
    const name = String(TH.ruleGroupName(tab, rule)).slice(0, 40);
    // Find existing group with same name in same window.
    const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
    const existing = groups.find((g) => (g.title || '') === name);
    if (existing) {
      await chrome.tabs.group({ tabIds: [tab.id], groupId: existing.id });
      return;
    }
    // Only create a new group if another matching tab exists (avoid singletons).
    const tabs = await chrome.tabs.query({ windowId: tab.windowId });
    const matches = tabs.filter((t) => t.id !== tab.id && !t.pinned && TH.matchRule(t, rule));
    if (matches.length < 1) return;
    const groupId = await chrome.tabs.group({ tabIds: [tab.id, matches[0].id] });
    await chrome.tabGroups.update(groupId, { title: name, color: TH.colorForGroupName(name) });
  } catch (e) {
    // ignore
  }
}

async function measureHeapForTabs(tabIds) {
  const ids = Array.isArray(tabIds) ? tabIds.filter((id) => id != null) : [];
  if (ids.length === 0) return { results: {}, error: 'No tabs selected.' };

  const hasDebugger = await chrome.permissions.contains({ permissions: ['debugger'] });
  if (!hasDebugger) {
    return { results: {}, error: 'Debugger permission not granted. Enable memory measurement first.' };
  }

  const results = {};
  for (const id of ids) {
    try {
      const tab = await chrome.tabs.get(id);
      if (!tab || !tab.id) {
        results[id] = { error: 'Tab not found' };
        continue;
      }
      const url = tab.url || '';
      if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('edge://') || url.startsWith('about:')) {
        results[id] = { error: 'Internal page' };
        continue;
      }
      const target = { tabId: id };
      await chrome.debugger.attach(target, '1.3');
      try {
        // Runtime.getHeapUsage does not require Runtime.enable, but enabling is harmless.
        const heap = await chrome.debugger.sendCommand(target, 'Runtime.getHeapUsage');
        results[id] = {
          usedSize: heap && typeof heap.usedSize === 'number' ? heap.usedSize : null,
          totalSize: heap && typeof heap.totalSize === 'number' ? heap.totalSize : null,
          measuredAt: Date.now()
        };
      } finally {
        try { await chrome.debugger.detach(target); } catch (_) {}
      }
    } catch (e) {
      // Ensure detach on failure.
      try { await chrome.debugger.detach({ tabId: id }); } catch (_) {}
      results[id] = { error: String(e && e.message || e) };
    }
  }
  return { results };
}

async function sleepDuplicates(strategy, scopeTabIds) {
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
  await chrome.tabs.remove(toClose);
  return { closed: toClose.length };
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get([CONFIG_KEY]);
  if (!existing[CONFIG_KEY]) await writeConfig(TH.defaultConfig());
  await ensureFirstSeenForAllTabs();
  await syncAutoSleepAlarm();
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
  (async () => {
    const map = await readFirstSeen();
    const oldKey = String(removedTabId);
    const newKey = String(addedTabId);
    if (map[oldKey] && !map[newKey]) {
      map[newKey] = map[oldKey];
      delete map[oldKey];
      await writeFirstSeen(map);
    } else {
      await markFirstSeen(addedTabId, Date.now());
    }
  })().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_SLEEP_ALARM) {
    runAutoSleep().catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'discard-selected-tab') {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    for (const tab of tabs) {
      if (!tab || tab.active || tab.pinned || tab.audible || tab.discarded) continue;
      try { await chrome.tabs.discard(tab.id); } catch (e) {}
    }
  } else if (command === 'open-dashboard') {
    chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    const type = msg && msg.type;
    switch (type) {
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
      case 'setConfig': {
        const cfg = await readConfig();
        const next = { ...cfg, ...(msg.patch || {}) };
        await writeConfig(next);
        await syncAutoSleepAlarm();
        return { config: next };
      }
      case 'runAutoSleep':
        return await runAutoSleep();
      default:
        return { error: 'unknown_message' };
    }
  })().then(sendResponse).catch((err) => {
    sendResponse({ error: String(err && err.message || err) });
  });
  return true;
});
