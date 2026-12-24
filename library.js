'use strict';

(function () {
  const TH = window.TH;
  const DB = window.THDB;
  const { send, esc, when, download, resultHtml, listKeyboard, backgroundOpen } = window.UI;
  const $ = (id) => document.getElementById(id);
  const lines = (text) => text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  const WEB = { origins: ['http://*/*', 'https://*/*'] };
  let view = 'search';
  let config = TH.defaultConfig();

  let toastTimer = null;
  let undoRef = null;
  // The optional second argument is an archive batch id, or { kind: 'action', id } for a history undo.
  function toast(text, undo) {
    undoRef = typeof undo === 'string' ? { kind: 'batch', id: undo } : (undo || null);
    $('toast-text').textContent = text;
    $('toast-undo').hidden = !undoRef;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 15000);
  }
  $('toast-undo').addEventListener('click', async () => {
    $('toast').hidden = true;
    if (!undoRef) return;
    await send(undoRef.kind === 'action'
      ? { type: 'undoAction', id: undoRef.id }
      : { type: 'undoBatch', batchId: undoRef.id });
    show(view);
  });

  const link = (url, title) => (TH.isArchivable(url)
    ? '<a href="' + esc(url) + '" target="_blank" rel="noreferrer">' + esc(title || url) + '</a>'
    : esc(title || url));

  // ---------- search ----------
  let hits = [];
  let searchTimer = null;
  async function runSearch() {
    const query = $('q').value.trim();
    const resp = query ? await send({ type: 'search', query, limit: 60 }) : { results: [] };
    if (query !== $('q').value.trim()) return;
    hits = resp.results || [];
    if (!hits.length && query && !resp.error) {
      // Point at the places that are not searched yet, with a way to turn them on.
      const parts = ['<div class="empty-state">' +
        '<p class="empty-title">Nothing found for “' + esc(query) + '”.</p>' +
        '<p class="muted">It may be sitting somewhere that is not searched yet.</p>', '</div>'];
      const missing = [];
      if (!await chrome.permissions.contains({ permissions: ['history'] })) missing.push(['history', 'Search browsing history']);
      if (!await chrome.permissions.contains({ permissions: ['bookmarks'] })) missing.push(['bookmarks', 'Search bookmarks']);
      parts.splice(2, 0, ...missing.map(([name, label]) => '<button class="btn btn-small" data-suggest="' + name + '">' + label + '</button>'));
      $('hits').innerHTML = parts.join('');
      return;
    }
    $('hits').innerHTML = hits.map(resultHtml).join('') || (query ? '<p class="muted">' + esc(resp.error || 'Nothing found.') + '</p>' : '');
  }
  $('hits').addEventListener('click', async (e) => {
    const suggest = e.target.dataset && e.target.dataset.suggest;
    if (!suggest) return;
    await chrome.permissions.request({ permissions: [suggest] });
    await syncGrants();
    runSearch();
  });
  $('q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 150); });
  $('hits').addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      await navigator.clipboard.writeText(copy.getAttribute('data-copy')).catch(() => {});
      toast('Link copied.');
      return;
    }
    const hit = e.target.closest('[data-result]');
    if (!hit) return;
    await send({ type: 'openResult', result: hits[Number(hit.dataset.result)] });
    runSearch();
  });
  // Arrow keys walk the hits; Enter opens the one under the cursor.
  listKeyboard($('q'), $('hits'), '.hit', (row) => row.click());
  // Middle-click or Ctrl/Cmd+Enter opens a hit in a background tab.
  backgroundOpen($('hits'), () => hits);

  async function syncGrants() {
    for (const [id, name] of [['grant-history', 'history'], ['grant-bookmarks', 'bookmarks'], ['bm-grant', 'bookmarks']]) {
      $(id).hidden = await chrome.permissions.contains({ permissions: [name] });
    }
  }
  for (const [id, name] of [['grant-history', 'history'], ['grant-bookmarks', 'bookmarks'], ['bm-grant', 'bookmarks']]) {
    $(id).addEventListener('click', async () => {
      await chrome.permissions.request({ permissions: [name] });
      await syncGrants();
      if (view === 'bookmarks') await window.BookmarkUI.load();
      else runSearch();
    });
  }

  // ---------- archive ----------
  let archive = [];
  let shown = [];
  let copies = new Set();
  const picked = new Set();
  async function loadArchive() {
    archive = (await DB.all('archive')).sort((a, b) => b.archivedAt - a.archivedAt);
    copies = new Set((await DB.all('pages')).map((p) => p.key));
    for (const id of Array.from(picked)) if (!archive.some((e) => e.id === id)) picked.delete(id);
    const week = archive.filter((e) => e.reason === 'auto' && Date.now() - e.archivedAt < 7 * TH.DAY);
    $('week-summary').textContent = week.length ? 'Moved here automatically this week: ' + week.length : 'Nothing was archived automatically this week.';
    const batches = new Map();
    for (const e of week) batches.set(e.batchId, (batches.get(e.batchId) || []).concat(e));
    $('week-batches').innerHTML = Array.from(batches, ([id, list]) =>
      '<button class="btn btn-small" data-undo="' + esc(id) + '">Undo ' + list.length + ' from ' + esc(when(list[0].archivedAt)) + '</button>').join('');
    renderArchive();
  }
  function renderArchive() {
    const q = $('archive-filter').value.trim().toLowerCase();
    shown = archive.filter((e) => !q || [e.title, e.url, e.note, e.groupTitle].some((v) => String(v || '').toLowerCase().includes(q)));
    $('archive-count').textContent = shown.length + ' of ' + archive.length + ', ' + picked.size + ' selected' + (shown.length > 300 ? ' (first 300 listed)' : '');
    $('archive-list').innerHTML = shown.slice(0, 300).map((e) =>
      '<li><input type="checkbox" data-pick="' + esc(e.id) + '"' + (picked.has(e.id) ? ' checked' : '') + ' aria-label="Select">' +
      '<div class="item-text">' + link(e.url, e.title) + '<small>' + esc(e.url) + '</small>' +
      '<small>' + esc(e.reason) + ' · ' + esc(when(e.archivedAt)) + (e.groupTitle ? ' · ' + esc(e.groupTitle) : '') + '</small>' +
      (e.note ? '<span class="note-text">' + esc(e.note) + '</span>' : '') + '</div>' +
      (copies.has(e.key) ? '<button class="btn btn-small" data-read="' + esc(e.url) + '">Saved text</button>' : '') +
      '<button class="btn btn-small" data-restore="' + esc(e.id) + '">Restore</button></li>').join('') || '<li class="muted">Nothing here yet.</li>';
  }
  const chosen = () => archive.filter((e) => picked.has(e.id));
  $('archive-filter').addEventListener('input', renderArchive);
  $('archive-all').addEventListener('change', (e) => {
    // Only the rows that are actually on screen, not a filtered thousand behind them.
    shown.slice(0, 300).forEach((x) => (e.target.checked ? picked.add(x.id) : picked.delete(x.id)));
    renderArchive();
  });
  $('archive-list').addEventListener('change', (e) => {
    const id = e.target.dataset.pick;
    if (!id) return;
    if (e.target.checked) picked.add(id);
    else picked.delete(id);
    renderArchive();
  });
  async function restore(ids) {
    const r = await send({ type: 'restoreArchive', ids });
    toast(r.error || 'Restored ' + r.restored + (r.failed ? ', ' + r.failed + ' could not be reopened' : '') + '.');
    await loadArchive();
  }
  $('archive-list').addEventListener('click', async (e) => {
    if (!e.target.dataset.read) return;
    const { text } = await send({ type: 'pageText', url: e.target.dataset.read });
    const box = document.createElement('pre');
    box.className = 'saved-text';
    box.textContent = text || 'No text saved.';
    const old = e.target.parentElement.nextElementSibling;
    if (old && old.matches('.saved-text')) old.remove();
    else e.target.parentElement.after(box);
  });
  $('archive-list').addEventListener('click', (e) => { if (e.target.dataset.restore) restore([e.target.dataset.restore]); });
  $('archive-restore').addEventListener('click', () => {
    if (picked.size === 0 || (picked.size > 15 && !confirm('Reopen ' + picked.size + ' tabs?'))) return;
    restore(Array.from(picked));
  });
  $('archive-delete').addEventListener('click', async () => {
    if (picked.size === 0 || !confirm('Permanently delete ' + picked.size + ' archived entries?')) return;
    await send({ type: 'deleteArchive', ids: Array.from(picked) });
    await loadArchive();
  });
  $('archive-md').addEventListener('click', () => download('archive.md', TH.exportMarkdown(picked.size ? chosen() : shown, 'Archive'), 'text/markdown'));
  $('archive-json').addEventListener('click', () => download('archive.json', JSON.stringify(picked.size ? chosen() : shown, null, 2), 'application/json'));
  $('week-batches').addEventListener('click', async (e) => {
    if (!e.target.dataset.undo) return;
    await send({ type: 'undoBatch', batchId: e.target.dataset.undo });
    await loadArchive();
  });

  // ---------- triage ----------
  let queue = [];
  const done = [];
  let busy = false;
  let dealSize = 10;
  $('triage-week').addEventListener('click', () => { dealSize = 20; loadTriage(); });
  async function loadTriage() {
    queue = (await send({ type: 'triage', limit: dealSize })).tabs || [];
    renderTriage();
  }
  function renderTriage() {
    const t = queue[0];
    $('triage-undo').disabled = done.length === 0;
    $('triage-card').innerHTML = t
      ? '<h2 class="table-title">' + esc(t.title) + '</h2><p class="muted">' + esc(t.url) + '</p>' +
        '<div class="triage-meta">' + (t.group ? '<span data-color="' + esc(t.group.color) + '"><span class="swatch"></span> ' + esc(t.group.title) + '</span>' : '<span class="muted">Not in a group</span>') +
        '<span>Last used ' + esc(when(t.lastUsed)) + '.</span><span class="muted">' + queue.length + ' left in this round.</span></div>' +
        '<label class="muted" for="triage-note">Why keep this?</label><textarea id="triage-note" class="text-input" rows="2" maxlength="2000">' + esc(t.note) + '</textarea>'
      : '<p>Nothing to triage. <button class="btn btn-small" id="triage-more">Load more</button></p>';
  }
  async function saveNote() {
    const t = queue[0];
    const box = $('triage-note');
    if (!t || !box || box.value === t.note) return;
    const r = await send({ type: 'setNote', url: t.url, note: box.value });
    if (r.error) toast(r.error);
    else t.note = box.value;
  }
  async function decide(action) {
    const t = queue[0];
    if (!t || busy) return;
    busy = true;
    try {
      await saveNote();
      if (action === 'jump') return void await send({ type: 'focusTab', tabId: t.id, windowId: t.windowId });
      const step = { action, tab: t };
      if (action === 'keep') await send({ type: 'keepTab', tabId: t.id });
      if (action === 'close') await send({ type: 'closeTabs', tabIds: [t.id] });
      if (action === 'archive') {
        const r = await send({ type: 'archiveTabs', tabIds: [t.id], reason: 'triage' });
        if (!r.archived) return void toast('That tab could not be archived.');
        step.batchId = r.batchId;
      }
      if (action === 'snooze') {
        const r = await send({ type: 'snoozeTabs', tabIds: [t.id], wakeAt: TH.snoozeTime('week', Date.now()) });
        if (!r.snoozed) return void toast('That tab could not be snoozed.');
      }
      done.push(step);
      queue.shift();
      renderTriage();
    } finally {
      busy = false;
    }
  }
  async function undoTriage() {
    if (busy || done.length === 0) return;
    busy = true;
    try {
      const step = done.pop();
      const t = step.tab;
      if (step.action === 'keep') await send({ type: 'keepTab', tabId: t.id, undo: true });
      if (step.action === 'snooze') await send({ type: 'wakeSnoozed', ids: (await DB.all('snoozed')).filter((s) => s.url === t.url).map((s) => s.id) });
      if (step.action === 'archive') await send({ type: 'undoBatch', batchId: step.batchId });
      if (step.action === 'close') {
        const made = await chrome.tabs.create({ url: t.url, pinned: t.pinned, active: false });
        t.id = made.id;
        t.windowId = made.windowId;
      }
      // A restored tab has a new ID, so read the queue again and put this one back in front.
      const fresh = (await send({ type: 'triage', limit: dealSize })).tabs || [];
      const again = fresh.find((x) => x.url === t.url) || t;
      queue = [again].concat(queue.filter((x) => x.id !== again.id));
      renderTriage();
    } finally {
      busy = false;
    }
  }
  document.querySelectorAll('[data-triage]').forEach((b) => b.addEventListener('click', () => decide(b.dataset.triage)));
  $('triage-undo').addEventListener('click', undoTriage);
  $('triage-card').addEventListener('click', (e) => { if (e.target.id === 'triage-more') loadTriage(); });
  $('triage-card').addEventListener('change', (e) => { if (e.target.id === 'triage-note') saveNote(); });
  document.addEventListener('keydown', (e) => {
    if (view !== 'triage' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select')) return;
    const key = e.key.toLowerCase();
    if (key === 'u') return void undoTriage();
    const action = { k: 'keep', a: 'archive', c: 'close', j: 'jump', s: 'snooze' }[key];
    if (action) decide(action);
  });

  // ---------- snoozed and snapshots ----------
  async function loadSnoozed() {
    const rows = (await DB.all('snoozed')).sort((a, b) => a.wakeAt - b.wakeAt);
    const due = rows.filter((r) => r.wakeAt <= Date.now()).length;
    $('snoozed-status').textContent = due ? due + ' due now.' : '';
    $('snoozed-wake-due').disabled = due === 0;
    $('snoozed-list').innerHTML = rows.map((r) =>
      '<li><div class="item-text">' + link(r.url, r.title) + '<small>Returns ' + esc(when(r.wakeAt)) + (r.wakeAt <= Date.now() ? ' · due' : '') + '</small>' +
      (r.note ? '<span class="note-text">' + esc(r.note) + '</span>' : '') + '</div>' +
      '<select class="select select-small" data-later="' + esc(r.id) + '" aria-label="Snooze longer">' +
      '<option value="">Later…</option><option value="tomorrow">Tomorrow 9:00</option><option value="monday">Monday 9:00</option><option value="week">In a week</option></select>' +
      '<button class="btn btn-small" data-wake="' + esc(r.id) + '">Wake now</button></li>').join('') || '<li class="muted">Nothing is snoozed.</li>';
  }
  $('snoozed-wake-due').addEventListener('click', async () => {
    const rows = await DB.all('snoozed');
    const due = rows.filter((r) => r.wakeAt <= Date.now());
    if (!due.length) return;
    const r = await send({ type: 'wakeSnoozed', ids: due.map((x) => x.id) });
    toast(r.error || 'Woke ' + r.woken + ' tab' + (r.woken === 1 ? '' : 's') + '.');
    await loadSnoozed();
  });
  $('snoozed-list').addEventListener('change', async (e) => {
    const id = e.target.dataset && e.target.dataset.later;
    if (!id || !e.target.value) return;
    const wakeAt = TH.snoozeTime(e.target.value, Date.now());
    e.target.value = '';
    if (!wakeAt) return;
    const r = await send({ type: 'extendSnoozed', ids: [id], wakeAt });
    toast(r.error || 'Returns ' + when(wakeAt) + ' now.');
    await loadSnoozed();
  });
  $('snoozed-list').addEventListener('click', async (e) => {
    if (!e.target.dataset.wake) return;
    await send({ type: 'wakeSnoozed', ids: [e.target.dataset.wake] });
    await loadSnoozed();
  });
  async function loadSnapshots() {
    const rows = (await DB.all('snapshots')).sort((a, b) => b.at - a.at);
    $('snapshot-list').innerHTML = rows.map((s) =>
      '<li><div class="item-text">' + esc(when(s.at)) + '<small>' + esc(s.reason) + ' · ' + s.count + ' tabs in ' + s.windows.length + ' windows</small></div>' +
      '<button class="btn btn-small" data-open="' + esc(s.id) + '" data-count="' + s.count + '">Reopen</button>' +
      '<button class="btn btn-small btn-danger" data-drop="' + esc(s.id) + '">Delete</button></li>').join('') || '<li class="muted">No snapshots yet.</li>';
  }
  $('snapshot-now').addEventListener('click', async () => { await send({ type: 'takeSnapshot' }); await loadSnapshots(); });
  $('snapshot-list').addEventListener('click', async (e) => {
    const { open, drop, count } = e.target.dataset;
    if (open && confirm('Open ' + count + ' tabs in new windows? Your current tabs stay as they are.')) {
      const r = await send({ type: 'restoreSnapshot', id: open });
      toast(r.error || 'Opened ' + r.opened + ' tabs.');
    }
    if (drop && confirm('Delete this snapshot?')) {
      await send({ type: 'deleteSnapshots', ids: [drop] });
      await loadSnapshots();
    }
  });

  // ---------- bookmarks ----------
  let marks = [];
  let checking = null;
  const markPicked = new Set();
  function renderMarks() {
    $('bm-list').innerHTML = marks.slice(0, 500).map((b) =>
      '<li><input type="checkbox" data-bm="' + esc(b.id) + '"' + (markPicked.has(b.id) ? ' checked' : '') + ' aria-label="Select">' +
      '<div class="item-text">' + link(b.url, b.title) + '<small>' + esc(b.url) + '</small><small>' + esc(b.folder) + ' · added ' + esc(when(b.dateAdded)) +
      (b.verdict ? ' · ' + esc(b.verdict) + (b.status ? ' (' + b.status + ')' : '') : '') + '</small></div></li>').join('');
  }
  async function findMarks(kind) {
    if (checking) return;
    const r = await send({ type: 'bookmarkReport', years: Number($('bm-years').value) });
    markPicked.clear();
    $('bm-all').checked = false;
    marks = r.error ? [] : r[kind];
    $('bm-status').textContent = r.error || marks.length + (kind === 'old' ? ' old' : ' extra copies') + ' of ' + r.all.length + ' bookmarks' + (marks.length > 500 ? ' (first 500 listed)' : '') + '.';
    renderMarks();
  }
  $('bm-duplicates').addEventListener('click', () => findMarks('duplicates'));
  $('bm-old').addEventListener('click', () => findMarks('old'));
  $('bm-all').addEventListener('change', (e) => {
    marks.slice(0, 500).forEach((b) => (e.target.checked ? markPicked.add(b.id) : markPicked.delete(b.id)));
    renderMarks();
  });
  $('bm-list').addEventListener('change', (e) => {
    const id = e.target.dataset.bm;
    if (!id) return;
    if (e.target.checked) markPicked.add(id);
    else markPicked.delete(id);
  });
  $('bm-archive').addEventListener('click', async () => {
    if (checking || markPicked.size === 0) return;
    if (!confirm('Remove ' + markPicked.size + ' bookmarks from Chrome and keep them in the archive?')) return;
    const r = await send({ type: 'archiveBookmarks', ids: Array.from(markPicked) });
    if (r.error) return toast(r.error);
    marks = marks.filter((b) => !markPicked.has(b.id));
    markPicked.clear();
    renderMarks();
    toast('Moved ' + r.archived + ' bookmarks to the archive.', r.batchId);
  });
  $('bm-check').addEventListener('click', async () => {
    if (checking || marks.length === 0) return;
    if (!(await chrome.permissions.request(WEB))) return;
    checking = new AbortController();
    $('bm-stop').hidden = false;
    const targets = marks.slice(0, 500);
    const flagged = [];
    let done = 0;
    try {
      await window.checkLinks(targets, checking.signal, (item, result) => {
        done += 1;
        // Keep the whole list and annotate it; dropping the unchecked rows loses bookmarks
        // the owner never saw a verdict for.
        item.verdict = result.verdict;
        item.status = result.status;
        if (result.verdict === 'dead' || result.verdict === 'unreachable') flagged.push(item);
        $('bm-status').textContent = 'Checked ' + done + ' of ' + targets.length + ', ' + flagged.length + ' look broken.';
      });
      const stopped = checking.signal.aborted;
      markPicked.clear();
      $('bm-all').checked = false;
      $('bm-status').textContent = (stopped ? 'Stopped. ' : 'Done. ') + flagged.length + ' of ' + done + ' checked look broken.';
    } catch (e) {
      $('bm-status').textContent = 'The check failed: ' + ((e && e.message) || e);
    } finally {
      checking = null;
      $('bm-stop').hidden = true;
      renderMarks();
    }
  });
  $('bm-stop').addEventListener('click', () => { if (checking) checking.abort(); });

  // ---------- settings ----------
  async function loadSettings() {
    config = (await send({ type: 'getState' })).config;
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const v = config[el.dataset.setting];
      if (el.type === 'checkbox') el.checked = v;
      else el.value = Array.isArray(v) ? v.join('\n') : v;
    });
    document.querySelectorAll('[data-favcolor]').forEach((el) => {
      el.value = config.colorFavorites[Number(el.dataset.favcolor)] || '#000000';
    });
    $('text-enabled').checked = config.textIndexEnabled;
    document.querySelectorAll('[data-grant]').forEach((el) => { el.checked = !!config[el.dataset.grant]; });
    await videoSettings();
  }
  document.querySelectorAll('[data-favcolor]').forEach((el) => el.addEventListener('change', () => {
    const favs = [0, 1, 2, 3].map((i) => {
      const inp = document.querySelector('[data-favcolor="' + i + '"]');
      return inp ? inp.value : '#000000';
    });
    pendingSave = save({ colorFavorites: favs });
  }));
  async function save(patch) {
    const r = await send({ type: 'setConfig', patch });
    if (r.error) toast(r.error);
    await loadSettings();
  }
  let pendingSave = Promise.resolve();
  document.querySelectorAll('[data-setting]').forEach((el) => el.addEventListener('change', () => {
    const value = el.type === 'checkbox' ? el.checked : el.tagName === 'TEXTAREA' ? lines(el.value) : el.value;
    pendingSave = save({ [el.dataset.setting]: value });
  }));
  $('aa-preview').addEventListener('click', async () => {
    const tabs = (await send({ type: 'autoArchivePreview' })).tabs || [];
    $('aa-list').innerHTML = '<li class="muted">' + tabs.length + ' tabs would be archived now.</li>' +
      tabs.slice(0, 100).map((t) => '<li><div class="item-text">' + esc(t.title) + '<small>' + esc(t.url) + '</small></div></li>').join('');
  });
  $('aa-run').addEventListener('click', async () => {
    await pendingSave; // The switch may have been ticked a moment ago.
    if (!config.autoArchiveEnabled) return toast('Turn auto-archive on first.');
    const r = await send({ type: 'runAutoArchive' });
    toast(r.error || 'Archived ' + r.archived + ' tabs.', r.archived ? r.batchId : null);
  });
  $('text-enabled').addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (on && !(await chrome.permissions.request({ permissions: ['scripting'], ...WEB }))) {
      e.target.checked = false;
      return;
    }
    pendingSave = save({ textIndexEnabled: on });
    await pendingSave;
    $('text-status').textContent = on ? 'On. Pages are saved as they load.' : 'Off. Saved text was deleted, apart from copies kept with archived pages.';
  });
  $('text-index').addEventListener('click', async () => {
    await pendingSave;
    if (!config.textIndexEnabled) return void ($('text-status').textContent = 'Turn page text on first.');
    $('text-status').textContent = 'Indexing…';
    const r = await send({ type: 'indexAllTabs' });
    $('text-status').textContent = r.error || 'Saved text from ' + r.indexed + ' tabs.';
  });
  $('text-clear').addEventListener('click', async () => {
    await send({ type: 'clearPageText' });
    $('text-status').textContent = 'Saved text deleted.';
  });
  $('backup-export').addEventListener('click', async () => {
    download('tab-haven-backup.json', JSON.stringify(await send({ type: 'exportData' }), null, 2), 'application/json');
  });
  $('backup-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !confirm('Import ' + file.name + '? Settings are replaced; archive, notes and snoozed tabs are merged.')) return;
    const r = await send({ type: 'importData', text: await file.text() });
    $('backup-status').textContent = r.error || 'Imported ' + r.archive + ' archived, ' + r.notes + ' notes, ' + r.snoozed + ' snoozed.';
    await loadSettings();
  });

  // Settings that need a permission ask for it in the click that turns them on.
  const GRANTS = { autoBackupEnabled: { permissions: ['downloads'] }, offlineCopyEnabled: { permissions: ['scripting'], ...WEB } };
  document.querySelectorAll('[data-grant]').forEach((el) => el.addEventListener('change', async () => {
    if (el.checked && !(await chrome.permissions.request(GRANTS[el.dataset.grant]))) return void (el.checked = false);
    await save({ [el.dataset.grant]: el.checked });
  }));
  $('backup-now').addEventListener('click', async () => {
    if (!(await chrome.permissions.request(GRANTS.autoBackupEnabled))) return;
    $('keep-status').textContent = (await send({ type: 'backupNow' })).error || 'Saved to Downloads/tab-haven.';
  });

  // ---------- explain this video ----------
  // The key lives in storage.local, never in config, so sync and backups cannot carry it.
  const VIDEO_ERRORS = {
    'no-key': 'No key saved.',
    'no-model': 'Choose a model first.',
    'no-permission': 'Website access to Google, Hugging Face and GitHub is needed.',
    key: 'Google rejected the key. Check it in Google AI Studio.',
    quota: 'The key is over its quota. Try again later.',
    network: 'Google could not be reached.',
  };
  let revealing = false;
  function hideKey() {
    $('video-key').type = 'password';
    $('video-key').value = '';
    $('video-reveal').textContent = 'Show saved key';
    $('video-reveal').setAttribute('aria-pressed', 'false');
    revealing = false;
  }
  async function videoSettings() {
    const stored = await chrome.storage.local.get(['thGeminiKey', 'thGeminiModel', 'thGithubToken']);
    const allowed = await chrome.permissions.contains({ origins: TH.VIDEO_ORIGINS }).catch(() => false);
    hideKey();
    $('video-key').placeholder = stored.thGeminiKey ? 'Key saved. Paste a new one to replace it.' : 'Gemini API key';
    $('video-status').textContent = !stored.thGeminiKey ? 'No key saved.' :
      allowed ? 'Key saved on this machine.' : 'Key saved; website access not granted yet.';
    const select = $('video-model');
    if (stored.thGeminiModel && !Array.from(select.options).some((o) => o.value === stored.thGeminiModel)) {
      select.add(new Option(stored.thGeminiModel, stored.thGeminiModel));
    }
    select.value = stored.thGeminiModel || '';
    $('video-gh').placeholder = stored.thGithubToken ? 'GitHub token saved' : 'GitHub token (optional)';
  }
  $('video-save').addEventListener('click', async () => {
    const typed = $('video-key').value.trim();
    // The permission ask must be the first await: Chrome only prompts inside the click.
    // The key is saved whatever the answer, so a refused prompt cannot lose it.
    let allowed = false;
    let askError = '';
    try {
      allowed = await chrome.permissions.request({ origins: TH.VIDEO_ORIGINS });
    } catch (e) {
      askError = String((e && e.message) || e);
    }
    if (typed) await chrome.storage.local.set({ thGeminiKey: typed });
    hideKey();
    const stored = (await chrome.storage.local.get('thGeminiKey')).thGeminiKey || '';
    if (!stored) return void ($('video-status').textContent = 'Paste a key first.');
    $('video-key').placeholder = 'Key saved. Paste a new one to replace it.';
    if (askError) return void ($('video-status').textContent = 'Key saved, but Chrome refused the access request: ' + askError + ' Reload the extension at chrome://extensions and try again.');
    if (!allowed) return void ($('video-status').textContent = 'Key saved on this machine. Access to Google, Hugging Face and GitHub is still needed: click Save again and choose Allow.');
    $('video-status').textContent = 'Key saved. Asking Google which models it can use…';
    const r = await send({ type: 'videoModels' });
    if (r.error) return void ($('video-status').textContent = (VIDEO_ERRORS[r.error] || 'The key did not work.') + (r.message ? ' ' + r.message : ''));
    const select = $('video-model');
    const chosen = select.value;
    select.innerHTML = '<option value="">Choose a model</option>' + (r.models || []).map((m) => '<option value="' + esc(m.id) + '">' + esc(m.id) + '</option>').join('');
    if (chosen) select.value = chosen;
    $('video-status').textContent = (r.models || []).length ? 'Pick a model for video answers.' : 'This key can use no model that reads video.';
  });
  $('video-model').addEventListener('change', async (e) => {
    await chrome.storage.local.set({ thGeminiModel: e.target.value });
    $('video-status').textContent = e.target.value ? 'Model saved.' : 'No model chosen.';
  });
  $('video-gh-save').addEventListener('click', async () => {
    const token = $('video-gh').value.trim();
    await chrome.storage.local.set({ thGithubToken: token });
    $('video-gh').value = '';
    $('video-gh').placeholder = token ? 'GitHub token saved' : 'GitHub token (optional)';
    $('video-status').textContent = token ? 'GitHub token saved.' : 'GitHub token removed.';
  });
  $('video-reveal').addEventListener('click', async () => {
    if (revealing) {
      hideKey();
      $('video-status').textContent = 'Key hidden.';
      return;
    }
    const stored = (await chrome.storage.local.get('thGeminiKey')).thGeminiKey || '';
    if (!stored) return void ($('video-status').textContent = 'No key saved.');
    $('video-key').type = 'text';
    $('video-key').value = stored;
    $('video-key').focus();
    $('video-reveal').textContent = 'Hide key';
    $('video-reveal').setAttribute('aria-pressed', 'true');
    revealing = true;
    $('video-status').textContent = 'The key saved on this machine is shown in the box.';
  });
  $('video-forget').addEventListener('click', async () => {
    hideKey();
    await chrome.storage.local.remove(['thGeminiKey', 'thGeminiModel']);
    $('video-model').innerHTML = '<option value="">No model chosen</option>';
    $('video-key').placeholder = 'Gemini API key';
    $('video-status').textContent = 'Key and model forgotten.';
  });

  // ---------- navigation ----------
  const LOADERS = { search: runSearch, archive: loadArchive, triage: loadTriage, snoozed: loadSnoozed, snapshots: loadSnapshots, bookmarks: () => window.BookmarkUI.load(), settings: loadSettings, ...window.LibraryViews };
  window.LibraryUI = {
    toast,
    go: show,
    reload: () => show(view),
    showHits: (results) => {
      hits = results;
      $('hits').innerHTML = hits.map(resultHtml).join('') || '<p class="muted">Nothing found.</p>';
    }
  };
  function show(name) {
    view = Object.hasOwn(LOADERS, name) ? name : 'search';
    document.querySelectorAll('[data-view]').forEach((s) => { s.hidden = s.dataset.view !== view; });
    document.querySelectorAll('[data-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nav === view);
      if (b.dataset.nav === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    history.replaceState(null, '', location.pathname + location.search + '#' + view);
    document.title = view[0].toUpperCase() + view.slice(1) + ' · Tab Haven';
    LOADERS[view]().catch((e) => toast(String(e.message || e)));
  }
  document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => show(b.dataset.nav)));
  $('q').value = new URLSearchParams(location.search).get('q') || '';
  syncGrants();
  show(location.hash.slice(1));
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
})();
