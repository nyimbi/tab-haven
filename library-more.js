'use strict';

// Library views beyond the original set. Loaded before library.js, which calls them.
(function () {
  const TH = window.TH;
  const { send, esc } = window.UI;
  const $ = (id) => document.getElementById(id);
  const views = (window.LibraryViews = {});

  const tabRow = (t, ticked, extra) => '<li><input type="checkbox" data-tab="' + t.id + '"' + (ticked ? ' checked' : '') + ' aria-label="Select ' + esc(t.title) + '">' +
    '<div class="item-text">' + esc(t.title) + '<small>' + esc(extra ? extra + ' · ' + t.url : t.url) + '</small></div></li>';

  const section = (title, body, actions) => '<div data-section><h2 class="table-title">' + esc(title) + '</h2>' +
    (body ? '<ul class="rows">' + body + '</ul><div class="inline-form">' + actions + '</div>' : '<p class="muted">Nothing here.</p>') + '</div>';
  const button = (action, label, extra) => '<button class="btn btn-small" data-action="' + action + '"' + (extra || '') + '>' + esc(label) + '</button>';
  const ticked = (el) => Array.from(el.closest('[data-section]').querySelectorAll('[data-tab]:checked'), (c) => Number(c.dataset.tab));

  // ---------- tidy ----------
  let trails = [];
  views.tidy = async () => {
    const r = await send({ type: 'tidy' });
    trails = r.trails;
    const archive = button('archive', 'Archive ticked');
    $('tidy').innerHTML =
      (r.over.length ? section('Over your tab budget', r.over.map((t) => tabRow(t, true)).join(''), archive) : '') +
      section('Near duplicates (newest left unticked)', r.near.map((c) => c.map((t, i) => tabRow(t, i > 0 && !t.pinned)).join('')).join(''), archive) +
      section('Probably finished', r.finished.map((t) => tabRow(t, true, t.kind)).join(''), archive) +
      (trails.length ? trails.map((g, n) => section('Trail from ' + g.title, g.tabs.map((t) => tabRow(t, true)).join(''),
        archive + button('group-trail', 'Group ticked', ' data-trail="' + n + '"'))).join('') : section('Trails', ''));
  };

  $('tidy').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const tabIds = ticked(el);
    if (!tabIds.length) return window.LibraryUI.toast('Tick some tabs first.');
    if (el.dataset.action === 'archive') {
      const r = await send({ type: 'archiveTabs', tabIds });
      window.LibraryUI.toast('Archived ' + r.archived + ' tabs.', r.batchId);
    } else {
      const name = TH.titleKey(trails[Number(el.dataset.trail)].title).slice(0, 30) || 'Trail';
      const r = await send({ type: 'addToGroup', tabIds, name });
      window.LibraryUI.toast(r.error || 'Grouped ' + r.grouped + ' tabs as "' + r.name + '".');
    }
    window.LibraryUI.reload();
  });
})();
