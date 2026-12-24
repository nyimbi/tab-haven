'use strict';

(function () {
  const TH = window.TH;

  const $ = (id) => document.getElementById(id);
  const els = {
    search: $('search'), searchCount: $('search-count'), sortKey: $('sort-key'), sortDir: $('sort-dir'),
    refresh: $('refresh'), selectAll: $('select-all'), selectNone: $('select-none'),
    actSleep: $('act-sleep'), actClose: $('act-close'), actUngroup: $('act-ungroup'),
    actCloseDupes: $('act-close-dupes'), dupeStrategy: $('dupe-strategy'),
    checkMaster: $('check-master'), body: $('tab-body'), empty: $('empty'),
    selectionBar: $('selection-bar'), selectionInfo: $('selection-info'), tools: $('tools'),
    rulesCount: $('rules-count'), ruleForm: $('rule-form'), ruleMatch: $('rule-match'), rulePattern: $('rule-pattern'),
    ruleGroup: $('rule-group'), ruleAuto: $('rule-auto'), rulesApply: $('rules-apply'), ruleList: $('rule-list'),
    whiteCount: $('white-count'), whiteForm: $('white-form'), whiteDomain: $('white-domain'),
    whiteSelected: $('white-selected'), whiteList: $('white-list'),
    heapEnabled: $('heap-enabled'), heapMeasure: $('heap-measure'), heapStatus: $('heap-status'),
    heapHeader: $('th-heap'), sortHeap: $('sort-heap')
  };

  const OWN = chrome.runtime.getURL('');
  // View choices belong to this browser, not to the extension's settings.
  const pref = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
  };

  const state = {
    raw: null,
    tabs: [],
    groups: [],
    firstSeen: {},
    config: TH.defaultConfig(),
    dupCounts: {},
    dupIds: new Set(),
    selected: new Set(),
    visibleTabIds: [],
    sortKey: 'lastAccessed',
    sortDir: 'desc',
    filterType: 'all',
    query: '',
    renderToken: 0,
    fetchToken: 0,
    heap: {},
    windowNumbers: new Map(),
    heapAvailable: false,
    viewMode: pref.get('thView', 'groups'),
    // Where grouped tabs go, remembered separately for each layout.
    place: { groups: pref.get('thPlaceGroups', 'first'), list: pref.get('thPlaceList', 'mixed') },
    showOwn: pref.get('thShowOwn', false),
    folded: new Set(pref.get('thFolded', [])),
    cursor: null,
    items: []
  };

  function send(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message });
          return;
        }
        resolve(resp);
      });
    });
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtTime(ms) {
    if (!ms) return '-';
    try {
      const d = new Date(ms);
      return d.toLocaleString(undefined, {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return '-';
    }
  }

  function relative(ms, now) {
    if (!ms) return '-';
    return TH.formatAge(Math.max(0, now - ms));
  }

  function getVisibleTabs() {
    const now = state.raw ? state.raw.now : Date.now();
    const q = state.query;
    const filter = state.filterType;

    let tabs = state.tabs.slice();
    if (q) {
      tabs = tabs.filter((t) => TH.matchQuery(t, q));
    }
    if (filter && filter !== 'all') {
      tabs = tabs.filter((t) => {
        const isDup = state.dupIds.has(t.id);
        const types = TH.classifyTypes(t, { isDuplicate: isDup });
        if (filter === 'plain') {
          return !t.pinned && !t.audible && !t.discarded && (t.groupId == null || t.groupId === -1) && !isDup;
        }
        return types.indexOf(filter) !== -1;
      });
    }

    tabs = TH.sortTabs(tabs, {
      key: state.sortKey,
      dir: state.sortDir,
      now: now,
      firstSeen: state.firstSeen,
      dupCounts: state.dupCounts,
      heap: state.heap
    });
    const place = state.place[state.viewMode];
    if (state.viewMode === 'list' && place !== 'mixed') {
      const grouped = tabs.filter((t) => t.groupId != null && t.groupId !== -1);
      const loose = tabs.filter((t) => !grouped.includes(t));
      tabs = place === 'first' ? grouped.concat(loose) : loose.concat(grouped);
    }
    return tabs;
  }

  function updateStats() {
    const tabs = state.tabs;
    const count = (test) => tabs.filter(test).length;
    const counts = {
      all: tabs.length,
      duplicate: count((t) => state.dupIds.has(t.id)),
      discarded: count((t) => t.discarded),
      audible: count((t) => t.audible),
      pinned: count((t) => t.pinned),
      grouped: count((t) => t.groupId != null && t.groupId !== -1)
    };
    for (const [key, n] of Object.entries(counts)) $('count-' + key).textContent = String(n);
    const windows = state.windowNumbers.size;
    $('count-windows').textContent = windows + (windows === 1 ? ' window' : ' windows');
    $('dupe-bar').hidden = !(state.filterType === 'duplicate' && counts.duplicate > 0);
    $('dupe-bar-text').textContent = counts.duplicate + ' tabs have a twin.';
  }

  function updateSelectionInfo() {
    const n = state.selected.size;
    els.selectionInfo.textContent = n + ' selected';
    els.selectionBar.hidden = n === 0;
    if (n === 0 && $('more-menu').matches(':popover-open')) $('more-menu').hidePopover();
    els.heapMeasure.disabled = n === 0 || !heapOn();
    if (window.ExportUI) window.ExportUI.sync();
    if (window.GroupUI) window.GroupUI.offerMerge();
    const on = state.visibleTabIds.filter((id) => state.selected.has(id)).length;
    els.checkMaster.checked = on > 0 && on === state.visibleTabIds.length;
    els.checkMaster.indeterminate = on > 0 && !els.checkMaster.checked;
    // The dedupe button appears only when the selection holds duplicate tabs.
    const dupesPicked = Array.from(state.selected).filter((id) => state.dupIds.has(id)).length;
    const dedupe = $('act-dedupe');
    dedupe.hidden = dupesPicked < 2;
    dedupe.textContent = 'Keep one of each (' + dupesPicked + ' selected)';
    for (const box of els.body.querySelectorAll('.group-check')) {
      const ids = groupMembers(box.dataset.section);
      const picked = ids.filter((id) => state.selected.has(id)).length;
      box.checked = picked > 0 && picked === ids.length;
      box.indeterminate = picked > 0 && !box.checked;
    }
  }

  function syncSelectionToExistingTabs() {
    const live = new Set(state.tabs.map((t) => t.id));
    for (const id of Array.from(state.selected)) {
      if (!live.has(id)) state.selected.delete(id);
    }
  }

  function badgeHtml(tab) {
    const isDup = state.dupIds.has(tab.id);
    const types = TH.classifyTypes(tab, { isDuplicate: isDup }).filter((t) => !(t === 'grouped' && state.viewMode === 'groups'));
    // Don't show 'plain' badge; it's noise.
    return types
      .filter((t) => t !== 'plain')
      .map((t) => '<span class="badge badge-' + escapeHtml(t) + '">' + escapeHtml(TH.tabTypeLabel(t)) + '</span>')
      .join(' ');
  }

  function faviconHtml(tab) {
    const url = tab.favIconUrl || '';
    if (url && !url.startsWith('chrome://')) {
      return '<img class="favicon" src="' + escapeHtml(url) + '" alt="" loading="lazy">';
    }
    return '<span class="favicon placeholder" aria-hidden="true"></span>';
  }

  function heapOn() {
    return !!state.config.heapEnabled && state.heapAvailable;
  }

  function heapCellHtml(tab) {
    if (!heapOn()) return '';
    const h = state.heap[tab.id];
    let text = '-';
    let tip = 'Not measured';
    if (h && h.error) {
      text = 'n/a';
      tip = h.error;
    } else if (h) {
      text = TH.formatBytes(h.usedSize);
      tip = TH.formatBytes(h.totalSize) + ' allocated, measured ' + fmtTime(h.measuredAt);
    }
    return '<td class="col-heap" title="' + escapeHtml(tip) + '">' + escapeHtml(text) + '</td>';
  }

  function rowHtml(tab, now, group) {
    const selected = state.selected.has(tab.id);
    const domain = TH.getDomain(tab.url || tab.pendingUrl || '');
    const lastAccessed = tab.lastAccessed || 0;
    const firstSeen = state.firstSeen[String(tab.id)] || 0;
    const title = tab.title || tab.pendingUrl || tab.url || '(untitled)';
    const url = tab.url || tab.pendingUrl || '';
    const win = state.windowNumbers.get(tab.windowId) || '';
    const classes = 'tab-row' + (tab.discarded ? ' is-discarded' : '') + (tab.active ? ' is-active' : '') +
      (selected ? ' selected' : '') + (group ? ' in-group' : '') + (state.cursor === tab.id ? ' cursor' : '');

    return '<tr class="' + classes + '"' + (group ? ' data-color="' + escapeHtml(group.color) + '"' : '') + ' draggable="true" tabindex="-1" data-tab-id="' + tab.id + '" data-window-id="' + (tab.windowId || '') + '" data-section="' + (group ? group.id : -1) + '">' +
      '<td class="col-check"><input type="checkbox" class="row-check" data-id="' + tab.id + '"' + (selected ? ' checked' : '') + ' aria-label="Select ' + escapeHtml(title) + '"></td>' +
      '<td class="col-title">' +
        '<div class="tab-cell">' +
          faviconHtml(tab) +
          '<div class="title-wrap">' +
            '<span class="title-text" data-focus-id="' + tab.id + '" data-focus-window="' + (tab.windowId || '') + '" title="' + escapeHtml(url) + '">' + escapeHtml(title) + '</span>' +
            '<span class="url-text" title="' + escapeHtml(url) + '">' + escapeHtml(url) + '</span>' +
            (tab.note ? '<span class="note-text">' + escapeHtml(tab.note) + '</span>' : '') +
          '</div>' +
          '<button type="button" class="row-archive btn btn-small btn-ghost" data-row-archive="' + tab.id + '" title="Archive this tab (close and keep)">Archive</button>' +
        '</div>' +
      '</td>' +
      '<td class="col-domain"><span class="domain-text domain-link" data-filter-domain="' + escapeHtml(domain) + '" title="Filter to ' + escapeHtml(domain) + '">' + escapeHtml(domain) + '</span></td>' +
      '<td class="col-window">' + escapeHtml(String(win)) + '</td>' +
      '<td class="col-accessed"><span class="age-text" title="' + escapeHtml(fmtTime(lastAccessed)) + '">' + escapeHtml(relative(lastAccessed, now)) + '</span></td>' +
      '<td class="col-age"><span class="age-text" title="' + escapeHtml(fmtTime(firstSeen)) + '">' + escapeHtml(relative(firstSeen, now)) + '</span></td>' +
      heapCellHtml(tab) +
      '<td class="col-status"><div class="badges">' + badgeHtml(tab) +
        (tab.discarded && now - lastAccessed > TH.DAY ? '<span class="badge badge-stale" title="Slept for ' + escapeHtml(relative(lastAccessed, now)) + '; the page may be outdated">stale</span>' : '') +
      '</div></td>' +
    '</tr>';
  }

  // Tab groups in strip order, then everything that is not grouped. Section -1 is "not grouped".
  function sections(tabs) {
    if (state.viewMode !== 'groups' || state.groups.length === 0) return [{ group: null, tabs, plain: true }];
    const byId = new Map(state.groups.map((g) => [g.id, { group: g, tabs: [] }]));
    const loose = { group: null, tabs: [] };
    for (const t of tabs) (byId.get(t.groupId) || loose).tabs.push(t);
    const at = (s) => Math.min(...s.tabs.map((t) => t.index));
    const grouped = Array.from(byId.values()).filter((s) => s.tabs.length)
      .sort((a, b) => a.group.windowId - b.group.windowId || at(a) - at(b));
    // The ungrouped header stays while there are groups, so there is somewhere to drag a tab out to.
    return state.place.groups === 'last' ? [loose, ...grouped] : [...grouped, loose];
  }

  const groupMembers = (section) => state.items.filter((i) => i.tab && String(i.section) === String(section)).map((i) => i.tab.id);

  function headerHtml(item) {
    const g = item.group;
    const open = !item.folded;
    const name = g ? g.title || '(unnamed group)' : 'Not in a group';
    const win = g && state.windowNumbers.size > 1 ? ' <span class="muted">window ' + state.windowNumbers.get(g.windowId) + '</span>' : '';
    // Spanning a hidden column would make the fixed layout invent room for it.
    const columns = Array.from(document.querySelectorAll('.tab-table thead th')).filter((th) => getComputedStyle(th).display !== 'none').length;
    return '<tr class="group-row" data-section="' + item.section + '"' + (g ? ' data-color="' + escapeHtml(g.color) + '"' : '') + '>' +
      '<td class="col-check"><input type="checkbox" class="group-check" data-section="' + item.section + '" aria-label="Select all in ' + escapeHtml(name) + '"></td>' +
      '<td colspan="' + (columns - 1) + '"><div class="group-head">' +
        '<button type="button" class="group-toggle" data-fold="' + item.section + '" aria-expanded="' + open + '"><span class="chev" aria-hidden="true">▾</span><span class="swatch"></span>' + escapeHtml(name) + '</button>' +
        '<span class="muted">' + item.count + (item.count === 1 ? ' tab' : ' tabs') + '</span>' + win +
      '</div></td></tr>';
  }

  // The rows to show, in order. Folded groups keep their header; a search opens everything.
  function buildItems(tabs) {
    const items = [];
    for (const s of sections(tabs)) {
      const section = s.group ? s.group.id : -1;
      const folded = !s.plain && !state.query && state.folded.has(section);
      if (!s.plain) items.push({ header: true, group: s.group, section, folded, count: s.tabs.length });
      // Members of folded groups stay known, so the header checkbox can still select them.
      s.tabs.forEach((tab) => items.push({ tab, group: s.group, section, folded }));
    }
    return items;
  }

  function render() {
    const token = ++state.renderToken;
    const tabs = getVisibleTabs();
    state.items = buildItems(tabs);
    const rows = state.items.filter((i) => i.header || !i.folded);
    state.visibleTabIds = rows.filter((i) => i.tab).map((i) => i.tab.id);
    if (!state.visibleTabIds.includes(state.cursor)) state.cursor = null;

    const now = state.raw ? state.raw.now : Date.now();
    els.searchCount.textContent = tabs.length + ' shown';
    els.empty.hidden = tabs.length !== 0;
    const place = $('group-place');
    const choices = [['first', 'Groups first'], ['last', 'Groups last']].concat(state.viewMode === 'list' ? [['mixed', 'Groups mixed in']] : []);
    place.innerHTML = choices.map(([v, label]) => '<option value="' + v + '">' + label + '</option>').join('');
    place.value = state.place[state.viewMode];
    place.hidden = state.groups.length === 0;
    $('strip-apply').hidden = state.groups.length === 0 || place.value === 'mixed';
    $('groups-fold').hidden = state.viewMode !== 'groups' || state.groups.length === 0;
    $('groups-fold').textContent = state.groups.every((g) => state.folded.has(g.id)) ? 'Expand all' : 'Collapse all';
    for (const b of document.querySelectorAll('[data-view-mode]')) b.setAttribute('aria-pressed', String(b.dataset.viewMode === state.viewMode));
    for (const b of document.querySelectorAll('[data-sort-key]')) {
      b.toggleAttribute('aria-sort-active', b.dataset.sortKey === state.sortKey);
      b.dataset.arrow = state.sortDir === 'desc' ? '↓' : '↑';
    }

    // Chunked render to stay responsive with hundreds of rows.
    const CHUNK = 150;
    const focused = els.body.contains(document.activeElement);
    const html = (item) => (item.header ? headerHtml(item) : rowHtml(item.tab, now, item.group));
    const shown = tabs.length ? rows : [];
    let index = 0;
    function flush() {
      if (token !== state.renderToken) return;
      const part = shown.slice(index, index + CHUNK).map(html).join('');
      if (index === 0) els.body.innerHTML = part;
      else els.body.insertAdjacentHTML('beforeend', part);
      index += CHUNK;
      if (index < shown.length) return void requestAnimationFrame(flush);
      updateSelectionInfo();
      if (focused) focusCursor();
    }
    requestAnimationFrame(flush);
  }

  async function refresh() {
    const token = ++state.fetchToken;
    const resp = await send({ type: 'getState' });
    if (token !== state.fetchToken) return; // A newer refresh has already answered.
    if (!resp || resp.error) {
      console.error('Tab Haven: getState failed', resp && resp.error);
      return;
    }
    state.raw = resp;
    state.tabs = (resp.tabs || []).filter((t) => state.showOwn || !(t.url || t.pendingUrl || '').startsWith(OWN))
      .map((t) => ({ ...t, note: (resp.notes || {})[t.id] || '' }));
    state.groups = resp.groups || [];
    // Chrome's window IDs are long and arbitrary; number them 1, 2, 3 instead.
    const windowIds = Array.from(new Set(state.tabs.map((t) => t.windowId))).sort((a, b) => a - b);
    state.windowNumbers = new Map(windowIds.map((id, i) => [id, i + 1]));
    state.firstSeen = resp.firstSeen || {};
    state.config = { ...TH.defaultConfig(), ...(resp.config || {}) };
    state.dupCounts = resp.dupCounts || {};

    state.heapAvailable = !!resp.heapAvailable;
    // A reading belongs to the page it was taken on.
    const urls = new Map(state.tabs.map((t) => [t.id, t.url]));
    for (const [id, h] of Object.entries(state.heap)) {
      if (!urls.has(Number(id)) || (h.url && urls.get(Number(id)) !== h.url)) delete state.heap[id];
    }

    state.dupIds = new Set();
    const listed = new Set(state.tabs.map((t) => t.id));
    (resp.duplicates || []).forEach((d) => (d.tabIds || []).forEach((id) => { if (listed.has(id)) state.dupIds.add(id); }));

    syncSelectionToExistingTabs();
    window.ExportUI.sync();
    window.SortUI.sync();
    window.GroupUI.sync();
    syncConfigUi();
    syncSortDirUi();
    syncFilterPills();
    updateStats();
    void updateHealth(token);
    render();
    window.dispatchEvent(new Event('th-refreshed'));
  }

  // One grade for the whole browser: duplicates, sleeping tabs, budget excess and window sprawl.
  async function updateHealth(token) {
    const tabs = state.tabs;
    const dupes = tabs.filter((t) => state.dupIds.has(t.id)).length;
    const sleeping = tabs.filter((t) => t.discarded).length;
    const eligible = tabs.filter((t) => !t.active && !t.pinned && !t.audible && !t.discarded);
    const windows = state.windowNumbers.size;
    const excess = ((await send({ type: 'budget' })) || {}).excess || 0;
    if (token !== state.fetchToken) return;
    const score = Math.max(0, Math.round(100
      - Math.min(30, dupes * 4)
      - Math.min(30, excess * 3)
      - Math.min(20, sleeping)
      - Math.min(10, Math.max(0, windows - 3) * 2)));
    const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
    $('health').hidden = tabs.length === 0;
    const gradeEl = $('health-grade');
    gradeEl.textContent = grade;
    gradeEl.dataset.grade = grade;
    const notes = [tabs.length + ' open'];
    if (dupes) notes.push(dupes + ' duplicate' + (dupes === 1 ? '' : 's'));
    if (sleeping) notes.push(sleeping + ' sleeping');
    if (excess) notes.push(excess + ' over budget');
    const verdict = grade === 'A' ? 'Tabs are in good shape.'
      : grade === 'B' ? 'A little tidying would help.'
      : grade === 'C' ? 'Worth a quick clean-up.'
      : 'This needs attention.';
    $('health-text').textContent = verdict + ' — ' + notes.join(' · ');
    $('health-dupes').hidden = dupes === 0;
    $('health-dupes').textContent = 'Close ' + dupes + ' duplicate' + (dupes === 1 ? '' : 's');
    const sleepBtn = $('health-sleep');
    sleepBtn.hidden = eligible.length === 0;
    sleepBtn.textContent = 'Sleep ' + eligible.length + ' inactive';
    sleepBtn.onclick = async () => {
      const r = await send({ type: 'discardTabs', tabIds: eligible.map((t) => t.id) });
      if (r && r.error) return toast(r.error);
      toast('Slept ' + eligible.length + ' tab' + (eligible.length === 1 ? '' : 's') + '.');
      await refresh();
    };
  }

  function syncConfigUi() {
    renderRules();
    renderWhitelist();
    syncHeapUi();
  }

  const MATCH_LABELS = {
    title_contains: 'title contains',
    title_regex: 'title regex',
    url_contains: 'URL contains',
    url_regex: 'URL regex',
    domain: 'domain'
  };

  function renderRules() {
    const rules = TH.normalizeRules(state.config.groupRules);
    els.rulesCount.textContent = rules.length ? '(' + rules.length + ')' : '';
    els.ruleList.innerHTML = rules.map((r, i) =>
      '<li data-index="' + i + '">' +
        '<label class="check-label"><input type="checkbox" data-rule-flag="enabled"' + (r.enabled ? ' checked' : '') + '> On</label>' +
        '<label class="check-label"><input type="checkbox" data-rule-flag="auto"' + (r.auto ? ' checked' : '') + '> Auto</label>' +
        '<span class="item-text">' + escapeHtml(MATCH_LABELS[r.match]) + ' <code>' + escapeHtml(r.pattern) + '</code> → ' +
          escapeHtml(r.groupName || (r.match === 'domain' ? 'the domain' : r.name)) + '</span>' +
        '<button type="button" class="btn btn-small" data-rule-up' + (i === 0 ? ' disabled' : '') + ' aria-label="Move rule up">↑</button>' +
        '<button type="button" class="btn btn-small btn-danger" data-rule-delete>Delete</button>' +
      '</li>').join('');
  }

  function renderWhitelist() {
    const list = TH.normalizeWhitelist(state.config.dupeWhitelist);
    els.whiteCount.textContent = list.length ? '(' + list.length + ')' : '';
    els.whiteList.innerHTML = list.map((d) =>
      '<li><span class="item-text"><code>' + escapeHtml(d) + '</code></span>' +
      '<button type="button" class="btn btn-small btn-danger" data-white-delete="' + escapeHtml(d) + '">Remove</button></li>').join('');
  }

  function syncHeapUi() {
    const on = heapOn();
    els.heapEnabled.checked = !!state.config.heapEnabled;
    els.heapHeader.hidden = !on;
    els.sortHeap.hidden = !on;
    els.heapMeasure.disabled = !on || state.selected.size === 0;
    if (!on && state.sortKey === 'heap') {
      state.sortKey = 'lastAccessed';
      els.sortKey.value = state.sortKey;
    }
    if (state.config.heapEnabled && !state.heapAvailable) {
      els.heapStatus.textContent = 'Debugger permission is not in this build.';
    }
  }

  async function saveConfig(patch) {
    const resp = await send({ type: 'setConfig', patch });
    if (!resp || resp.error) console.error('Tab Haven: setConfig failed', resp && resp.error);
    await refresh();
  }

  function addWhitelist(domains) {
    return saveConfig({ dupeWhitelist: TH.normalizeWhitelist(state.config.dupeWhitelist.concat(domains)) });
  }

  function bindExtraEvents() {
    els.ruleForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rule = {
        id: 'rule-' + Date.now().toString(36),
        name: els.ruleGroup.value.trim() || els.rulePattern.value.trim().slice(0, 40),
        match: els.ruleMatch.value,
        pattern: els.rulePattern.value,
        groupName: els.ruleGroup.value,
        auto: els.ruleAuto.checked
      };
      const error = TH.ruleError(rule);
      els.rulePattern.setCustomValidity(error);
      if (error) {
        els.rulePattern.reportValidity();
        return;
      }
      els.ruleForm.reset();
      await saveConfig({ groupRules: state.config.groupRules.concat(rule) });
    });
    els.rulePattern.addEventListener('input', () => els.rulePattern.setCustomValidity(''));
    els.ruleMatch.addEventListener('change', () => els.rulePattern.setCustomValidity(''));

    els.rulesApply.addEventListener('click', async () => {
      const ids = getSelectedIds();
      await send({ type: 'applyGroupRules', tabIds: ids.length > 0 ? ids : null });
      await refresh();
    });

    els.ruleList.addEventListener('change', (e) => {
      const flag = e.target.getAttribute('data-rule-flag');
      if (!flag) return;
      const rules = TH.normalizeRules(state.config.groupRules);
      rules[Number(e.target.closest('li').dataset.index)][flag] = e.target.checked;
      saveConfig({ groupRules: rules });
    });
    els.ruleList.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const i = Number(btn.closest('li').dataset.index);
      const rules = TH.normalizeRules(state.config.groupRules);
      if (btn.hasAttribute('data-rule-delete')) rules.splice(i, 1);
      else if (i > 0) rules.splice(i - 1, 2, rules[i], rules[i - 1]);
      saveConfig({ groupRules: rules });
    });

    els.whiteForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const domain = TH.normalizeDomainEntry(els.whiteDomain.value);
      els.whiteDomain.setCustomValidity(domain ? '' : 'Enter a domain, for example example.com');
      if (!domain) {
        els.whiteDomain.reportValidity();
        return;
      }
      els.whiteForm.reset();
      await addWhitelist([domain]);
    });
    els.whiteDomain.addEventListener('input', () => els.whiteDomain.setCustomValidity(''));
    els.whiteSelected.addEventListener('click', () => {
      const domains = state.tabs
        .filter((t) => state.selected.has(t.id) && TH.safeHostname(t.url))
        .map((t) => TH.getDomain(t.url));
      if (domains.length > 0) addWhitelist(domains);
    });
    els.whiteList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-white-delete]');
      if (!btn) return;
      const gone = btn.getAttribute('data-white-delete');
      saveConfig({ dupeWhitelist: state.config.dupeWhitelist.filter((d) => d !== gone) });
    });

    els.heapEnabled.addEventListener('change', () => {
      els.heapStatus.textContent = '';
      saveConfig({ heapEnabled: els.heapEnabled.checked });
    });
    els.heapMeasure.addEventListener('click', async () => {
      const ids = getSelectedIds();
      els.heapMeasure.disabled = true;
      els.heapStatus.textContent = 'Measuring ' + ids.length + ' tabs…';
      const resp = await send({ type: 'measureHeap', tabIds: ids });
      const results = (resp && resp.results) || {};
      Object.assign(state.heap, results);
      const failed = Object.values(results).filter((r) => r.error).length;
      els.heapStatus.textContent = resp && resp.error
        ? resp.error
        : 'Measured ' + (Object.keys(results).length - failed) + ', unavailable ' + failed + '.';
      await refresh();
    });
  }

  function syncFilterPills() {
    document.querySelectorAll('[data-filter-pill]').forEach((pill) => {
      const val = pill.getAttribute('data-filter-pill');
      pill.classList.toggle('active', val === state.filterType);
    });
  }

  function setFilter(value) {
    state.filterType = value;
    syncFilterPills();
    updateStats();
    render();
  }

  function syncSortDirUi() {
    const icon = els.sortDir.querySelector('.dir-icon');
    const text = els.sortDir.querySelector('.dir-text');
    els.sortDir.dataset.dir = state.sortDir;
    if (icon) icon.textContent = state.sortDir === 'desc' ? '↓' : '↑';
    if (text) text.textContent = state.sortDir === 'desc' ? 'Newest' : 'Oldest';
    els.sortDir.setAttribute('aria-label', state.sortDir === 'desc' ? 'Sort descending' : 'Sort ascending');
  }

  function getSelectedIds() {
    return Array.from(state.selected);
  }

  async function actOnSelected(action) {
    const ids = getSelectedIds();
    if (ids.length === 0) return;
    if (action === 'discard') {
      await send({ type: 'discardTabs', tabIds: ids });
    } else if (action === 'close') {
      if (state.config.confirmBulkClose && ids.length > 1) {
        const ok = confirm('Close ' + ids.length + ' tabs?');
        if (!ok) return;
      }
      await send({ type: 'closeTabs', tabIds: ids });
      ids.forEach((id) => state.selected.delete(id));
    } else if (action === 'ungroup') {
      await send({ type: 'ungroupTabs', tabIds: ids });
    }
    await refresh();
  }

  // ---------- layout, keyboard and drag ----------
  function setViewMode(mode) {
    state.viewMode = mode;
    pref.set('thView', mode);
    render();
  }

  function fold(ids, folded) {
    ids.forEach((id) => (folded ? state.folded.add(id) : state.folded.delete(id)));
    pref.set('thFolded', Array.from(state.folded));
    render();
  }

  function setPlace(value) {
    state.place[state.viewMode] = value;
    pref.set(state.viewMode === 'list' ? 'thPlaceList' : 'thPlaceGroups', value);
    render();
  }

  async function placeStrip(where) {
    const r = await send({ type: 'placeGroups', where });
    if (r.error) return toast(r.error);
    await refresh();
    const failed = r.failed ? ' ' + r.failed + ' could not be moved.' : '';
    if (!r.moved) return toast('Groups are already ' + where + ' in every window.' + failed);
    toast('Moved ' + r.moved + ' group(s) to the ' + (where === 'first' ? 'start' : 'end') + ' of the tab strip.' + failed,
      () => send({ type: 'restoreGroups', previous: r.previous }));
  }

  function focusCursor() {
    const row = els.body.querySelector('tr.cursor');
    if (row) row.focus({ preventScroll: false });
  }

  function moveCursor(step) {
    const ids = state.visibleTabIds;
    if (ids.length === 0) return;
    const i = ids.indexOf(state.cursor);
    state.cursor = ids[i === -1 ? (step > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, i + step))];
    els.body.querySelectorAll('tr.cursor').forEach((r) => r.classList.remove('cursor'));
    const row = els.body.querySelector('tr.tab-row[data-tab-id="' + state.cursor + '"]');
    if (row) row.classList.add('cursor');
    focusCursor();
  }

  function toggleSelected(id, on) {
    const want = on === undefined ? !state.selected.has(id) : on;
    if (want) state.selected.add(id);
    else state.selected.delete(id);
    const row = els.body.querySelector('tr.tab-row[data-tab-id="' + id + '"]');
    if (row) {
      row.classList.toggle('selected', want);
      row.querySelector('.row-check').checked = want;
    }
    updateSelectionInfo();
  }

  // Keys act on the selection, or else on the row under the cursor.
  function target() {
    if (state.selected.size === 0 && state.cursor != null) toggleSelected(state.cursor, true);
    return getSelectedIds();
  }

  function onKey(e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      return window.Palette.open();
    }
    if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target;
    if (el === els.search) {
      if (e.key === 'ArrowDown') { e.preventDefault(); els.search.blur(); moveCursor(1); }
      if (e.key === 'Escape') {
        if (els.search.value) { els.search.value = ''; state.query = ''; render(); } else els.search.blur();
      }
      return;
    }
    if (el.closest && el.closest('input:not([type=checkbox]), textarea, select, [popover]')) return;
    const actions = {
      '/': () => { els.search.focus(); els.search.select(); },
      ArrowDown: () => moveCursor(1),
      ArrowUp: () => moveCursor(-1),
      x: () => { if (state.cursor != null) toggleSelected(state.cursor); },
      e: () => { if (target().length) $('act-archive').click(); },
      g: () => { if (target().length) window.Palette.open('Add to group: '); },
      Escape: () => { if (state.selected.size) { state.selected.clear(); render(); } }
    };
    if (e.key === 'Enter' && el.matches('tr.tab-row')) {
      e.preventDefault();
      send({ type: 'focusTab', tabId: Number(el.dataset.tabId), windowId: Number(el.dataset.windowId) });
    } else if (Object.hasOwn(actions, e.key)) {
      e.preventDefault();
      actions[e.key]();
    }
  }

  let dragged = [];
  function bindDrag() {
    const clear = () => els.body.querySelectorAll('.drop-target').forEach((r) => r.classList.remove('drop-target'));
    const header = (e) => {
      const row = e.target.closest && e.target.closest('tr[data-section]');
      return row && state.viewMode === 'groups' && state.groups.length ? els.body.querySelector('tr.group-row[data-section="' + row.dataset.section + '"]') : null;
    };
    els.body.addEventListener('dragstart', (e) => {
      const row = e.target.closest('tr.tab-row');
      if (!row) return;
      const id = Number(row.dataset.tabId);
      dragged = state.selected.has(id) ? getSelectedIds() : [id];
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragged.length + ' tab(s)');
      row.classList.add('dragging');
    });
    els.body.addEventListener('dragover', (e) => {
      const into = dragged.length && header(e);
      if (!into) return;
      e.preventDefault();
      if (!into.classList.contains('drop-target')) { clear(); into.classList.add('drop-target'); }
    });
    els.body.addEventListener('drop', async (e) => {
      const into = dragged.length && header(e);
      if (!into) return;
      e.preventDefault();
      const section = Number(into.dataset.section);
      const ids = dragged;
      dragged = [];
      clear();
      const r = await send({ type: 'addToGroup', tabIds: ids, ...(section === -1 ? { ungroup: true } : { groupId: section }) });
      if (r.error) return toast(r.error);
      await refresh();
      toast((section === -1 ? 'Took ' + r.grouped + ' tab(s) out of their group.' : 'Moved ' + r.grouped + ' tab(s) to ' + (r.name || 'the group') + '.'),
        () => send({ type: 'undoAddToGroup', previous: r.previous }));
    });
    els.body.addEventListener('dragend', () => {
      dragged = [];
      clear();
      els.body.querySelectorAll('.dragging').forEach((r) => r.classList.remove('dragging'));
    });
  }

  function openTools(section) {
    if (!els.tools.open) els.tools.showModal();
    if (section) {
      $(section).open = true;
      $(section).scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------- where you stand ----------
  async function welcome(force) {
    if (!force && (await chrome.storage.local.get('thWelcomeDone')).thWelcomeDone) return;
    // Count only what closing would remove: one copy is kept, and active or pinned tabs always stay.
    const spare = (state.raw.duplicates || []).reduce((n, d) => {
      const copies = state.tabs.filter((t) => d.tabIds.includes(t.id));
      if (copies.length < 2) return n;
      const keep = TH.pickKeepTab(copies, 'recent');
      return n + copies.filter((t) => t.id !== keep && !t.active && !t.pinned).length;
    }, 0);
    const preview = await send({ type: 'autoArchivePreview' });
    const stale = (preview.tabs || []).map((t) => t.id);
    const days = state.config.autoArchiveDays;
    if (!force && spare === 0 && stale.length === 0) return;
    $('welcome-title').textContent = 'You have ' + state.tabs.length + ' tabs open.';
    const found = [];
    if (spare) found.push(spare + (spare === 1 ? ' is an extra copy' : ' are extra copies'));
    if (stale.length) found.push(stale.length + (stale.length === 1 ? ' has' : ' have') + ' not been used for ' + days + ' days');
    $('welcome-text').textContent = found.length
      ? found.join(', and ') + '. Closing copies saves a snapshot first, and archiving keeps pages searchable with undo.'
      : 'No extra copies and nothing untouched for ' + days + ' days. Tidy.';
    $('welcome-dupes').hidden = spare === 0;
    $('welcome-dupes').textContent = 'Close ' + spare + ' extra copies';
    $('welcome-stale').hidden = stale.length === 0;
    $('welcome-stale').textContent = 'Archive ' + stale.length + ' old tabs';
    $('welcome-dupes').onclick = async () => {
      await send({ type: 'takeSnapshot' });
      const r = await send({ type: 'sleepDuplicates', strategy: 'recent', tabIds: null });
      await refresh();
      toast(r.error || 'Closed ' + r.closed + ' extra copies. A snapshot is in the Library.');
      await welcome(true);
    };
    $('welcome-stale').onclick = async () => {
      const r = await send({ type: 'archiveTabs', tabIds: stale });
      await refresh();
      toast(r.error || 'Archived ' + r.archived + ' tabs.', r.archived ? r.batchId : null);
      await welcome(true);
    };
    $('welcome').hidden = false;
  }

  function bindLayout() {
    new ResizeObserver(() => document.documentElement.style.setProperty('--top', $('topbar').offsetHeight + 'px')).observe($('topbar'));
    ['(max-width: 1100px)', '(max-width: 800px)'].forEach((q) => matchMedia(q).addEventListener('change', () => render()));
    document.querySelectorAll('[data-view-mode]').forEach((b) => b.addEventListener('click', () => setViewMode(b.dataset.viewMode)));
    document.querySelectorAll('[data-sort-key]').forEach((b) => b.addEventListener('click', () => {
      if (state.sortKey === b.dataset.sortKey) state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      else state.sortKey = els.sortKey.value = b.dataset.sortKey;
      syncSortDirUi();
      render();
    }));
    $('group-place').addEventListener('change', (e) => setPlace(e.target.value));
    $('strip-apply').addEventListener('click', () => placeStrip(state.place[state.viewMode]));
    $('groups-fold').addEventListener('click', () => {
      const ids = state.groups.map((g) => g.id);
      fold(ids, !ids.every((id) => state.folded.has(id)));
    });
    $('show-own').checked = state.showOwn;
    $('show-own').addEventListener('change', (e) => {
      state.showOwn = e.target.checked;
      pref.set('thShowOwn', state.showOwn);
      refresh();
    });
    $('tools-open').addEventListener('click', () => openTools());
    $('health-dupes').addEventListener('click', () => $('act-close-dupes').click());
    $('tools-close').addEventListener('click', () => els.tools.close());
    els.tools.addEventListener('click', (e) => { if (e.target === els.tools) els.tools.close(); });
    $('more-menu').addEventListener('click', (e) => { if (e.target.closest('button')) $('more-menu').hidePopover(); });
    // Open the selection menu just above its button.
    $('more-menu').addEventListener('toggle', (e) => {
      if (e.newState !== 'open') return;
      const at = $('act-more').getBoundingClientRect();
      const menu = $('more-menu');
      menu.style.left = Math.max(8, Math.min(at.left, innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.bottom = (innerHeight - at.top + 8) + 'px';
    });
    $('palette-open').addEventListener('click', () => window.Palette.open());
    $('welcome-triage').addEventListener('click', () => { location.href = 'library.html#triage'; });
    $('welcome-dismiss').addEventListener('click', async () => {
      $('welcome').hidden = true;
      await chrome.storage.local.set({ thWelcomeDone: true });
    });
    bindDrag();
  }

  // Everything the command palette can do. Group commands act on the selection or the cursor row.
  function commands() {
    const press = (id) => () => $(id).click();
    const list = [];
    const picked = state.selected.size || (state.cursor != null ? 1 : 0);
    if (picked) {
      const on = ' (' + picked + ' tab' + (picked === 1 ? '' : 's') + ')';
      const addTo = (value) => () => { target(); window.GroupUI.sync(); $('act-group').value = value; $('act-group').dispatchEvent(new Event('change')); };
      list.push({ name: 'Add to group: New group…', hint: on, run: addTo('new') });
      state.groups.forEach((g) => list.push({ name: 'Add to group: ' + (g.title || '(unnamed group)'), hint: 'window ' + state.windowNumbers.get(g.windowId), run: addTo(String(g.id)) }));
      [['Archive', 'act-archive'], ['Sleep', 'act-sleep'], ['Close', 'act-close'], ['Add a note', 'act-note'], ['Export links', 'act-export'], ['Save pages as Markdown', 'act-pages'], ['Save pages to a folder', 'act-pages-folder'], ['Remove from group', 'act-ungroup']]
        .forEach(([name, id]) => list.push({ name, hint: on, run: () => { target(); press(id)(); } }));
      if (!$('act-merge').hidden) list.push({ name: 'Merge groups…', hint: on, run: press('act-merge') });
      list.push({ name: 'Clear selection', run: press('select-none') });
    }
    list.push({ name: 'Select all shown', run: press('select-all') });
    [['all', 'all tabs'], ['duplicate', 'duplicates'], ['discarded', 'sleeping tabs'], ['audible', 'tabs playing audio'], ['pinned', 'pinned tabs'], ['grouped', 'grouped tabs']]
      .forEach(([value, label]) => list.push({ name: 'Show ' + label, run: () => setFilter(value) }));
    list.push({ name: 'Layout: groups', run: () => setViewMode('groups') }, { name: 'Layout: plain list', run: () => setViewMode('list') });
    list.push({ name: 'Dashboard: tab groups first', run: () => setPlace('first') }, { name: 'Dashboard: tab groups last', run: () => setPlace('last') });
    list.push({ name: 'Tab strip: move groups to the start', run: () => placeStrip('first') }, { name: 'Tab strip: move groups to the end', run: () => placeStrip('last') });
    list.push({ name: 'Resume: reopen the most recent snapshot', run: async () => {
      const r = await send({ type: 'restoreLatestSnapshot' });
      if (r.error) return toast(r.error);
      toast('Reopened ' + r.opened + ' tabs from the latest snapshot.');
      await refresh();
    } });
    list.push({ name: 'Collapse all groups', run: () => fold(state.groups.map((g) => g.id), true) }, { name: 'Expand all groups', run: () => fold(state.groups.map((g) => g.id), false) });
    [['grouping-panel', 'Group tabs automatically'], ['export-panel', 'Export links'], ['sort-panel', 'Sort tabs within groups'], ['topic-panel', 'Group by topic']]
      .forEach(([id, label]) => list.push({ name: 'Tools: ' + label, run: () => openTools(id) }));
    list.push({ name: 'Tools: Rules, duplicate whitelist and memory', run: () => openTools() });
    ['search', 'archive', 'triage', 'snoozed', 'snapshots', 'bookmarks', 'settings']
      .forEach((view) => list.push({ name: 'Library: ' + view, run: () => { location.href = 'library.html#' + view; } }));
    list.push({ name: 'Where do I stand? Summary of tabs', run: () => welcome(true) });
    // Leap to tabs by favorite color, for mouse people or unbound shortcuts.
    const colorName = (hex) => {
      const name = Object.entries(TH.TAB_COLORS).find(([, h]) => h === hex)?.[0] || hex;
      return (TH.COLOR_DOTS[hex] ? TH.COLOR_DOTS[hex] + ' ' : '') + name;
    };
    (state.config.colorFavorites || []).forEach((c, i) => {
      list.push({ name: 'Jump to a ' + colorName(c) + ' tab', hint: 'favorite ' + (i + 1), run: async () => {
        const r = await send({ type: 'colorJump', color: c });
        if (r.error) toast(r.error);
        else if (!r.found) toast('No tab is showing that color yet.');
      } });
    });
    // The Web Store build has no update button; the store handles updates.
    const update = document.querySelector('.open-updates');
    if (update) list.push({ name: 'Check for updates', run: () => update.click() });
    state.tabs.forEach((t) => list.push({ name: t.title || t.url, hint: TH.getDomain(t.url), tab: true, run: () => send({ type: 'focusTab', tabId: t.id, windowId: t.windowId }) }));
    return list;
  }

  let toastTimer = null;
  let undoBatchId = null;
  let undoAction = null;
  // The second argument is an archive batch ID, or a function that undoes the action.
  function toast(text, undo) {
    const box = document.getElementById('toast');
    undoAction = typeof undo === 'function' ? undo : null;
    undoBatchId = undo || null;
    document.getElementById('toast-text').textContent = text;
    document.getElementById('toast-undo').hidden = !undoBatchId;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 15000);
  }

  function bindLibraryActions() {
    const byId = (id) => document.getElementById(id);
    byId('toast-undo').addEventListener('click', async () => {
      byId('toast').hidden = true;
      if (undoAction) await undoAction();
      else await send({ type: 'undoBatch', batchId: undoBatchId });
      await refresh();
    });
    byId('act-archive').addEventListener('click', async () => {
      const ids = getSelectedIds();
      if (ids.length === 0) return;
      const r = await send({ type: 'archiveTabs', tabIds: ids });
      if (!r || r.error) return toast('Archive failed: ' + (r && r.error));
      state.selected.clear();
      toast('Archived ' + r.archived + (r.skipped ? ', skipped ' + r.skipped + ' that cannot be reopened' : '') + '.', r.archived ? r.batchId : null);
      await refresh();
    });
    byId('act-snooze').addEventListener('change', async (e) => {
      const wakeAt = TH.snoozeTime(e.target.value, Date.now());
      e.target.value = '';
      const ids = getSelectedIds();
      if (!wakeAt || ids.length === 0) return;
      const r = await send({ type: 'snoozeTabs', tabIds: ids, wakeAt });
      state.selected.clear();
      toast(r.error || 'Snoozed ' + r.snoozed + ' until ' + fmtTime(wakeAt) + '.');
      await refresh();
    });
    const selectedTabs = () => state.tabs.filter((t) => state.selected.has(t.id));
    byId('act-note').addEventListener('click', () => {
      const picked = selectedTabs();
      if (picked.length !== 1) return toast('Select exactly one tab to add a note.');
      const dialog = byId('note-dialog');
      byId('note-text').value = picked[0].note;
      dialog.returnValue = '';
      dialog.onclose = async () => {
        if (dialog.returnValue !== 'save') return;
        const r = await send({ type: 'setNote', url: picked[0].url, note: byId('note-text').value });
        if (r.error) toast(r.error);
        await refresh();
      };
      dialog.showModal();
    });
    byId('act-pages').addEventListener('click', async () => {
      const picked = selectedTabs();
      if (picked.length === 0) return toast('Select the tabs whose pages you want saved.');
      // Must be asked straight from the click.
      // Refusing downloads keeps the pictures inside the file instead of in folders.
      if (!(await chrome.permissions.request({ permissions: ['downloads'], origins: ['http://*/*', 'https://*/*'] })) &&
        !(await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }))) return toast('Saving pages needs access to websites.');
      const pages = [];
      const failed = [];
      for (const [i, tab] of picked.entries()) {
        toast('Reading page ' + (i + 1) + ' of ' + picked.length + '…');
        const page = await send({ type: 'pageMarkdown', tabId: tab.id });
        if (page.error) failed.push((tab.title || tab.url) + ': ' + page.error);
        else pages.push(page);
      }
      if (pages.length) {
        const name = pages.length === 1 ? pages[0].filename : 'pages-' + new Date().toISOString().slice(0, 10) + '.md';
        UI.download(name, pages.map((p) => p.markdown).join('\n---\n\n'), 'text/markdown');
      }
      toast('Saved ' + pages.length + ' page(s).' + (failed.length ? ' Not saved: ' + failed.join('; ') : ''));
    });
    byId('act-pages-folder').addEventListener('click', async () => {
      const picked = selectedTabs();
      if (picked.length === 0) return toast('Select the tabs whose pages you want saved.');
      // Asked straight from the click.
      if (!(await chrome.permissions.request({ permissions: ['downloads'], origins: ['http://*/*', 'https://*/*'] })) &&
        !(await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }))) return toast('Saving pages needs access to websites.');
      const r = await send({ type: 'savePages', tabIds: picked.map((t) => t.id) });
      toast(r.error || ('Saved ' + r.saved + ' page(s) to ' + r.folder + '.' +
        (r.failed && r.failed.length ? ' Not saved: ' + r.failed.map((f) => f.title).join('; ') : '')));
    });
    byId('act-export').addEventListener('click', () => { openTools(); window.ExportUI.open(state.selected.size ? 'selected' : 'all'); });
  }

  function bindEvents() {
    let searchTimer = null;
    els.search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = els.search.value || '';
        render();
      }, 120);
    });

    els.sortKey.addEventListener('change', () => {
      state.sortKey = els.sortKey.value;
      render();
    });

    els.sortDir.addEventListener('click', () => {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      syncSortDirUi();
      render();
    });

    document.querySelectorAll('[data-filter-pill]').forEach((pill) => {
      pill.addEventListener('click', () => {
        setFilter(pill.getAttribute('data-filter-pill') || 'all');
      });
    });

    els.refresh.addEventListener('click', () => { refresh(); });

    els.selectAll.addEventListener('click', () => {
      state.visibleTabIds.forEach((id) => state.selected.add(id));
      render();
    });
    els.selectNone.addEventListener('click', () => {
      state.selected.clear();
      render();
    });
    els.checkMaster.addEventListener('change', () => {
      if (els.checkMaster.checked) {
        state.visibleTabIds.forEach((id) => state.selected.add(id));
      } else {
        state.visibleTabIds.forEach((id) => state.selected.delete(id));
      }
      render();
    });

    els.actSleep.addEventListener('click', () => { actOnSelected('discard'); });
    els.actClose.addEventListener('click', () => { actOnSelected('close'); });
    $('act-dedupe').addEventListener('click', async () => {
      // Only duplicates are in scope, so copies outside the selection are never touched.
      const ids = getSelectedIds().filter((id) => state.dupIds.has(id));
      if (ids.length < 2) return;
      if (!confirm('Close the extra copies among the ' + ids.length + ' selected duplicates? One copy of each stays open, and a snapshot is saved first.')) return;
      const r = await send({ type: 'sleepDuplicates', strategy: els.dupeStrategy.value || 'recent', tabIds: ids });
      if (r && r.error) return toast(r.error);
      toast('Closed ' + r.closed + ' extra cop' + (r.closed === 1 ? 'y' : 'ies') + '; one of each stays open.');
      await refresh();
    });
    els.actUngroup.addEventListener('click', () => { actOnSelected('ungroup'); });

    els.actCloseDupes.addEventListener('click', async () => {
      const strategy = els.dupeStrategy.value || 'recent';
      const scopeIds = getSelectedIds();
      const msg = scopeIds.length > 0
        ? 'Close duplicates within the ' + scopeIds.length + ' selected tabs? (keeps one per URL: ' + strategy + ')'
        : 'Close all duplicate tabs across all windows? (keeps one per URL: ' + strategy + ')';
      if (!confirm(msg)) return;
      await send({ type: 'sleepDuplicates', strategy, tabIds: scopeIds.length > 0 ? scopeIds : null });
      await refresh();
    });

    document.querySelectorAll('[data-group]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.getAttribute('data-group');
        const ids = getSelectedIds();
        await send({ type: 'groupTabs', mode, tabIds: ids.length > 0 ? ids : null });
        await refresh();
      });
    });

    els.body.addEventListener('click', async (e) => {
      const rowArchive = e.target.closest('[data-row-archive]');
      if (rowArchive) {
        const r = await send({ type: 'archiveTabs', tabIds: [Number(rowArchive.getAttribute('data-row-archive'))] });
        if (r && r.error) return toast(r.error);
        toast('Archived.', r && r.archived ? r.batchId : null);
        await refresh();
        return;
      }

      const toggle = e.target.closest('[data-fold]');
      if (toggle) {
        const id = Number(toggle.dataset.fold);
        return fold([id], !state.folded.has(id));
      }

      const focusEl = e.target.closest('[data-focus-id]');
      if (focusEl) {
        const tabId = Number(focusEl.getAttribute('data-focus-id'));
        const windowId = Number(focusEl.getAttribute('data-focus-window'));
        if (tabId) await send({ type: 'focusTab', tabId, windowId });
        return;
      }

      const domainEl = e.target.closest('[data-filter-domain]');
      if (domainEl) {
        const domain = domainEl.getAttribute('data-filter-domain') || '';
        els.search.value = domain;
        state.query = domain;
        render();
        return;
      }

      const row = e.target.closest('tr.tab-row');
      if (!row) return;
      // Let native controls handle themselves; change handler syncs checkboxes.
      if (e.target.closest('a, button, input, select, label')) return;

      const id = Number(row.getAttribute('data-tab-id'));
      if (!id) return;
      state.cursor = id;
      els.body.querySelectorAll('tr.cursor').forEach((r) => r.classList.remove('cursor'));
      row.classList.add('cursor');
      toggleSelected(id);
    });

    els.body.addEventListener('change', (e) => {
      const box = e.target.closest('.group-check');
      if (box) {
        groupMembers(box.dataset.section).forEach((id) => (box.checked ? state.selected.add(id) : state.selected.delete(id)));
        return render();
      }
      const check = e.target.closest('.row-check');
      if (check) toggleSelected(Number(check.dataset.id), check.checked);
    });

    document.addEventListener('keydown', onKey);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refresh();
    });
    window.addEventListener('focus', () => { refresh(); });
  }

  // Hide broken favicons (CSP blocks inline onerror handlers in extension pages).
  els.body.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.classList.contains('favicon')) {
      img.style.display = 'none';
    }
  }, true);

  bindEvents();
  bindExtraEvents();
  bindLibraryActions();
  bindLayout();
  const view = () => ({ tabs: state.tabs, groups: state.groups, selected: state.selected, shown: getVisibleTabs() });
  window.ExportUI.init(view);
  window.TopicUI.init(view, refresh);
  window.SortUI.init(view, refresh);
  window.GroupUI.init(view, refresh, toast);
  window.Palette.init(commands);
  refresh().then(() => state.raw && welcome(false));
})();
