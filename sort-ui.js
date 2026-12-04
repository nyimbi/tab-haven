'use strict';

// Dashboard panel: reorder the tabs inside one tab group, or inside every group.
(function () {
  const TH = window.TH;
  const UI = window.UI;
  const $ = (id) => document.getElementById(id);
  let view = null;
  let previous = [];

  function sync() {
    if (!view) return;
    const v = view();
    const select = $('sort-group');
    const chosen = select.value || 'all';
    const windows = Array.from(new Set(v.tabs.map((t) => t.windowId))).sort((a, b) => a - b);
    const label = (g) => (g.title || '(unnamed group)') + ' (window ' + (windows.indexOf(g.windowId) + 1) + ', ' + v.tabs.filter((t) => t.groupId === g.id).length + ' tabs)';
    select.innerHTML = '<option value="all">All groups (' + v.groups.length + ')</option>' +
      v.groups.slice().sort((a, b) => label(a).localeCompare(label(b))).map((g) => '<option value="' + g.id + '">' + UI.esc(label(g)) + '</option>').join('');
    select.value = Array.from(select.options).some((o) => o.value === chosen) ? chosen : 'all';
  }

  window.SortUI = {
    init(getView, refresh) {
      view = getView;
      $('sort-how').innerHTML = Object.entries(TH.GROUP_ORDERS).map(([k, v]) => '<option value="' + k + '">' + UI.esc(v) + '</option>').join('');
      $('sort-apply').addEventListener('click', async () => {
        if (view().groups.length === 0) return void ($('sort-status').textContent = 'There are no tab groups yet.');
        const which = $('sort-group').value;
        const r = await UI.send({ type: 'sortGroups', groupIds: which === 'all' ? null : [Number(which)], how: $('sort-how').value });
        previous = r.previous || [];
        $('sort-undo').hidden = previous.length === 0;
        $('sort-status').textContent = r.error || (r.sorted ? 'Sorted ' + r.sorted + ' group(s).' : 'Already in that order.') + (r.failed ? ' ' + r.failed + ' could not be moved.' : '');
        await refresh();
      });
      $('sort-undo').addEventListener('click', async () => {
        const r = await UI.send({ type: 'restoreOrder', previous });
        previous = [];
        $('sort-undo').hidden = true;
        $('sort-status').textContent = r.error || 'Previous order restored.';
        await refresh();
      });
      sync();
    },
    sync
  };
})();
