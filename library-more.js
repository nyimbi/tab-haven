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
    const archive = button('archive', 'Archive ticked') + button('later', 'Read later');
    $('tidy').innerHTML =
      r.suggestions.map((s) => '<p>You have put ' + esc(s.domain) + ' in "' + esc(s.group) + '" ' + s.count + ' times. ' +
        button('rule', 'Always do that', ' data-domain="' + esc(s.domain) + '" data-group="' + esc(s.group) + '"') + '</p>').join('') +
      (r.over.length ? section('Over your tab budget', r.over.map((t) => tabRow(t, true)).join(''), archive) : '') +
      section('Near duplicates (newest left unticked)', r.near.map((c) => c.map((t, i) => tabRow(t, i > 0 && !t.pinned)).join('')).join(''), archive) +
      section('Probably finished', r.finished.map((t) => tabRow(t, true, t.kind)).join(''), archive) +
      (trails.length ? trails.map((g, n) => section('Trail from ' + g.title, g.tabs.map((t) => tabRow(t, true)).join(''),
        archive + button('group-trail', 'Group ticked', ' data-trail="' + n + '"'))).join('') : section('Trails', ''));
  };

  $('tidy').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (el.dataset.action === 'rule') {
      await send({ type: 'acceptRule', domain: el.dataset.domain, group: el.dataset.group });
      return window.LibraryUI.reload();
    }
    const tabIds = ticked(el);
    if (!tabIds.length) return window.LibraryUI.toast('Tick some tabs first.');
    if (el.dataset.action === 'later') {
      // Asked first: the permission prompt needs the click.
      if (!(await chrome.permissions.request({ permissions: ['readingList'] }))) return;
      const r = await send({ type: 'readLater', tabIds });
      window.LibraryUI.toast(r.error || 'Added ' + r.added + ' to the reading list.');
      return window.LibraryUI.reload();
    }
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

  // ---------- projects ----------
  let projects = [];
  views.projects = async () => {
    const [{ windows }, rows] = await Promise.all([send({ type: 'windowList' }), window.THDB.all('projects')]);
    projects = rows.sort((a, b) => b.at - a.at);
    $('project-window').innerHTML = windows.map((w) => '<option value="' + w.id + '">' + esc(w.name) + ' (' + w.tabs.length + ' tabs)</option>').join('');
    $('project-list').innerHTML = projects.map((p) => '<li><div class="item-text"><strong>' + esc(p.name) + '</strong><small>' + p.count + ' tabs, saved ' + esc(window.UI.when(p.at)) + '</small></div>' +
      button('open', 'Open', ' data-id="' + esc(p.id) + '"') + button('page', 'Save web page', ' data-id="' + esc(p.id) + '"') + button('delete', 'Delete', ' data-id="' + esc(p.id) + '"') + '</li>').join('') ||
      '<li class="muted">No projects yet.</li>';
  };
  $('project-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const r = await send({ type: 'saveProject', name: f.name.value, windowId: Number(f.window.value), putAway: f.away.checked });
    window.LibraryUI.toast(r.error || 'Saved ' + r.saved + ' tabs.');
    if (!r.error) f.name.value = '';
    window.LibraryUI.reload();
  });
  $('project-list').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const p = projects.find((x) => x.id === el.dataset.id);
    if (el.dataset.action === 'open') await send({ type: 'openProject', id: p.id });
    if (el.dataset.action === 'page') window.UI.download(p.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() + '.html', TH.shareHtml(p.name, p.windows.flatMap((w) => w.tabs)), 'text/html');
    if (el.dataset.action === 'delete' && confirm('Delete the project "' + p.name + '"?')) await send({ type: 'deleteProject', id: p.id });
    window.LibraryUI.reload();
  });

  // ---------- windows ----------
  views.windows = async () => {
    const { windows } = await send({ type: 'windowList' });
    const options = windows.map((w) => '<option value="' + w.id + '">' + esc(w.name) + '</option>').join('');
    const mover = (attr, label) => '<select class="move" ' + attr + ' aria-label="Move ' + esc(label) + ' to"><option value="">Move to…</option>' + options + '<option value="new">A new window</option></select>';
    const item = (attr, text, label) => '<li draggable="true" ' + attr + '><div class="item-text">' + text + '</div>' + mover(attr, label) + '</li>';
    $('window-list').innerHTML = windows.map((w) => '<div class="panel" data-window="' + w.id + '"><input class="text-input" data-name="' + w.id + '" value="' + esc(w.name) + '" maxlength="60" aria-label="Window name">' +
      '<ul class="rows">' + w.groups.map((g) => item('data-group="' + g.id + '"', '<strong data-color="' + esc(g.color) + '"><span class="swatch"></span> ' + esc(g.title) + '</strong> <small>' + w.tabs.filter((t) => t.groupId === g.id).length + ' tabs</small>', g.title)).join('') +
      w.tabs.filter((t) => t.groupId === -1).map((t) => item('data-tab="' + t.id + '"', esc(t.title), t.title)).join('') + '</ul></div>').join('');
  };
  const carried = (el) => (el.dataset.group ? { groupId: Number(el.dataset.group) } : { tabIds: [Number(el.dataset.tab)] });
  async function move(what, windowId) {
    await send({ type: 'moveToWindow', ...what, windowId });
    window.LibraryUI.reload();
  }
  $('window-list').addEventListener('change', async (e) => {
    if (e.target.dataset.name) return void send({ type: 'nameWindow', windowId: Number(e.target.dataset.name), name: e.target.value });
    if (e.target.value) await move(carried(e.target), e.target.value);
  });
  $('window-list').addEventListener('dragstart', (e) => {
    const li = e.target.closest('li[draggable]');
    if (li) e.dataTransfer.setData('application/x-th', JSON.stringify(carried(li)));
  });
  $('window-list').addEventListener('dragover', (e) => { if (e.target.closest('[data-window]') && e.dataTransfer.types.includes('application/x-th')) e.preventDefault(); });
  $('window-list').addEventListener('drop', (e) => {
    const home = e.target.closest('[data-window]');
    const data = e.dataTransfer.getData('application/x-th');
    if (!home || !data) return;
    e.preventDefault();
    move(JSON.parse(data), home.dataset.window);
  });

  // ---------- recent actions ----------
  views.history = async () => {
    const { items } = await send({ type: 'history' });
    $('history-list').innerHTML = items.map((h) => '<li><div class="item-text">' + esc(h.label) + '<small>' + esc(window.UI.when(h.at)) + '</small></div>' +
      button('undo', 'Undo', ' data-id="' + esc(h.id) + '"') + '</li>').join('') || '<li class="muted">Nothing yet.</li>';
  };
  $('history-list').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const r = await send({ type: 'undoAction', id: el.dataset.id });
    window.LibraryUI.toast(r.error || 'Undone.');
    window.LibraryUI.reload();
  });

  // ---------- timeline ----------
  const linkRow = (r) => '<li><div class="item-text">' + (TH.isArchivable(r.url) ? '<a href="' + esc(r.url) + '" target="_blank" rel="noreferrer">' + esc(r.title || r.url) + '</a>' : esc(r.title)) + '<small>' + esc(r.url) + '</small></div></li>';
  views.timeline = async () => {
    const input = $('timeline-day');
    if (!input.value) input.valueAsDate = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    const [snapshots, archive] = await Promise.all([window.THDB.all('snapshots'), window.THDB.all('archive')]);
    // Midday, so the date is the same day in every time zone.
    const t = TH.timeline(input.value + 'T12:00:00', snapshots, archive);
    $('timeline').innerHTML = section('Open (from the last snapshot that day)', t.open.map(linkRow).join(''), '') + section('Archived that day', t.archived.map(linkRow).join(''), '');
  };
  $('timeline-day').addEventListener('change', () => window.LibraryUI.reload());

  // ---------- highlights ----------
  views.highlights = async () => {
    const rows = (await window.THDB.all('highlights')).sort((a, b) => b.at - a.at);
    $('highlight-list').innerHTML = rows.map((h) => '<li><div class="item-text"><span class="note-text">' + esc(h.text) + '</span><a href="' + esc(TH.isArchivable(h.url) ? h.url : '') + '" target="_blank" rel="noreferrer">' + esc(h.title) + '</a><small>' + esc(window.UI.when(h.at)) + '</small></div>' +
      button('delete', 'Delete', ' data-id="' + esc(h.id) + '"') + '</li>').join('') || '<li class="muted">No highlights yet.</li>';
  };
  $('highlight-list').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    await send({ type: 'deleteHighlight', id: el.dataset.id });
    window.LibraryUI.reload();
  });

  // ---------- search by meaning ----------
  // Chrome's on-device model suggests other words for the same thing; nothing is shipped or sent.
  $('meaning').addEventListener('click', async () => {
    const query = $('q').value.trim();
    const say = (text) => { $('meaning-status').textContent = text; };
    if (!query) return say('Type what you are looking for first.');
    const options = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
    if (!('LanguageModel' in window) || (await window.LanguageModel.availability(options)) === 'unavailable') return say('This needs Chrome\'s built-in model, which is not available here.');
    say('Thinking…');
    let session;
    try {
      session = await window.LanguageModel.create(options);
      const reply = await session.prompt('List up to 8 single words or short phrases likely to appear in the title of a web page about: ' + JSON.stringify(query) + '. Reply with a comma-separated list only.');
      const terms = TH.relatedTerms(reply);
      const lists = await Promise.all([query, ...terms].map((q) => send({ type: 'search', query: q, limit: 40 }).then((r) => r.results || [])));
      window.LibraryUI.showHits(TH.mergeResults(lists, 60));
      say('Also looked for: ' + terms.join(', '));
    } catch (e) {
      say('The model could not answer: ' + e.message);
    } finally {
      if (session) session.destroy();
    }
  });

  // ---------- insights ----------
  async function showInsights(measure) {
    const r = await send({ type: 'insights', measure });
    const sites = r.sites.slice(0, 30).map((s) => '<tr><th scope="row">' + esc(s.site) + '</th><td>' + s.awake + '</td><td>' + s.asleep + '</td><td>' + (s.bytes ? esc(TH.formatBytes(s.bytes)) : '') + '</td></tr>').join('');
    $('insights').innerHTML = '<h2 class="table-title">The last seven days</h2><p>' + r.opened + ' tabs opened, ' + r.archived + ' archived, ' + r.open + ' open now.</p>' +
      section('Open for a week and never looked at', r.untouched.map((t) => tabRow(t, false)).join(''), button('archive', 'Archive ticked')) +
      '<h2 class="table-title">Memory by site</h2><table class="sites"><thead><tr><th scope="col">Site</th><th scope="col">Awake</th><th scope="col">Asleep</th><th scope="col">Script memory</th></tr></thead><tbody>' + sites + '</tbody></table>' +
      (r.canMeasure ? button('measure', 'Measure memory') : '<p class="muted">Memory per tab can be measured once switched on from the dashboard.</p>');
  }
  views.insights = () => showInsights(false);
  $('insights').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (el.dataset.action === 'measure') return showInsights(true);
    const tabIds = ticked(el);
    if (!tabIds.length) return window.LibraryUI.toast('Tick some tabs first.');
    const r2 = await send({ type: 'archiveTabs', tabIds });
    window.LibraryUI.toast('Archived ' + r2.archived + ' tabs.', r2.batchId);
    window.LibraryUI.reload();
  });
})();
