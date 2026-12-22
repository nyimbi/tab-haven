'use strict';

// Right-click menus on tabs, pages, links and the toolbar icon. Loaded last by background.js.
const FLASH_MS = 2000;

async function createMenus() {
  await chrome.contextMenus.removeAll();
  for (const item of TH.menuItems()) {
    // Older Chrome throws on the tab strip context; the rest of the menus must still appear.
    try {
      chrome.contextMenus.create({ ...item, title: chrome.i18n.getMessage(TH.menuMessage(item.id)) || item.title }, () => void chrome.runtime.lastError);
    } catch (e) {
      if (!item.contexts.includes('tab')) throw e;
    }
  }
}

// A menu has no window of its own, so results show briefly on the toolbar icon.
async function flash(tabId, ok) {
  // The action may have closed the tab it was started from.
  if (!(await chrome.tabs.get(tabId).catch(() => null))) return;
  await chrome.action.setBadgeText({ tabId, text: ok ? 'ok' : 'no' });
  setTimeout(() => {
    chrome.action.setBadgeText({ tabId }).then(() => updateBadges(tabId)).catch(() => {});
  }, FLASH_MS);
}

// The shortcut: archive the tab in front and land on its neighbour, so repeated presses
// work along the strip. Queued so that quick presses take one tab each.
const shortcutQueue = TH.serialQueue();

function archiveAndNext() {
  return shortcutQueue(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    if (tab.incognito || !TH.isArchivable(TH.tabUrl(tab))) return flash(tab.id, false);
    const [tabs, groups] = await Promise.all([chrome.tabs.query({ windowId: tab.windowId }), chrome.tabGroups.query({ windowId: tab.windowId })]);
    const folded = new Set(groups.filter((g) => g.collapsed).map((g) => g.id));
    const right = tabs.filter((t) => t.index > tab.index);
    const left = tabs.filter((t) => t.index < tab.index).reverse();
    const inView = (t) => !folded.has(t.groupId);
    // To the right first, then back to the left; open a folded group only if nothing else is there.
    let next = right.find(inView) || left.find(inView) || right[0] || left[0];
    // Closing a window's only tab would close the window.
    const spare = next ? null : await chrome.tabs.create({ windowId: tab.windowId, active: false });
    next = next || spare;
    await chrome.tabs.update(next.id, { active: true });
    const done = await archiveTabs([tab.id], 'manual').catch(() => ({ archived: 0 }));
    if (done.archived) return flash(next.id, true);
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    if (spare) await chrome.tabs.remove(spare.id);
    return flash(tab.id, false);
  });
}

function archiveLink(url) {
  return dataQueue(async () => {
    if (!TH.isArchivable(url)) return false;
    const key = TH.urlKey(url);
    const old = (await DB.all('archive')).filter((e) => e.url === url && e.reason !== 'bookmark');
    const note = await DB.get('notes', key);
    const entry = {
      id: newId('a'), key, url, title: (old[0] && old[0].title) || url, groupTitle: '', groupColor: '', pinned: false,
      windowId: 0, firstSeen: 0, lastUsed: 0, archivedAt: Date.now(), reason: 'link', batchId: newId('batch'), note: (note && note.note) || ''
    };
    await DB.put('archive', entry);
    await DB.delMany('archive', old.map((e) => e.id));
    await mirrorRemove(old);
    await mirrorAdd([entry]);
    dirty();
    return true;
  });
}

// The worker has no clipboard; the page that was right-clicked does the writing.
async function copyGroupLinks(tab) {
  if (tab.groupId === -1) return false;
  const members = (await chrome.tabs.query({ groupId: tab.groupId })).sort((a, b) => a.index - b.index);
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (text) => navigator.clipboard.writeText(text).then(() => true, () => false),
    args: [TH.linkList(members)]
  });
  return !!(frame && frame.result);
}

async function addDomain(key, url) {
  const domain = TH.safeHostname(url);
  if (!domain) return false;
  await applyConfig({ [key]: (await readConfig())[key].concat(domain) });
  return true;
}

// Downloaded from inside the page, which needs no downloads permission.
async function savePageMarkdown(tabId) {
  const page = await pageMarkdown(tabId);
  if (page.error) return false;
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (name, text) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    },
    args: [page.filename, page.markdown]
  });
  return true;
}

