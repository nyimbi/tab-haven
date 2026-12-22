'use strict';

// Subgroups are ordinary tab groups named "Parent / Child". Chrome's groups are flat, so keeping a
// family adjacent, the same color and folding together is done here.
const GROUP_STATE = 'thGroupState';
const RENAME_WAIT_MS = 700;
const familyQueue = TH.serialQueue();
const renameTimers = new Map();

function newSubgroup(tabIds, name) {
  return enqueueRuleWork(async () => {
    const child = String(name || '').trim().slice(0, 40);
    const tabs = (await Promise.all((tabIds || []).map((id) => chrome.tabs.get(id).catch(() => null)))).filter(Boolean);
    const parentIds = new Set(tabs.map((t) => t.groupId));
    if (!tabs.length || parentIds.size !== 1 || parentIds.has(-1)) return { error: 'Select tabs that are all in one group.' };
    const parent = await chrome.tabGroups.get(tabs[0].groupId);
    if (!parent.title) return { error: 'Name the group first.' };
    if (TH.parentTitle(parent.title)) return { error: 'A subgroup cannot have subgroups of its own.' };
    if (!child || child.includes(TH.SUBGROUP_SEP)) return { error: 'Give the subgroup a name without " / ".' };
    if ((await chrome.tabs.query({ groupId: parent.id })).length === tabs.length) return { error: 'Leave at least one tab in the parent group.' };

    const previous = tabs.map((t) => ({ id: t.id, windowId: t.windowId, index: t.index, group: { id: parent.id, title: parent.title, color: parent.color, collapsed: parent.collapsed } }));
    const title = parent.title + TH.SUBGROUP_SEP + child;
    const groups = await chrome.tabGroups.query({ windowId: parent.windowId });
    let groupId = (groups.find((g) => g.title === title) || {}).id;
    if (groups.some((g) => g.id !== parent.id && g.title === parent.title)) return { error: 'Two groups here are called "' + parent.title + '". Rename one first.' };
    const ids = tabs.map((t) => t.id);
    if (groupId != null) await chrome.tabs.group({ groupId, tabIds: ids });
    else {
      groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: parent.windowId } });
      await chrome.tabGroups.update(groupId, { title, color: parent.color });
      await moveAfterFamily(parent, groupId);
    }
    return { grouped: ids.length, name: title, previous };
  });
}

// Puts a new subgroup directly after its parent and the parent's other subgroups.
async function moveAfterFamily(parent, groupId) {
  const family = new Set([parent.id, ...TH.family(await chrome.tabGroups.query({ windowId: parent.windowId }), parent.id).map((g) => g.id)]);
  family.delete(groupId);
  const tabs = await chrome.tabs.query({ windowId: parent.windowId });
  const end = Math.max(...tabs.filter((t) => family.has(t.groupId)).map((t) => t.index)) + 1;
  const mine = tabs.filter((t) => t.groupId === groupId).map((t) => t.index).sort((a, b) => a - b);
  // Moving rightwards, the group's own tabs no longer count.
  const index = mine[0] < end ? end - mine.length : end;
  if (index !== mine[0]) await chrome.tabGroups.move(groupId, { index });
}

// What each group looked like before the change being handled, to tell what changed.
const readGroupState = async () => (await chrome.storage.session.get(GROUP_STATE))[GROUP_STATE] || null;
const writeGroupState = (state) => chrome.storage.session.set({ [GROUP_STATE]: state });
const shape = (g) => ({ title: g.title || '', color: g.color, collapsed: g.collapsed });

async function groupState() {
  return (await readGroupState()) || Object.fromEntries((await chrome.tabGroups.query({})).map((g) => [g.id, shape(g)]));
}

// The groups that were subgroups of this one when it had the name `title`.
async function childrenOf(group, title) {
  const groups = await chrome.tabGroups.query({ windowId: group.windowId });
  // With two parents of one name there is no telling whose they are.
  if (!title || groups.some((g) => g.id !== group.id && g.title === title)) return [];
  return TH.family(groups.map((g) => (g.id === group.id ? { ...g, title } : g)), group.id);
}

const change = (groups, patch) => Promise.all(groups.map((g) => chrome.tabGroups.update(g.id, patch).catch(console.error)));

function followGroup(group) {
  return familyQueue(async () => {
    const state = await groupState();
    const before = state[group.id];
    // The name is moved on only once the subgroups have followed it.
    state[group.id] = { ...shape(group), title: before && before.title ? before.title : group.title || '' };
    await writeGroupState(state);
    if (!before) return;
    const patch = {};
    if (before.collapsed !== group.collapsed) patch.collapsed = group.collapsed;
    if (before.color !== group.color) patch.color = group.color;
    if (Object.keys(patch).length) await change(await childrenOf(group, state[group.id].title), patch);
    if ((group.title || '') !== state[group.id].title) {
      clearTimeout(renameTimers.get(group.id));
      renameTimers.set(group.id, setTimeout(() => followRename(group.id).catch(console.error), RENAME_WAIT_MS));
    }
  });
}

function followRename(groupId) {
  return familyQueue(async () => {
    const group = await chrome.tabGroups.get(groupId).catch(() => null);
    const state = await groupState();
    if (!group || !group.title || !state[groupId]) return;
    const old = state[groupId].title;
    state[groupId].title = group.title;
    await writeGroupState(state);
    if (!TH.parentTitle(group.title)) {
      for (const sub of await childrenOf(group, old)) {
        await chrome.tabGroups.update(sub.id, { title: group.title + sub.title.slice(old.length) }).catch(console.error);
      }
    }
  });
}

chrome.tabGroups.onUpdated.addListener((group) => { followGroup(group).catch(console.error); });
chrome.tabGroups.onCreated.addListener((group) => {
  familyQueue(async () => {
    const state = await groupState();
    state[group.id] = shape(group);
    await writeGroupState(state);
  }).catch(console.error);
});
chrome.tabGroups.onRemoved.addListener((group) => {
  familyQueue(async () => {
    const state = await groupState();
    delete state[group.id];
    await writeGroupState(state);
  }).catch(console.error);
});
familyQueue(async () => writeGroupState(await groupState())).catch(console.error);
