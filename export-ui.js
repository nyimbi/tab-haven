'use strict';

// Dashboard panel: export links for all tabs, the selection, the filtered view or one group.
(function () {
  const TH = window.TH;
  const UI = window.UI;
  const $ = (id) => document.getElementById(id);
  let view = null;

  // Groups that share a name across windows are offered as one.
  function groupNames(v) {
    const titles = new Map(v.groups.map((g) => [g.id, g.title || '(unnamed group)']));
    const names = new Map();
    for (const t of v.tabs) {
      const name = titles.get(t.groupId);
      if (name) names.set(name, (names.get(name) || []).concat(t));
    }
    return names;
  }

  function pick(v, scope) {
    if (scope === 'selected') return v.tabs.filter((t) => v.selected.has(t.id));
    if (scope === 'shown') return v.shown;
    if (scope.startsWith('group:')) return groupNames(v).get(scope.slice(6)) || [];
    return v.tabs;
  }

  function sync() {
    if (!view) return;
    const v = view();
    const select = $('export-scope');
    const chosen = select.value || 'all';
    const option = (value, label) => '<option value="' + UI.esc(value) + '">' + UI.esc(label) + '</option>';
    select.innerHTML = option('all', 'All tabs (' + v.tabs.length + ')') +
      option('selected', 'Selected tabs (' + v.selected.size + ')') +
      option('shown', 'Tabs shown below (' + v.shown.length + ')') +
      Array.from(groupNames(v)).sort((a, b) => a[0].localeCompare(b[0])).map(([name, tabs]) => option('group:' + name, 'Group: ' + name + ' (' + tabs.length + ')')).join('');
    select.value = Array.from(select.options).some((o) => o.value === chosen) ? chosen : 'all';
  }

  async function run(how) {
    const v = view();
    const scope = $('export-scope').value;
    const format = $('export-format').value;
    const tabs = pick(v, scope);
    const count = TH.linkList(tabs).split('\n').filter(Boolean).length;
    if (count === 0) return void ($('export-status').textContent = 'No web links in that choice.');
    const name = scope.startsWith('group:') ? scope.slice(6) : 'tabs';
    try {
      if (how === 'page') UI.download(name + '.html', TH.shareHtml(name, tabs), 'text/html');
      else if (how === 'copy') await UI.copyTabs(tabs, v.groups, format, name);
      else UI.exportTabs(tabs, v.groups, format, name);
      $('export-status').textContent = (how === 'copy' ? 'Copied ' : how === 'page' ? 'Share page downloaded: ' : 'Downloaded ') + count + ' link(s).';
    } catch (e) {
      $('export-status').textContent = 'Could not copy: ' + e.message;
    }
  }

  async function openList(e) {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    e.target.value = '';
    const count = TH.parseLinkList(text).length;
    if (count > 50 && !confirm('Open ' + Math.min(count, 500) + ' tabs?')) return;
    const name = $('open-grouped').checked ? file.name.replace(/\.\w+$/, '') : '';
    const { id: windowId } = await chrome.windows.getCurrent();
    const r = await UI.send({ type: 'openList', text, name, windowId });
    $('open-status').textContent = r.error || 'Opened ' + r.opened + ' tabs.';
  }

  window.ExportUI = {
    init(getView) {
      view = getView;
      $('export-copy').addEventListener('click', () => run('copy'));
      $('export-download').addEventListener('click', () => run('download'));
      $('export-page').addEventListener('click', () => run('page'));
      $('open-list').addEventListener('change', openList);
      sync();
    },
    sync,
    open(scope) {
      sync();
      $('export-scope').value = scope;
      $('export-panel').open = true;
      $('export-panel').scrollIntoView({ block: 'nearest' });
    }
  };
})();
