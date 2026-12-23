'use strict';

// Bookmark mirror and organizer. Loaded by background.js after features.js.
const MIRROR_TITLE = 'Tab Haven';
const MIRROR_KEY = 'thMirrorFolder';
const OPS_KEY = 'thBookmarkOps';
const OPS_KEEP = 10;
const bookmarkQueue = TH.serialQueue();

const canBookmark = async () => !!chrome.bookmarks && has(['bookmarks']);
const node = (id) => chrome.bookmarks.get(id).then((r) => r[0]).catch(() => null);

// ---------- mirror ----------
async function findMirror(tree) {
  const stored = (await chrome.storage.local.get(MIRROR_KEY))[MIRROR_KEY];
  const folders = TH.listFolders(tree || await chrome.bookmarks.getTree());
  const known = folders.find((f) => f.id === stored);
  if (known) return known.id;
  const parent = TH.otherBookmarks(tree || await chrome.bookmarks.getTree());
  const byName = parent && (parent.children || []).find((n) => !n.url && n.title === MIRROR_TITLE);
  return byName ? byName.id : null;
}

// The organizer and cleanup never touch the mirror.
async function mirrorSkip(tree) {
  const id = await findMirror(tree);
  return id ? [id] : [];
}

async function childFolder(parentId, title) {
  const found = (await chrome.bookmarks.getChildren(parentId)).find((n) => !n.url && n.title === title);
  return found || chrome.bookmarks.create({ parentId, title });
}

async function mirrorRoot() {
  let id = await findMirror();
  if (!id) id = (await chrome.bookmarks.create({ parentId: TH.otherBookmarks(await chrome.bookmarks.getTree()).id, title: MIRROR_TITLE })).id;
  await chrome.storage.local.set({ [MIRROR_KEY]: id });
  return id;
}

// Callers hold dataQueue. A bookmark failure must never fail an archive action.
async function mirrorAdd(entries) {
  try {
    if (!(await readConfig()).bookmarkMirror || !(await canBookmark())) return 0;
    const wanted = entries.filter((e) => e.reason !== 'bookmark');
    if (wanted.length === 0) return 0;
    const root = await mirrorRoot();
    let added = 0;
    for (const e of wanted) {
      const existing = e.mirrorId && await node(e.mirrorId);
      if (existing && TH.urlKey(existing.url) === e.key) continue;
      const folder = await childFolder(root, e.groupTitle || new Date(e.archivedAt || Date.now()).toISOString().slice(0, 7));
      const mark = await chrome.bookmarks.create({ parentId: folder.id, title: e.title, url: e.url });
      await DB.put('archive', { ...e, mirrorId: mark.id });
      added += 1;
    }
    return added;
  } catch (e) {
    console.warn('Tab Haven: bookmark mirror failed', e);
    return 0;
  }
}

// Removes only our own copies, and only while they are still inside the mirror.
async function mirrorRemove(entries) {
  try {
    const mine = entries.filter((e) => e.mirrorId);
    if (mine.length === 0 || !(await canBookmark())) return;
    const root = await findMirror();
    if (!root) return;
    for (const e of mine) {
      const mark = await node(e.mirrorId);
      if (!mark || !mark.url || TH.urlKey(mark.url) !== e.key) continue;
      const folder = await node(mark.parentId);
      if (!folder || (folder.id !== root && folder.parentId !== root)) continue;
      await chrome.bookmarks.remove(mark.id);
      if (folder.id !== root && (await chrome.bookmarks.getChildren(folder.id)).length === 0) await chrome.bookmarks.remove(folder.id);
    }
  } catch (e) {
    console.warn('Tab Haven: bookmark mirror cleanup failed', e);
  }
}

function mirrorBackfill() {
  return dataQueue(async () => {
    if (!(await canBookmark())) return { error: 'Bookmark access is not granted.' };
    if (!(await readConfig()).bookmarkMirror) return { error: 'Turn the mirror on first.' };
    return { added: await mirrorAdd(await DB.all('archive')) };
  });
}

// ---------- undo journal ----------
const readOps = async () => (await chrome.storage.local.get(OPS_KEY))[OPS_KEY] || [];
const writeOps = (ops) => chrome.storage.local.set({ [OPS_KEY]: ops.slice(-OPS_KEEP) });

