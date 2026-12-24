'use strict';

// Dashboard selection bar: add the selected tabs to a new or existing tab group, or merge groups.
(function () {
  const UI = window.UI;
  const $ = (id) => document.getElementById(id);
  const COLORS = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];
  let view = null;
  let done = null;
  let toast = null;

  const option = (value, label) => '<option value="' + UI.esc(value) + '">' + UI.esc(label) + '</option>';
  const windowNumbers = (tabs) => new Map(Array.from(new Set(tabs.map((t) => t.windowId))).sort((a, b) => a - b).map((id, i) => [id, i + 1]));
  const chosen = () => { const v = view(); return v.tabs.filter((t) => v.selected.has(t.id)); };

  // The groups that the selected tabs belong to.
  function picked() {
    const ids = new Set(chosen().map((t) => t.groupId));
    return view().groups.filter((g) => ids.has(g.id));
  }

  function offerMerge() {
    if (view) $('act-merge').hidden = picked().length < 2;
  }

  function askMerge() {
    const v = view();
    const groups = picked();
    if (groups.length < 2) return void toast('Select tabs from at least two groups.');
    const numbers = windowNumbers(v.tabs);
    const size = (g) => v.tabs.filter((t) => t.groupId === g.id).length;
    // The biggest group is the likeliest survivor.
    groups.sort((a, b) => size(b) - size(a));
    $('merge-into').innerHTML = groups.map((g) => option(g.id, (g.title || '(unnamed group)') + ' (' + size(g) + ')' + (numbers.size > 1 ? ', window ' + numbers.get(g.windowId) : ''))).join('');
    $('merge-summary').textContent = 'All tabs of these ' + groups.length + ' groups become one group, in the window of the group you keep.';
    const dialog = $('merge-dialog');
    dialog.returnValue = '';
    dialog.onclose = async () => {
      if (dialog.returnValue !== 'merge') return;
      const r = await UI.send({ type: 'mergeGroups', intoId: Number($('merge-into').value), groupIds: groups.map((g) => g.id) });
      if (r.error) return toast(r.error);
      await done();
      toast('Merged ' + r.merged + ' groups into ' + (r.name || 'one') + (r.skipped ? ', left ' + r.skipped + ' tab(s) alone' : '') + '.',
        () => UI.send({ type: 'undoAddToGroup', previous: r.previous }));
    };
    dialog.showModal();
  }

  function sync() {
    if (!view) return;
    offerMerge();
    const v = view();
    const numbers = windowNumbers(v.tabs);
    const label = (g) => (g.title || '(unnamed group)') + (numbers.size > 1 ? ' (window ' + numbers.get(g.windowId) + ')' : '');
    $('act-group').innerHTML = option('', 'Add to group…') + option('new', 'New group…') + option('sub', 'New subgroup…') +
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
    // Name suggestions: group names already in use, then the tabs' most common website.
    const names = Array.from(new Set(view().groups.map((g) => g.title).filter(Boolean)));
    const domains = new Map();
    tabs.forEach((t) => { const d = UI.domain(t.url || ''); if (d) domains.set(d, (domains.get(d) || 0) + 1); });
    const top = Array.from(domains).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d);
    $('group-name-suggestions').innerHTML = names.concat(top.filter((d) => !names.includes(d))).map((n) => '<option value="' + UI.esc(n) + '">').join('');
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
      $('act-merge').addEventListener('click', askMerge);
      $('act-group').addEventListener('change', (e) => {
        const value = e.target.value;
        e.target.value = '';
        const tabs = chosen();
        if (!value) return;
        if (tabs.length === 0) return void toast('Select some tabs first.');
        if (value === 'sub') chrome.windows.create({ url: 'subgroup.html?tabs=' + tabs.map((t) => t.id).join(','), type: 'popup', width: 420, height: 220 });
        else if (value === 'new') askNew(tabs);
        else add({ tabIds: tabs.map((t) => t.id), groupId: Number(value) });
      });
      sync();
    },
    sync,
    offerMerge
  };
})();