// Every group in every window. A group Chrome refuses to change does not stop the rest.
async function setAllGroupsCollapsed(collapsed) {
  const groups = await chrome.tabGroups.query({});
  const done = await Promise.allSettled(groups.map((g) => chrome.tabGroups.update(g.id, { collapsed })));
  return groups.length > 0 && done.every((r) => r.status === 'fulfilled');
}

// As in Chrome's own tab menu, right-clicking one of several highlighted tabs acts on all of them.
async function stripTargets(tab) {
  if (!tab.highlighted) return [tab.id];
  return (await chrome.tabs.query({ windowId: tab.windowId, highlighted: true })).map((t) => t.id);
}

async function groupSite(tab) {
  const domain = TH.safeHostname(tab.url) && TH.getDomain(tab.url);
  if (!domain) return false;
  const ids = (await chrome.tabs.query({ windowId: tab.windowId }))
    .filter((t) => !t.pinned && TH.safeHostname(t.url) && TH.getDomain(t.url) === domain).map((t) => t.id);
  return !(await addToGroup({ tabIds: ids, name: domain, auto: true })).error;
}

// The window's loose tabs, by website or all together. Groups already made are only added to.
async function groupUngrouped(windowId, how) {
  const ids = (await chrome.tabs.query({ windowId })).filter((t) => !t.pinned && t.groupId === -1).map((t) => t.id);
  if (!ids.length) return false;
  if (how === 'date') return groupByDate(windowId, ids);
  if (how === 'site') return (await groupTabsByMode('domain', ids)).tabsGrouped > 0;
  const other = (await chrome.tabGroups.query({ windowId })).find((g) => g.title === 'Other');
  return !(await addToGroup({ ...(other ? { tabIds: ids, groupId: other.id } : { tabIds: ids, name: 'Other', windowId }), auto: true })).error;
}

// A menu cannot offer an undo, so the windows are snapshotted before their groups are merged.
async function mergeHere(tab) {
  if (tab.groupId === -1) return false;
  const groupIds = (await chrome.tabGroups.query({ windowId: tab.windowId })).map((g) => g.id);
  if (groupIds.length < 2) return false;
  await takeSnapshot('manual');
  return !(await mergeGroups({ intoId: tab.groupId, groupIds })).error;
}

async function moveTabToTop(tab) {
  const live = await chrome.tabs.get(tab.id).catch(() => null);
  if (!live) return false;
  const tabs = await chrome.tabs.query({ windowId: live.windowId });
  let index;
  if (live.pinned) {
    index = Math.min(...tabs.filter((t) => t.pinned).map((t) => t.index));
  } else if (live.groupId !== -1) {
    index = Math.min(...tabs.filter((t) => t.groupId === live.groupId).map((t) => t.index));
  } else {
    const pinned = tabs.filter((t) => t.pinned);
    index = pinned.length ? Math.max(...pinned.map((t) => t.index)) + 1 : 0;
  }
  if (index === live.index) return false;
  await chrome.tabs.move(live.id, { index });
  return true;
}

