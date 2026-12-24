'use strict';

(function () {
  const TH = window.TH;
  const { send, esc, resultHtml, SNOOZE_OPTIONS, listKeyboard, backgroundOpen } = window.UI;
  const $ = (id) => document.getElementById(id);
  let current = null;
  let noteDirty = false;
  // Half-typed notes, by address, while another tab is looked at.
  const drafts = new Map();
  let hits = [];
  let tabs = [];
  const opened = new Set();

  $('cur-snooze').innerHTML = SNOOZE_OPTIONS;

  async function refresh() {
    const state = await send({ type: 'getState' });
    if (state.error) return;
    const win = await chrome.windows.getCurrent();
    tabs = state.tabs;
    const tab = tabs.find((t) => t.windowId === win.id && t.active);
    const changed = !current || !tab || current.id !== tab.id || current.url !== tab.url;
    if (changed && current && noteDirty) drafts.set(current.url, $('cur-note').value);
    current = tab || null;
    $('current').hidden = !current;
    if (current) {
      $('cur-title').textContent = current.title || current.url;
      if (changed) {
        noteDirty = drafts.has(current.url);
        if (noteDirty) $('cur-note').value = drafts.get(current.url);
        $('cur-status').textContent = '';
      }
      if (!noteDirty) $('cur-note').value = state.notes[current.id] || '';
      const nudge = await send({ type: 'nudge', tabId: current.id });
      $('nudge').hidden = !nudge.other;
      if (nudge.other) $('nudge-text').textContent = 'Already open: ' + nudge.other.title;
    }
    renderGroups(state);
  }

  let lastState = null;
  function renderGroups(state) {
    lastState = state;
    const names = new Map(state.groups.map((g) => [g.id, g.title || '(unnamed group)']));
    const buckets = new Map();
    for (const t of tabs) {
      const name = names.get(t.groupId) || 'Ungrouped';
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name).push(t);
    }
    $('groups').innerHTML = Array.from(buckets).sort((a, b) => a[0].localeCompare(b[0])).map(([name, list]) =>
      '<details class="panel group" data-name="' + esc(name) + '" data-color="' + esc((state.groups.find((g) => (g.title || '(unnamed group)') === name) || {}).color || '') + '"' + (opened.has(name) ? ' open' : '') + '><summary>' + esc(name) + ' (' + list.length + ')</summary>' +
      '<div class="inline-form">' + (name === 'Ungrouped' ? '' : '<select class="select select-small" data-sort aria-label="Sort this group"><option value="">Sort…</option>' +
        Object.entries(TH.GROUP_ORDERS).map(([k, v]) => '<option value="' + k + '">' + esc(v) + '</option>').join('') + '</select>') + '<details class="export-menu"><summary class="btn btn-small">Export</summary><div class="inline-form"><button type="button" class="btn btn-small" data-export="copy">Copy links</button><button type="button" class="btn btn-small" data-export="md">Markdown</button><button type="button" class="btn btn-small" data-export="json">JSON</button></div></details></div>' +
      list.map((t) => '<button type="button" class="hit" data-tab="' + t.id + '" data-window="' + t.windowId + '"><span class="hit-title">' + esc(t.title || t.url) + '</span><span class="hit-url">' + esc(TH.getDomain(t.url)) + '</span></button>').join('') +
      '</details>').join('');
    $('groups').querySelectorAll('details.group').forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) opened.add(d.dataset.name);
      else opened.delete(d.dataset.name);
    }));
  }

  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
  chrome.tabs.onActivated.addListener(soon);
  chrome.tabs.onRemoved.addListener(soon);
  chrome.tabs.onUpdated.addListener((_id, change) => { if (change.title || change.url || change.status === 'complete' || change.groupId) soon(); });

  let searchTimer = null;
  $('q').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const query = $('q').value.trim();
      const resp = query ? await send({ type: 'search', query, limit: 30 }) : { results: [] };
      if (query !== $('q').value.trim()) return;
      hits = resp.results || [];
      $('hits').innerHTML = hits.map(resultHtml).join('') || (query ? '<p class="muted">Nothing found.</p>' : '');
    }, 150);
  });
  $('hits').addEventListener('click', (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      navigator.clipboard.writeText(copy.getAttribute('data-copy')).catch(() => {});
      window.UI.toast('Link copied.');
      return;
    }
    const hit = e.target.closest('[data-result]');
    if (hit) send({ type: 'openResult', result: hits[Number(hit.dataset.result)] });
  });
  // Arrow keys walk the hits; Enter opens the one under the cursor.
  listKeyboard($('q'), $('hits'), '.hit', (row) => row.click());
  // Middle-click or Ctrl/Cmd+Enter opens a hit in a background tab.
  backgroundOpen($('hits'), () => hits);
  $('groups').addEventListener('change', async (e) => {
    if (!e.target.matches('[data-sort]') || !e.target.value) return;
    const name = e.target.closest('details.group').dataset.name;
    // Groups with the same name in other windows are sorted too.
    const groupIds = lastState.groups.filter((g) => (g.title || '(unnamed group)') === name).map((g) => g.id);
    await send({ type: 'sortGroups', groupIds, how: e.target.value });
    await refresh();
  });
  chrome.tabs.onMoved.addListener(soon);

  $('groups').addEventListener('click', (e) => {
    const format = e.target.dataset.export;
    if (format) {
      const name = e.target.closest('details.group').dataset.name;
      const names = new Map(lastState.groups.map((g) => [g.id, g.title || '(unnamed group)']));
      const members = lastState.tabs.filter((t) => (names.get(t.groupId) || 'Ungrouped') === name)
        .map((t) => ({ ...t, note: lastState.notes[t.id] || '' }));
      if (format === 'copy') {
        window.UI.copyTabs(members, lastState.groups, 'links', name).then(() => { e.target.textContent = 'Copied'; });
      } else {
        window.UI.exportTabs(members, lastState.groups, format, name);
      }
      return;
    }
    const row = e.target.closest('[data-tab]');
    if (row) send({ type: 'focusTab', tabId: Number(row.dataset.tab), windowId: Number(row.dataset.window) });
  });

  $('cur-note').addEventListener('input', () => { noteDirty = true; });
  $('cur-save').addEventListener('click', async () => {
    if (!current) return;
    const r = await send({ type: 'setNote', url: current.url, note: $('cur-note').value });
    noteDirty = !!r.error;
    if (!r.error) drafts.delete(current.url);
    $('cur-status').textContent = r.error || 'Saved.';
  });
  $('cur-archive').addEventListener('click', async () => {
    if (!current) return;
    const r = await send({ type: 'archiveTabs', tabIds: [current.id] });
    if (!r.archived) $('cur-status').textContent = 'This page cannot be archived.';
  });
  $('cur-snooze').addEventListener('change', async (e) => {
    const wakeAt = TH.snoozeTime(e.target.value, Date.now());
    e.target.value = '';
    if (!current || !wakeAt) return;
    const r = await send({ type: 'snoozeTabs', tabIds: [current.id], wakeAt });
    if (!r.snoozed) $('cur-status').textContent = r.error || 'This page cannot be snoozed.';
  });
  $('nudge-jump').addEventListener('click', () => { if (current) send({ type: 'jumpToDuplicate', tabId: current.id }); });

  refresh();
})();
