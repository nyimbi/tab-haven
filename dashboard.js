'use strict';

(function () {
  const TH = window.TH;

  const els = {
    statTotal: document.getElementById('stat-total'),
    statWindows: document.getElementById('stat-windows'),
    statDupes: document.getElementById('stat-dupes'),
    statSleeping: document.getElementById('stat-sleeping'),
    search: document.getElementById('search'),
    searchCount: document.getElementById('search-count'),
    sortKey: document.getElementById('sort-key'),
    sortDir: document.getElementById('sort-dir'),
    filterType: document.getElementById('filter-type'),
    refresh: document.getElementById('refresh'),
    selectAll: document.getElementById('select-all'),
    selectNone: document.getElementById('select-none'),
    selectDupes: document.getElementById('select-dupes'),
    actSleep: document.getElementById('act-sleep'),
    actClose: document.getElementById('act-close'),
    actUngroup: document.getElementById('act-ungroup'),
    actCloseDupes: document.getElementById('act-close-dupes'),
    dupeStrategy: document.getElementById('dupe-strategy'),
    autoSleepEnabled: document.getElementById('auto-sleep-enabled'),
    autoSleepMinutes: document.getElementById('auto-sleep-minutes'),
    checkMaster: document.getElementById('check-master'),
    body: document.getElementById('tab-body'),
    empty: document.getElementById('empty'),
    selectionInfo: document.getElementById('selection-info'),
    rulesCount: document.getElementById('rules-count'),
    ruleForm: document.getElementById('rule-form'),
    ruleMatch: document.getElementById('rule-match'),
    rulePattern: document.getElementById('rule-pattern'),
    ruleGroup: document.getElementById('rule-group'),
    ruleAuto: document.getElementById('rule-auto'),
    rulesApply: document.getElementById('rules-apply'),
    ruleList: document.getElementById('rule-list'),
    whiteCount: document.getElementById('white-count'),
    whiteForm: document.getElementById('white-form'),
    whiteDomain: document.getElementById('white-domain'),
    whiteSelected: document.getElementById('white-selected'),
    whiteList: document.getElementById('white-list'),
    heapEnabled: document.getElementById('heap-enabled'),
    heapMeasure: document.getElementById('heap-measure'),
    heapStatus: document.getElementById('heap-status'),
    heapHeader: document.getElementById('th-heap'),
    sortHeap: document.getElementById('sort-heap')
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
    heap: {},
    windowNumbers: new Map(),
    heapAvailable: false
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
    if (!ms) return '—';
    try {
      const d = new Date(ms);
      return d.toLocaleString(undefined, {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return '—';
    }
  }

  function relative(ms, now) {
    if (!ms) return '—';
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
    return tabs;
  }

  function updateStats() {
    const tabs = state.tabs;
    const windows = new Set(tabs.map((t) => t.windowId));
    const dupes = tabs.filter((t) => state.dupIds.has(t.id)).length;
    const sleeping = tabs.filter((t) => t.discarded).length;
    els.statTotal.textContent = String(tabs.length);
    els.statWindows.textContent = String(windows.size);
    els.statDupes.textContent = String(dupes);
    els.statSleeping.textContent = String(sleeping);
  }

  function updateSelectionInfo() {
    const n = state.selected.size;
    els.selectionInfo.textContent = n + ' selected';
    els.selectionInfo.classList.toggle('empty', n === 0);
    els.heapMeasure.disabled = n === 0 || !heapOn();
    if (window.ExportUI) window.ExportUI.sync();
    els.checkMaster.checked = state.visibleTabIds.length > 0 &&
      state.visibleTabIds.every((id) => state.selected.has(id));
    els.checkMaster.indeterminate = n > 0 && !els.checkMaster.checked;
  }

  function syncSelectionToExistingTabs() {
    const live = new Set(state.tabs.map((t) => t.id));
    for (const id of Array.from(state.selected)) {
      if (!live.has(id)) state.selected.delete(id);
    }
  }

  function badgeHtml(tab) {
    const isDup = state.dupIds.has(tab.id);
    const types = TH.classifyTypes(tab, { isDuplicate: isDup });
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
    let text = '—';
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

  function rowHtml(tab, now) {
    const isDup = state.dupIds.has(tab.id);
    const selected = state.selected.has(tab.id);
    const domain = TH.getDomain(tab.url || tab.pendingUrl || '');
    const lastAccessed = tab.lastAccessed || 0;
    const firstSeen = state.firstSeen[String(tab.id)] || 0;
    const title = tab.title || tab.pendingUrl || tab.url || '(untitled)';
    const url = tab.url || tab.pendingUrl || '';
    const win = state.windowNumbers.get(tab.windowId) || '';
    const discarded = tab.discarded ? ' is-discarded' : '';
    const active = tab.active ? ' is-active' : '';
    const sel = selected ? ' selected' : '';

    return '<tr class="tab-row' + discarded + active + sel + '" data-tab-id="' + tab.id + '" data-window-id="' + (tab.windowId || '') + '">' +
      '<td class="col-check"><input type="checkbox" class="row-check" data-id="' + tab.id + '"' + (selected ? ' checked' : '') + '></td>' +
      '<td class="col-title">' +
        '<div class="tab-cell">' +
          faviconHtml(tab) +
          '<div class="title-wrap">' +
            '<span class="title-text" data-focus-id="' + tab.id + '" data-focus-window="' + (tab.windowId || '') + '" title="' + escapeHtml(url) + '">' + escapeHtml(title) + '</span>' +
            '<span class="url-text" title="' + escapeHtml(url) + '">' + escapeHtml(url) + '</span>' +
            (tab.note ? '<span class="note-text">' + escapeHtml(tab.note) + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</td>' +
      '<td class="col-domain"><span class="domain-text domain-link" data-filter-domain="' + escapeHtml(domain) + '" title="Filter to ' + escapeHtml(domain) + '">' + escapeHtml(domain) + '</span></td>' +
      '<td class="col-window">' + escapeHtml(String(win)) + '</td>' +
      '<td class="col-accessed"><span class="age-text" title="' + escapeHtml(fmtTime(lastAccessed)) + '">' + escapeHtml(relative(lastAccessed, now)) + '</span></td>' +
      '<td class="col-age"><span class="age-text" title="' + escapeHtml(fmtTime(firstSeen)) + '">' + escapeHtml(relative(firstSeen, now)) + '</span></td>' +
      heapCellHtml(tab) +
      '<td class="col-status"><div class="badges">' + badgeHtml(tab) + '</div></td>' +
    '</tr>';
  }

  function render() {
    const token = ++state.renderToken;
    const tabs = getVisibleTabs();
    state.visibleTabIds = tabs.map((t) => t.id);

    const now = state.raw ? state.raw.now : Date.now();
    els.searchCount.textContent = tabs.length + ' shown';
    els.empty.hidden = tabs.length !== 0;

    // Chunked render to stay responsive with hundreds of rows.
    const CHUNK = 150;
    let index = 0;
    let html = '';

    function flush() {
      if (token !== state.renderToken) return;
      // First flush replaces; subsequent flushes append.
      if (index <= CHUNK) {
        els.body.innerHTML = html;
      } else {
        els.body.insertAdjacentHTML('beforeend', html);
      }
      html = '';
      if (index < tabs.length) {
        schedule();
      } else {
        updateSelectionInfo();
      }
    }

    function schedule() {
      requestAnimationFrame(() => {
        if (token !== state.renderToken) return;
        const end = Math.min(index + CHUNK, tabs.length);
        for (; index < end; index++) {
          html += rowHtml(tabs[index], now);
        }
        flush();
      });
    }

    if (tabs.length === 0) {
      els.body.innerHTML = '';
      updateSelectionInfo();
      return;
    }

    schedule();
  }

  async function refresh() {
    const resp = await send({ type: 'getState' });
    if (!resp || resp.error) {
      console.error('Tab Haven: getState failed', resp && resp.error);
      return;
    }
    state.raw = resp;
    state.tabs = (resp.tabs || []).map((t) => ({ ...t, note: (resp.notes || {})[t.id] || '' }));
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
    (resp.duplicates || []).forEach((d) => (d.tabIds || []).forEach((id) => state.dupIds.add(id)));

    syncSelectionToExistingTabs();
    window.ExportUI.sync();
    window.SortUI.sync();
    window.GroupUI.sync();
    syncConfigUi();
    syncSortDirUi();
    syncFilterPills();
    updateStats();
    render();
  }

  function syncConfigUi() {
    els.autoSleepEnabled.checked = !!state.config.autoSleepEnabled;
    els.autoSleepMinutes.value = String(state.config.autoSleepMinutes || 60);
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
    els.filterType.value = value;
    syncFilterPills();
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
      if (!(await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] }))) return toast('Saving pages needs access to websites.');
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
    byId('act-export').addEventListener('click', () => window.ExportUI.open(state.selected.size ? 'selected' : 'all'));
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

    els.filterType.addEventListener('change', () => {
      setFilter(els.filterType.value);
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
    els.selectDupes.addEventListener('click', () => {
      state.selected.clear();
      state.tabs.forEach((t) => { if (state.dupIds.has(t.id)) state.selected.add(t.id); });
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

    els.autoSleepEnabled.addEventListener('change', async () => {
      await send({ type: 'setConfig', patch: { autoSleepEnabled: !!els.autoSleepEnabled.checked } });
      await refresh();
    });
    els.autoSleepMinutes.addEventListener('change', async () => {
      const v = Math.max(1, Math.min(1440, Number(els.autoSleepMinutes.value) || 60));
      els.autoSleepMinutes.value = String(v);
      await send({ type: 'setConfig', patch: { autoSleepMinutes: v } });
      await refresh();
    });

    els.body.addEventListener('click', async (e) => {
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
      if (state.selected.has(id)) state.selected.delete(id);
      else state.selected.add(id);

      const check = row.querySelector('.row-check');
      if (check) check.checked = state.selected.has(id);
      row.classList.toggle('selected', state.selected.has(id));
      updateSelectionInfo();
    });

    els.body.addEventListener('change', (e) => {
      const check = e.target.closest('.row-check');
      if (!check) return;
      const id = Number(check.getAttribute('data-id'));
      if (check.checked) state.selected.add(id);
      else state.selected.delete(id);
      updateSelectionInfo();
      const row = check.closest('tr');
      if (row) row.classList.toggle('selected', check.checked);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = ((document.activeElement && document.activeElement.tagName) || '').toLowerCase();
        const editable = document.activeElement && document.activeElement.isContentEditable;
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || editable) return;
        e.preventDefault();
        els.search.focus();
        els.search.select();
      }
      if (e.key === 'Escape' && document.activeElement === els.search) {
        if (els.search.value) {
          els.search.value = '';
          state.query = '';
          render();
        } else {
          els.search.blur();
        }
      }
    });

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
  const view = () => ({ tabs: state.tabs, groups: state.groups, selected: state.selected, shown: getVisibleTabs() });
  window.ExportUI.init(view);
  window.TopicUI.init(view, refresh);
  window.SortUI.init(view, refresh);
  window.GroupUI.init(view, refresh, toast);
  refresh();
})();