// Each step is recorded before it is made, so an interrupted run can still be undone.
async function journal(label, work) {
  const ops = await readOps();
  const op = { id: newId('op'), at: Date.now(), label, steps: [] };
  const record = async (step) => {
    op.steps.push(step);
    await writeOps(ops.filter((o) => o.id !== op.id).concat(op));
  };
  const count = await work({
    async create(details) {
      const made = await chrome.bookmarks.create(details);
      await record({ t: 'create', id: made.id });
      return made;
    },
    async move(id, parentId) {
      const now = await node(id);
      await record({ t: 'move', id, parentId: now.parentId, index: now.index });
      await chrome.bookmarks.move(id, { parentId });
    },
    // Removes a folder branch that holds no bookmarks, remembering its shape.
    async removeEmpty(id) {
      const [branch] = await chrome.bookmarks.getSubTree(id);
      if (!TH.holdsNothing(branch)) return false;
      const nodes = [];
      const walk = (n) => { nodes.push({ id: n.id, parentId: n.parentId, index: n.index, title: n.title }); (n.children || []).forEach(walk); };
      walk(branch);
      await record({ t: 'remove', nodes });
      await chrome.bookmarks.removeTree(id);
      return true;
    }
  });
  return { count, opId: op.steps.length ? op.id : null };
}

const atIndex = (call, details) => call(details).catch(() => { const rest = { ...details }; delete rest.index; return call(rest); });

function undoBookmarks(opId) {
  return bookmarkQueue(async () => {
    const ops = await readOps();
    const op = ops.find((o) => o.id === opId) || (!opId && ops[ops.length - 1]);
    if (!op) return { error: 'Nothing to undo.' };
    const renamed = {};
    const now = (id) => renamed[id] || id;
    let failed = 0;
    for (const step of op.steps.slice().reverse()) {
      try {
        if (step.t === 'move') {
          await atIndex((d) => chrome.bookmarks.move(now(step.id), d), { parentId: now(step.parentId), index: step.index });
        } else if (step.t === 'remove') {
          for (const n of step.nodes) {
            const made = await atIndex((d) => chrome.bookmarks.create(d), { parentId: now(n.parentId), index: n.index, title: n.title });
            renamed[n.id] = made.id;
          }
        } else if ((await chrome.bookmarks.getChildren(now(step.id))).length === 0) {
          await chrome.bookmarks.remove(now(step.id));
        }
      } catch (e) {
        failed += 1;
      }
    }
    // Recreated folders have new IDs; older journal entries must follow them.
    const rest = JSON.parse(JSON.stringify(ops.filter((o) => o.id !== op.id)));
    for (const o of rest) {
      for (const s of o.steps) {
        for (const item of s.nodes || [s]) {
          if (item.id) item.id = now(item.id);
          if (item.parentId) item.parentId = now(item.parentId);
        }
      }
    }
    await writeOps(rest);
    return { undone: op.label, failed };
  });
}

// ---------- organizer ----------
// Plans are recomputed here; the page only says which of them to carry out.
async function organizerPlan(kind) {
  if (!(await canBookmark())) return { error: 'Bookmark access is not granted.' };
  const tree = await chrome.bookmarks.getTree();
  const skip = await mirrorSkip(tree);
  if (kind === 'file') return { items: TH.planFiling(tree, (await readConfig()).groupRules, skip) };
  if (kind === 'empty') return { items: TH.emptyFolders(tree, skip) };
  if (kind === 'merge') return { items: TH.duplicateFolders(tree, skip) };
  return { error: 'Unknown plan.' };
}

function organizerApply(kind, ids) {
  return bookmarkQueue(async () => {
    const plan = await organizerPlan(kind);
    if (plan.error) return plan;
    const wanted = new Set(ids || []);
    const items = plan.items.filter((i) => wanted.has(i.id));
    const labels = { file: 'Filed bookmarks', empty: 'Removed empty folders', merge: 'Merged folders' };
    return journal(labels[kind], async (j) => {
      let count = 0;
      const targets = new Map();
      const other = TH.otherBookmarks(await chrome.bookmarks.getTree()).id;
      for (const item of items) {
        try {
          if (kind === 'file') {
            if (!targets.has(item.folder)) {
              const found = (await chrome.bookmarks.getChildren(other)).find((n) => !n.url && n.title.toLowerCase() === item.folder.toLowerCase());
              targets.set(item.folder, (found || await j.create({ parentId: other, title: item.folder })).id);
            }
            await j.move(item.id, targets.get(item.folder));
            count += 1;
          } else if (kind === 'empty') {
            if (await j.removeEmpty(item.id)) count += 1;
          } else {
            for (const from of item.others) {
              for (const child of await chrome.bookmarks.getChildren(from)) await j.move(child.id, item.id);
              if (await j.removeEmpty(from)) count += 1;
            }
          }
        } catch (e) {
          console.warn('Tab Haven: bookmark change failed', e);
        }
      }
      return count;
    });
  });
}

Object.assign(FEATURES, {
  mirrorBackfill: () => mirrorBackfill(),
  organizerPlan: (m) => organizerPlan(m.kind),
  organizerApply: (m) => organizerApply(m.kind, m.ids),
  bookmarkUndo: (m) => undoBookmarks(m.opId),
  bookmarkHistory: async () => ({ ops: (await readOps()).map((o) => ({ id: o.id, at: o.at, label: o.label })) })
});