async function runMenu(info, tab) {
  const raw = String(info.menuItemId);
  const onStrip = raw.startsWith('tab-');
  const [command, arg] = (onStrip ? raw.slice(4) : raw).split(':');
  const targets = onStrip ? await stripTargets(tab) : [tab.id];
  switch (command) {
    case 'merge-here':
      return flash(tab.id, await mergeHere(tab));
    case 'subgroup':
      return chrome.windows.create({ url: chrome.runtime.getURL('subgroup.html?tabs=' + targets.join(',')), type: 'popup', width: 420, height: 220 });
    case 'ungrouped':
      return flash(tab.id, await groupUngrouped(tab.windowId, arg));
    case 'group-site':
      return flash(tab.id, await groupSite(tab));
    case 'move-top':
      return flash(tab.id, await moveTabToTop(tab));
    case 'place': {
      const r = await placeGroups(arg);
      return flash(tab.id, !r.error && !r.failed);
    }
    case 'archive':
      if ((await archiveTabs(targets, 'manual')).archived) return;
      return flash(tab.id, false);
    case 'snooze':
      if ((await snoozeTabs(targets, TH.snoozeTime(arg, Date.now()))).snoozed) return;
      return flash(tab.id, false);
    case 'color':
      if (arg === 'custom') return chrome.windows.create({ url: chrome.runtime.getURL('color.html?tabs=' + targets.join(',')), type: 'popup', width: 480, height: 620 });
      return flash(tab.id, (await setTabColor(targets, arg)).failed === 0);
    case 'sort': {
      if (tab.groupId === -1) return flash(tab.id, false);
      const result = await sortGroups([tab.groupId], arg);
      return flash(tab.id, !result.error && !result.failed);
    }
    case 'highlight':
      return flash(tab.id, !tab.incognito && await saveHighlight(TH.tabUrl(tab), tab.title, info.selectionText));
    case 'share-group':
      return flash(tab.id, await shareGroup(tab).catch(() => false));
    case 'save-markdown':
      return flash(tab.id, await savePageMarkdown(tab.id));
    case 'copy-group':
      return flash(tab.id, await copyGroupLinks(tab).catch(() => false));
    case 'collapse-groups':
      return flash(tab.id, await setAllGroupsCollapsed(true));
    case 'expand-groups':
      return flash(tab.id, await setAllGroupsCollapsed(false));
    case 'whitelist':
      return flash(tab.id, await addDomain('dupeWhitelist', tab.url));
    case 'no-archive':
      return flash(tab.id, await addDomain('archiveExclude', tab.url));
    case 'save-link':
      return flash(tab.id, await archiveLink(info.linkUrl));
    case 'open-dashboard':
      return chrome.runtime.openOptionsPage();
    case 'open-library':
      return chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
    case 'close-dupes': {
      // A menu cannot ask "are you sure", so keep a way back first.
      const { closed } = await sleepDuplicates('recent', null, true);
      return flash(tab.id, closed > 0);
    }
    case 'sleep-inactive': {
      const tabs = await chrome.tabs.query({ windowId: tab.windowId });
      const ids = tabs.filter((t) => !t.active && !t.pinned && !t.audible && !t.discarded).map((t) => t.id);
      return flash(tab.id, (await discardTabs(ids)).discarded > 0);
    }
    default:
      return undefined;
  }
}

chrome.runtime.onInstalled.addListener(() => { createMenus().catch(console.error); });

// Remember which commit was loaded, and bring back the page the Reload button was pressed on.
async function afterLoad() {
  // Store installs are updated by the store, and have no checkout to read.
  if ((await chrome.management.getSelf()).installType !== 'development') return;
  if (!(await chrome.storage.session.get('thLoadedCommit')).thLoadedCommit) {
    const read = (path) => fetch(chrome.runtime.getURL(path), { cache: 'no-store' }).then((r) => (r.ok ? r.text() : null), () => null);
    const head = await read('.git/HEAD');
    const ref = TH.headRef(head);
    const sha = TH.commitId(head, ref && (await read('.git/' + ref)), ref && (await read('.git/packed-refs')));
    if (sha) await chrome.storage.session.set({ thLoadedCommit: sha });
  }
  const { thReopen } = await chrome.storage.local.get('thReopen');
  if (thReopen) {
    await chrome.storage.local.remove('thReopen');
    if (['dashboard.html', 'library.html#settings'].includes(thReopen)) await chrome.tabs.create({ url: chrome.runtime.getURL(thReopen) });
  }
}
afterLoad().catch(console.error);
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  // sidePanel.open must run directly inside the click, before anything is awaited.
  if (info.menuItemId === 'open-panel') chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
  else {
    // Pictures on other sites need website access, which can only be asked for first thing in a click.
    // So does coloring a tab, which draws on the site's page.
    const sites = ['http://*/*', 'https://*/*'];
    const access = info.menuItemId === 'save-markdown'
      ? chrome.permissions.request({ permissions: ['downloads'], origins: sites }).catch(() => false)
      : /^(tab-)?color:#/.test(info.menuItemId) ? chrome.permissions.request({ origins: sites }).catch(() => false) : null;
    Promise.resolve(access).then(() => runMenu(info, tab)).catch(console.error);
  }
});
