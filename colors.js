'use strict';

// Tab colors: a choice made on a tab, or a rule on its address, drawn onto the page's icon.
// tabs: { tabId: { color, url } }, color '' meaning "not even the rule's". orphans: choices whose
// tab id is gone (browser restart, closed window), waiting for a tab with the same address.
const COLOR_KEY = 'thTabColors';
const ORPHAN_CAP = 200;
const colorQueue = TH.serialQueue();

// One read-modify-write at a time. Tab ids mean nothing in a new browser session.
function withColors(change) {
  return colorQueue(async () => {
    const [local, session] = await Promise.all([chrome.storage.local.get(COLOR_KEY), chrome.storage.session.get(['thColorSession', 'thMarked'])]);
    const data = { tabs: {}, orphans: [], ...local[COLOR_KEY] };
    if (!session.thColorSession) {
      data.orphans = Object.values(data.tabs).filter((e) => e.url).concat(data.orphans).slice(0, ORPHAN_CAP);
      data.tabs = {};
    }
    const marked = new Set(session.thMarked || []);
    const result = change(data, marked);
    await chrome.storage.local.set({ [COLOR_KEY]: data });
    await chrome.storage.session.set({ thColorSession: true, thMarked: Array.from(marked) });
    return result;
  });
}

// The tab's own entry, claiming a waiting one that matches its address.
function entryFor(data, tab) {
  if (data.tabs[tab.id] || tab.incognito) return data.tabs[tab.id];
  const url = TH.tabUrl(tab);
  const at = data.orphans.findIndex((e) => TH.urlKey(e.url) === TH.urlKey(url));
  if (at >= 0) data.tabs[tab.id] = data.orphans.splice(at, 1)[0];
  return data.tabs[tab.id];
}

// Returns false when a tab that should change cannot be changed (Chrome's pages, sleeping tabs).
async function paintTab(tab) {
  const cfg = await readConfig();
  const url = TH.tabUrl(tab);
  const { color, marked } = await withColors((data, set) => {
    const entry = entryFor(data, tab);
    // The address of a private tab is never written down.
    if (entry && !tab.incognito && url) entry.url = url;
    return { color: TH.colorFor(url, entry && entry.color, cfg.colorRules), marked: set.has(tab.id) };
  });
  if (!color && !marked) return true;
  if (tab.discarded) return false;
  const target = { tabId: tab.id };
  const run = async (func, args = []) => (await chrome.scripting.executeScript({ target, func, args }))[0].result;
  try {
    await chrome.scripting.executeScript({ target, files: ['tab-color.js'] });
    const source = await run(() => window.thColor.source());
    const icon = source.startsWith('data:image/') ? source : await fetchPicture(source, 1e6, url);
    if (!color) await run((i) => window.thColor.clear(i), [icon]);
    else if (!(await run((i, c, w) => window.thColor.mark(i, c, w), [icon, color, cfg.colorWash]))) return false;
  } catch (e) {
    return false;
  }
  await withColors((data, set) => { if (color) set.add(tab.id); else set.delete(tab.id); });
  return true;
}

async function paintAll() {
  for (const tab of await chrome.tabs.query({})) await paintTab(tab);
}

// color is '#rrggbb', or 'none' to take the mark off.
async function setTabColor(tabIds, color) {
  const value = TH.hexColor(color);
  if (!value && color !== 'none') return { error: 'Not a color.' };
  const cfg = await readConfig();
  const tabs = (await Promise.all((tabIds || []).map((id) => chrome.tabs.get(id).catch(() => null)))).filter(Boolean);
  await withColors((data) => {
    for (const tab of tabs) {
      const url = tab.incognito ? '' : TH.tabUrl(tab);
      // "No color" is only worth remembering where a rule would otherwise color the tab.
      if (value || TH.colorFor(TH.tabUrl(tab), undefined, cfg.colorRules)) data.tabs[tab.id] = { color: value, url };
      else delete data.tabs[tab.id];
    }
  });
  const done = (await Promise.all(tabs.map(paintTab))).filter(Boolean).length;
  return { done, failed: tabs.length - done };
}

