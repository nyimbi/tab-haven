'use strict';

// Dashboard selection bar: add the selected tabs to a new or existing tab group.
(function () {
  const TH = window.TH;
  const UI = window.UI;
  const $ = (id) => document.getElementById(id);
  const COLORS = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];
  let view = null;
  let done = null;
  let toast = null;

  const option = (value, label) => '<option value="' + UI.esc(value) + '">' + UI.esc(label) + '</option>';
  const windowNumbers = (tabs) => new Map(Array.from(new Set(tabs.map((t) => t.windowId))).sort((a, b) => a - b).map((id, i) => [id, i + 1]));
  const chosen = () => { const v = view(); return v.tabs.filter((t) => v.selected.has(t.id)); };

  function sync() {
    if (!view) return;
    const v = view();
    const numbers = windowNumbers(v.tabs);
    const label = (g) => (g.title || '(unnamed group)') + (numbers.size > 1 ? ' (window ' + numbers.get(g.windowId) + ')' : '');
    $('act-group').innerHTML = option('', 'Add to group…') + option('new', 'New group…') +
      v.groups.slice().sort((a, b) => label(a).localeCompare(label(b))).map((g) => option(g.id, label(g))).join('');
  }

  async function add(request) {
    const r = await UI.send({ type: 'addToGroup', ...request });
    if (r.error) return toast(r.error);
    await done();
    toast('Added ' + r.grouped + ' tab(s) to ' + (r.name || 'the group') + (r.skipped ? ', left ' + r.skipped + ' alone' : '') + '.',
      () => UI.send({ type: 'undoAddToGroup', previous: r.previous }));
  }

  function askNew(tabs) {
    const numbers = windowNumbers(view().tabs);
    const spanned = Array.from(new Set(tabs.map((t) => t.windowId)));
    $('group-name').value = '';
    $('group-color').innerHTML = COLORS.map((c) => option(c, c)).join('');
    $('group-window-label').hidden = spanned.length < 2;
    $('group-window').innerHTML = spanned.map((id) => option(id, 'Gather in window ' + numbers.get(id))).join('') + option('each', 'One group in each window');
    const dialog = $('group-dialog');
    dialog.returnValue = '';
    dialog.onclose = () => {
      const name = $('group-name').value.trim();
      if (dialog.returnValue !== 'create') return;
      if (!name) return void toast('Give the group a name.');
      const where = $('group-window').value;
      add({ tabIds: tabs.map((t) => t.id), name, color: $('group-color').value, windowId: spanned.length < 2 || where === 'each' ? null : Number(where) });
    };
    dialog.showModal();
    $('group-name').focus();
  }

  window.GroupUI = {
    init(getView, refresh, showToast) {
      view = getView;
      done = refresh;
      toast = showToast;
      $('group-name').required = true;
      $('act-group').addEventListener('change', (e) => {
        const value = e.target.value;
        e.target.value = '';
        const tabs = chosen();
        if (!value) return;
        if (tabs.length === 0) return void toast('Select some tabs first.');
        if (value === 'new') askNew(tabs);
        else add({ tabIds: tabs.map((t) => t.id), groupId: Number(value) });
      });
      sync();
    },
    sync
  };
})();
