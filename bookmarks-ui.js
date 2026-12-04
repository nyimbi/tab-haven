'use strict';

// Folder browser and organizer on the Library's Bookmarks page.
(function () {
  const TH = window.TH;
  const { send, esc, when } = window.UI;
  const $ = (id) => document.getElementById(id);
  let tree = null;
  let plan = { kind: '', items: [] };
  let busy = false;
  const open = new Set();

  const link = (b) => (TH.isArchivable(b.url)
    ? '<a href="' + esc(b.url) + '" target="_blank" rel="noreferrer">' + esc(b.title || b.url) + '</a>'
    : esc(b.title || b.url));
  const row = (b) => '<li><div class="item-text">' + link(b) + '<small>' + esc(b.url) + '</small></div></li>';

  const count = (n) => (n.url ? 1 : (n.children || []).reduce((sum, c) => sum + count(c), 0));

  // Folder contents are built only when opened, so large libraries stay quick.
  function folderHtml(n) {
    const isOpen = open.has(n.id);
    return '<details class="folder" data-folder="' + esc(n.id) + '"' + (isOpen ? ' open' : '') + '><summary>' + esc(n.title || '(unnamed)') +
      ' <span class="muted">' + count(n) + '</span></summary><div>' + (isOpen ? bodyHtml(n) : '') + '</div></details>';
  }
  function bodyHtml(n) {
    const children = n.children || [];
    return children.filter((c) => !c.url).map(folderHtml).join('') + '<ul class="rows">' + children.filter((c) => c.url).slice(0, 300).map(row).join('') + '</ul>';
  }
  const findNode = (nodes, id) => {
    for (const n of nodes) {
      if (n.id === id) return n;
      const hit = findNode(n.children || [], id);
      if (hit) return hit;
    }
    return null;
  };

  function renderBrowser() {
    if (!tree) return;
    const q = $('bm-filter').value.trim().toLowerCase();
    if (!q) {
      $('bm-tree').innerHTML = (tree[0].children || []).map(folderHtml).join('');
      return;
    }
    const hits = TH.flattenBookmarks(tree, [], []).filter((b) => (b.title + ' ' + b.url + ' ' + b.folder).toLowerCase().includes(q));
    $('bm-tree').innerHTML = '<p class="muted">' + hits.length + ' found' + (hits.length > 300 ? ', first 300 listed' : '') + '.</p><ul class="rows">' +
      hits.slice(0, 300).map((b) => row({ ...b, title: b.title + (b.folder ? ' (' + b.folder + ')' : '') })).join('') + '</ul>';
  }

  async function load() {
    const granted = await chrome.permissions.contains({ permissions: ['bookmarks'] });
    $('org').hidden = !granted;
    if (!granted || !chrome.bookmarks) return;
    tree = await chrome.bookmarks.getTree();
    renderBrowser();
    const ops = (await send({ type: 'bookmarkHistory' })).ops || [];
    const last = ops[ops.length - 1];
    $('org-undo').disabled = !last;
    $('org-undo').textContent = last ? 'Undo: ' + last.label + ' (' + when(last.at) + ')' : 'Nothing to undo';
  }

  const describe = {
    file: (i) => esc(i.title) + '<small>' + esc(i.from || 'top level') + ' → ' + esc(i.folder) + '</small>',
    empty: (i) => esc(i.path) + '<small>empty</small>',
    merge: (i) => esc(i.path) + '<small>' + i.others.length + ' folder(s) of the same name, ' + i.items + ' item(s), move into this one</small>'
  };

  function renderPlan() {
    $('org-list').innerHTML = plan.items.slice(0, 500).map((i) =>
      '<li><input type="checkbox" data-plan="' + esc(i.id) + '" checked aria-label="Include"><div class="item-text">' + describe[plan.kind](i) + '</div></li>').join('');
    $('org-apply').disabled = plan.items.length === 0;
  }

  async function preview(kind) {
    if (busy) return;
    const r = await send({ type: 'organizerPlan', kind });
    plan = { kind, items: r.items || [] };
    $('org-status').textContent = r.error || (plan.items.length ? plan.items.length + ' proposed. Untick any you want left alone.' +
      (plan.items.length > 500 ? ' The first 500 are listed.' : '') : kind === 'file' ? 'Nothing to file. Add group rules on the dashboard.' : 'Nothing found.');
    renderPlan();
  }

  async function run(job) {
    if (busy) return;
    busy = true;
    try {
      await job();
      plan = { kind: '', items: [] };
      renderPlan();
      await load();
    } finally {
      busy = false;
    }
  }

  $('org-file').addEventListener('click', () => preview('file'));
  $('org-empty').addEventListener('click', () => preview('empty'));
  $('org-merge').addEventListener('click', () => preview('merge'));
  $('org-apply').addEventListener('click', () => {
    const ids = Array.from($('org-list').querySelectorAll('[data-plan]:checked'), (el) => el.dataset.plan);
    if (ids.length === 0 || !confirm('Apply ' + ids.length + ' bookmark change(s)? You can undo afterwards.')) return;
    run(async () => {
      const r = await send({ type: 'organizerApply', kind: plan.kind, ids });
      $('org-status').textContent = r.error || 'Done: ' + r.count + '.';
    });
  });
  $('org-undo').addEventListener('click', () => run(async () => {
    const r = await send({ type: 'bookmarkUndo' });
    $('org-status').textContent = r.error || 'Undone: ' + r.undone + (r.failed ? ', ' + r.failed + ' step(s) could not be reversed' : '') + '.';
  }));
  $('bm-filter').addEventListener('input', renderBrowser);
  $('bm-tree').addEventListener('toggle', (e) => {
    const d = e.target;
    const id = d.dataset && d.dataset.folder;
    if (!id) return;
    if (!d.open) return void open.delete(id);
    open.add(id);
    const body = d.lastElementChild;
    if (!body.innerHTML) body.innerHTML = bodyHtml(findNode(tree, id));
  }, true);

  $('mirror-enabled').addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (on && !(await chrome.permissions.request({ permissions: ['bookmarks'] }))) {
      e.target.checked = false;
      return;
    }
    const saved = await send({ type: 'setConfig', patch: { bookmarkMirror: on } });
    if (saved.error) return void ($('mirror-status').textContent = saved.error);
    if (!on) return void ($('mirror-status').textContent = 'Off. Existing copies stay in your bookmarks.');
    const r = await send({ type: 'mirrorBackfill' });
    $('mirror-status').textContent = r.error || 'On. Copied ' + r.added + ' archived links.';
    load();
  });

  async function syncMirror() {
    const state = await send({ type: 'getState' });
    $('mirror-enabled').checked = !!(state.config && state.config.bookmarkMirror);
  }

  window.BookmarkUI = { load: async () => { await syncMirror(); await load(); } };
})();