// The color a tab shows: its own choice, else a matching rule, else an orphaned choice
// from a previous session whose address matches.
function effectiveColor(data, tab, cfg) {
  const entry = data.tabs[tab.id];
  if (entry) return TH.colorFor(TH.tabUrl(tab), entry.color, cfg.colorRules);
  const url = TH.tabUrl(tab);
  const orphan = (data.orphans || []).find((e) => TH.urlKey(e.url) === TH.urlKey(url));
  return TH.colorFor(url, orphan ? orphan.color : undefined, cfg.colorRules);
}

// Favorite N on the keyboard: paint the active tab with that favorite.
async function colorActiveTab(color) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return { error: 'No active tab.' };
  return setTabColor([tab.id], color);
}

// Jump-N on the keyboard: focus the next tab showing that favorite's color, wrapping around.
async function jumpToColor(color) {
  const want = TH.hexColor(color);
  if (!want) return { error: 'No such color.' };
  const cfg = await readConfig();
  const tabs = (await chrome.tabs.query({})).sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  const matches = [];
  for (const tab of tabs) {
    const { eff } = await withColors((data) => ({ eff: effectiveColor(data, tab, cfg) }));
    if (eff && eff.toLowerCase() === want) matches.push(tab);
  }
  if (!matches.length) return { found: 0 };
  const active = matches.findIndex((t) => t.active);
  const next = matches[(active + 1) % matches.length];
  await focusTab(next.id, next.windowId);
  return { found: matches.length };
}

// color-favorite-1..4 paint the active tab; color-jump-1..4 leap to the next tab of that color.
chrome.commands.onCommand.addListener((name) => {
  const fav = /^color-(favorite|jump)-(\d)$/.exec(name || '');
  if (!fav) return;
  readConfig().then(async (cfg) => {
    const color = cfg.colorFavorites[Number(fav[2]) - 1];
    if (!color) return;
    if (fav[1] === 'favorite') await colorActiveTab(color);
    else await jumpToColor(color);
  }).catch(() => {});
});

// Only tabs with something to say are touched, so browsing costs nothing until color is used.
async function colorOnUpdate(tab) {
  const cfg = await readConfig();
  if (!cfg.colorRules.length) {
    const [local, session] = await Promise.all([chrome.storage.local.get(COLOR_KEY), chrome.storage.session.get('thMarked')]);
    const data = local[COLOR_KEY] || {};
    if (!(data.tabs && data.tabs[tab.id]) && !(data.orphans || []).length && !(session.thMarked || []).includes(tab.id)) return;
  }
  await paintTab(tab);
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  // A finished load, or an app changing its address without one.
  if (change.status === 'complete' || (change.url && tab.status === 'complete')) colorOnUpdate(tab).catch(console.error);
});
chrome.tabs.onRemoved.addListener((tabId, info) => {
  withColors((data, marked) => {
    const entry = data.tabs[tabId];
    // A closed window may come back; a closed tab was let go of.
    if (entry && entry.url && info.isWindowClosing) data.orphans = [entry, ...data.orphans].slice(0, ORPHAN_CAP);
    delete data.tabs[tabId];
    marked.delete(tabId);
  }).catch(console.error);
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  withColors((data, marked) => {
    if (data.tabs[removed]) data.tabs[added] = data.tabs[removed];
    delete data.tabs[removed];
    marked.delete(removed);
  }).catch(console.error);
});
chrome.storage.onChanged.addListener((changes, area) => {
  const change = area === 'local' && changes[CONFIG_KEY];
  if (!change) return;
  const colors = (c) => JSON.stringify([c && c.colorRules, c && c.colorWash]);
  if (colors(change.oldValue) !== colors(change.newValue)) paintAll().catch(console.error);
});
chrome.runtime.onStartup.addListener(() => { paintAll().catch(console.error); });
chrome.runtime.onInstalled.addListener(() => { paintAll().catch(console.error); });
