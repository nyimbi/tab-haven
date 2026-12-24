'use strict';

(function () {
  const TH = window.TH;
  const UI = window.UI;
  const { send, esc, tabRowHtml, listKeyboard, toast, SNOOZE_OPTIONS } = UI;

  const els = {
    meta: document.getElementById('meta'),
    q: document.getElementById('q'),
    results: document.getElementById('results'),
    selectionBar: document.getElementById('selection-bar'),
    selectionInfo: document.getElementById('sel-info')
  };

  let state = null;
  let query = '';
  let found = [];
  let currentTab = null;
  const selected = new Set();

  function badgesFor(tab, dupIds) {
    const badges = [];
    if (tab.discarded) badges.push({ text: 'sleeping' });
    if (dupIds.has(tab.id)) badges.push({ text: 'dupe', kind: 'dup' });
    if (tab.audible) badges.push({ text: 'audio', kind: 'audio' });
    return badges;
  }

  function runSearch() {
    const asked = query.trim();
    if (!asked) return render();
    return (async () => {
      const resp = await send({ type: 'search', query: asked, limit: 40 });
      if (asked !== query.trim()) return;
      found = (resp && resp.results) || [];
      els.results.innerHTML = found.map(UI.resultHtml).join('') ||
        '<div class="empty">Nothing found. Try the <a href="library.html" target="_blank">Library</a> to search the archive or history.</div>';
    })();
  }

  function render() {
    if (!state || query.trim()) return;
    const own = chrome.runtime.getURL('');
    const tabs = (state.tabs || []).filter((t) => !(t.url || '').startsWith(own));
    const dupIds = new Set();
    (state.duplicates || []).forEach((d) => (d.tabIds || []).forEach((id) => dupIds.add(id)));

    const now = state.now || Date.now();
    const windows = new Set(tabs.map((t) => t.windowId));
    const dupCount = tabs.filter((t) => dupIds.has(t.id)).length;
    const sleeping = tabs.filter((t) => t.discarded).length;
    let text = tabs.length + ' tabs · ' + windows.size + ' windows · ' + dupCount + ' dupes · ' + sleeping + ' sleeping';
    const budget = state.config && state.config.tabBudgetEnabled ? state.config.tabBudget : 0;
    if (budget) text += ' · ' + (tabs.length > budget ? 'over budget by ' + (tabs.length - budget) : tabs.length + '/' + budget + ' of budget');
    els.meta.textContent = text;

    let matches = tabs.filter((t) => TH.matchQuery(t, query));
    matches = TH.sortTabs(matches, {
      key: 'lastAccessed',
      dir: 'desc',
      now,
      firstSeen: state.firstSeen || {},
      dupCounts: state.dupCounts || {}
    });
    matches = matches.slice(0, 60);

    if (matches.length === 0) {
      els.results.innerHTML = '<div class="empty">No matching tabs.</div>';
      return;
    }

    els.results.innerHTML = matches.map((tab) => tabRowHtml(tab, {
      now,
      selectable: true,
      checked: selected.has(tab.id),
      selected: selected.has(tab.id),
      badges: badgesFor(tab, dupIds)
    })).join('');
    syncSelectionBar();
  }

  function syncSelectionBar() {
    const live = new Set((state && state.tabs || []).map((t) => t.id));
    for (const id of Array.from(selected)) if (!live.has(id)) selected.delete(id);
    els.selectionInfo.textContent = selected.size + ' selected';
    els.selectionBar.hidden = selected.size === 0;
  }

  async function refresh() {
    state = await send({ type: 'getState' });
    if (state && state.error) {
      els.meta.textContent = 'Error: ' + state.error;
      return;
    }
    render();
  }

  els.q.addEventListener('input', () => {
    query = els.q.value || '';
    // Remember the search for a moment, so reopening the popup resumes it.
    clearTimeout(els.q._persist);
    els.q._persist = setTimeout(() => chrome.storage.session.set({ thPopupQ: query }), 300);
    runSearch();
  });

  // Arrow keys walk the results; Enter activates the row under the cursor.
  listKeyboard(els.q, els.results, '.result, .hit', (row) => row.click());
  // Middle-click or Ctrl/Cmd+Enter opens a search hit in a background tab.
  UI.backgroundOpen(els.results, () => found);

  els.results.addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      await navigator.clipboard.writeText(copy.getAttribute('data-copy')).catch(() => {});
      toast('Link copied.');
      return;
    }
    const hit = e.target.closest('[data-result]');
    if (hit) {
      await send({ type: 'openResult', result: found[Number(hit.dataset.result)] });
      window.close();
      return;
    }
    const check = e.target.closest('.row-check');
    if (check) {
      const id = Number(check.getAttribute('data-check'));
      if (check.checked) selected.add(id); else selected.delete(id);
      check.closest('.result').classList.toggle('selected', check.checked);
      syncSelectionBar();
      return;
    }
    const row = e.target.closest('.result');
    if (!row) return;
    const tabId = Number(row.getAttribute('data-tab-id'));
    const windowId = Number(row.getAttribute('data-window-id'));
    if (tabId) {
      await send({ type: 'focusTab', tabId, windowId });
      window.close();
    }
  });

  // Batch actions on the selected rows.
  const selAction = async (action) => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    if (action === 'close' && !confirm('Close ' + ids.length + ' selected tabs?')) return;
    const r = await send({ type: action === 'close' ? 'closeTabs' : action === 'sleep' ? 'discardTabs' : 'archiveTabs', tabIds: ids });
    if (r && r.error) return toast('Error: ' + r.error);
    if (action === 'close') {
      toast('Closed ' + ids.length + ' tab' + (ids.length === 1 ? '' : 's') + '.', r.historyId
        ? async () => { await send({ type: 'undoAction', id: r.historyId }); await refresh(); }
        : null);
    }
    if (action === 'sleep') toast('Slept ' + ids.length + ' tab' + (ids.length === 1 ? '' : 's') + '.');
    if (action === 'archive') toast('Archived ' + (r.archived != null ? r.archived : ids.length) + '.');
    ids.forEach((id) => selected.delete(id));
    await refresh();
  };
  document.getElementById('sel-archive').addEventListener('click', () => selAction('archive'));
  document.getElementById('sel-sleep').addEventListener('click', () => selAction('sleep'));
  document.getElementById('sel-close').addEventListener('click', () => selAction('close'));
  document.getElementById('sel-clear').addEventListener('click', () => { selected.clear(); render(); });

  // The More menu sits just below its button.
  const menu = document.getElementById('more-menu');
  menu.addEventListener('click', (e) => { if (e.target.closest('button, a')) menu.hidePopover(); });
  menu.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const at = document.getElementById('more').getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(at.left + at.width - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (at.bottom + 6) + 'px';
  });

  // ---------- command palette ----------
  function commands() {
    const list = [];
    if (currentTab) list.push({ name: 'Archive this tab', hint: esc(currentTab.title || '').slice(0, 40), run: () => document.getElementById('archive-tab').click() });
    if (currentTab) list.push({ name: 'Snooze this tab until tomorrow', run: () => { const s = document.getElementById('snooze-tab'); if (s.hidden) return; s.value = 'tomorrow'; s.dispatchEvent(new Event('change')); } });
    list.push(
      { name: 'Open dashboard', run: () => chrome.runtime.openOptionsPage() },
      { name: 'Open library', run: () => chrome.tabs.create({ url: 'library.html' }) },
      { name: 'Open side panel', run: () => currentTab && chrome.sidePanel.open({ windowId: currentTab.windowId }).then(() => window.close()) },
      { name: 'Save page as Markdown', run: () => document.getElementById('save-markdown').click() },
      { name: 'Color this tab', run: () => currentTab && chrome.windows.create({ url: 'color.html?tabs=' + currentTab.id, type: 'popup', width: 480, height: 620 }).then(() => window.close()) },
      { name: 'Sleep inactive tabs in this window', run: () => document.getElementById('sleep-inactive').click() },
      { name: 'Group tabs by website', run: () => document.getElementById('group-domain').click() },
      { name: 'Close duplicate tabs', run: () => document.getElementById('close-dupes').click() },
      { name: 'Resume: reopen the most recent snapshot', run: async () => {
        const r = await send({ type: 'restoreLatestSnapshot' });
        toast(r.error || 'Reopened ' + r.opened + ' tabs from the latest snapshot.');
        await refresh();
      } }
    );
    if (state) {
      const own = chrome.runtime.getURL('');
      state.tabs.filter((t) => !(t.url || '').startsWith(own)).forEach((t) => {
        list.push({ name: t.title || t.url, hint: TH.getDomain(t.url), tab: true, run: () => send({ type: 'focusTab', tabId: t.id, windowId: t.windowId }).then(() => window.close()) });
      });
    }
    return list;
  }
  window.Palette.init(commands);
  document.getElementById('commands').addEventListener('click', () => window.Palette.open());
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      window.Palette.open();
    }
  });

  // ---------- menu actions ----------
  document.getElementById('open-dashboard').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  document.getElementById('sleep-inactive').addEventListener('click', async () => {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const ids = tabs
      .filter((t) => !t.active && !t.pinned && !t.audible && !t.discarded && t.id)
      .map((t) => t.id);
    if (ids.length === 0) return toast('No inactive tabs to sleep in this window.');
    await send({ type: 'discardTabs', tabIds: ids });
    toast('Slept ' + ids.length + ' tab' + (ids.length === 1 ? '' : 's') + '.');
    await refresh();
  });

  document.getElementById('group-domain').addEventListener('click', async () => {
    await send({ type: 'groupTabs', mode: 'domain', tabIds: null });
    toast('Grouped by website.');
    setTimeout(refresh, 300);
  });

  document.getElementById('close-dupes').addEventListener('click', async () => {
    if (!confirm('Close duplicate tabs across all windows? (keeps the most recent / active one per URL)')) return;
    const resp = await send({ type: 'sleepDuplicates', strategy: 'recent', tabIds: null });
    if (resp && resp.error) return toast('Error: ' + resp.error);
    toast('Closed the extra copies.');
    await refresh();
  });

  async function initCurrentTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    currentTab = tab;
    const byId = (id) => document.getElementById(id);
    // sidePanel.open must run directly inside the click, so no awaits before it.
    byId('side-panel').addEventListener('click', () => {
      chrome.sidePanel.open({ windowId: tab.windowId }).then(() => window.close());
    });
    byId('color-tab').addEventListener('click', () => {
      chrome.windows.create({ url: 'color.html?tabs=' + tab.id, type: 'popup', width: 480, height: 620 }).then(() => window.close());
    });
    byId('library').addEventListener('click', () => { chrome.tabs.create({ url: 'library.html' }); });
    if (window.TH.videoId(tab.url)) {
      const saver = byId('save-transcript');
      saver.hidden = false;
      saver.addEventListener('click', async () => {
        // The ask must happen inside the click. The note is a file, so downloads is needed too.
        const asked = await chrome.permissions.request({ permissions: ['downloads'], origins: ['https://www.youtube.com/*'] })
          .catch(() => false);
        if (!asked && !(await chrome.permissions.contains({ permissions: ['downloads'] }))) {
          toast('Saving a transcript needs downloads access.');
          return;
        }
        toast('Saving…');
        const r = await send({ type: 'videoSave', tabId: tab.id });
        toast(r.ok ? (r.via === 'transcript' ? 'Saved the transcript to ' : 'Saved a Gemini summary to ') + r.file :
          r.error === 'no-transcript' ? 'This video has no captions, and no Gemini key and model are set to summarise it.' :
          r.error === 'no-permission' ? 'Saving a summary needs access to Google, Hugging Face and GitHub. Grant it in Library > Settings.' :
          r.error === 'no-youtube-permission' ? 'Saving a transcript needs access to YouTube for this site.' :
          r.error === 'not-video' ? 'This works on YouTube videos.' : 'Not saved: ' + (r.message || r.error));
      });
      const explain = byId('explain');
      explain.hidden = false;
      explain.addEventListener('click', async () => {
        await chrome.storage.local.set({ thVideoUrl: tab.url, thVideoTitle: tab.title || '' });
        chrome.tabs.create({ url: 'library.html#video' });
        window.close();
      });
    }
    byId('save-markdown').addEventListener('click', async () => {
      // Website access reads pictures from other sites; downloads puts them in a folder. Declining still saves the page.
      await chrome.permissions.request({ permissions: ['downloads'], origins: ['http://*/*', 'https://*/*'] }).catch(() => false);
      const page = await send({ type: 'pageMarkdown', tabId: tab.id, shot: true });
      if (page.error) {
        toast(page.error);
        return;
      }
      window.UI.download(page.filename, page.markdown, 'text/markdown');
      toast('Saved ' + page.filename);
    });
    byId('archive-tab').addEventListener('click', async () => {
      const r = await send({ type: 'archiveTabs', tabIds: [tab.id] });
      if (r && r.archived) window.close();
      else toast('This page cannot be archived.');
    });
    if (window.TH.isArchivable(tab.url || tab.pendingUrl || '')) {
      const snooze = byId('snooze-tab');
      snooze.innerHTML = SNOOZE_OPTIONS;
      snooze.hidden = false;
      snooze.addEventListener('change', async (e) => {
        const wakeAt = TH.snoozeTime(e.target.value, Date.now());
        e.target.value = '';
        if (!wakeAt) return;
        const r = await send({ type: 'snoozeTabs', tabIds: [tab.id], wakeAt });
        if (r && r.snoozed) toast('Snoozed until it matters again.');
        else toast((r && r.error) || 'This page cannot be snoozed.');
      });
    }
    const nudge = await send({ type: 'nudge', tabId: tab.id });
    if (nudge && nudge.other) {
      byId('nudge').hidden = false;
      byId('nudge-text').textContent = 'Already open: ' + nudge.other.title;
      byId('nudge-jump').addEventListener('click', async () => {
        await send({ type: 'jumpToDuplicate', tabId: tab.id });
        window.close();
      });
    }
  }

  initCurrentTab();
  // Resume the previous search, if the popup was closed a moment ago.
  chrome.storage.session.get('thPopupQ').then(({ thPopupQ }) => {
    if (!thPopupQ) return;
    els.q.value = thPopupQ;
    query = thPopupQ;
    if (thPopupQ.trim()) runSearch();
  });
  refresh();
})();

// Why the tab in front is open, and whether its window is over budget.
// The note loads only when the fold is opened, so the popup stays light.
(async () => {
  const wrap = document.getElementById('why-wrap');
  const why = document.getElementById('why');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab && (tab.url || tab.pendingUrl);
  wrap.hidden = !url || tab.incognito || !window.TH.isArchivable(url);
  if (wrap.hidden) return;
  let loaded = false;
  wrap.addEventListener('toggle', async () => {
    if (!wrap.open || loaded) return;
    loaded = true;
    why.value = (await chrome.runtime.sendMessage({ type: 'getNote', url })).note || '';
    why.focus();
  });
  why.addEventListener('input', () => chrome.runtime.sendMessage({ type: 'setNote', url, note: why.value }));
  const over = async () => {
    const { excess } = await chrome.runtime.sendMessage({ type: 'budget' });
    document.getElementById('over').hidden = !excess;
    document.getElementById('over-text').textContent = excess + ' tabs over budget.';
  };
  document.getElementById('over-archive').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'archiveExcess' });
    window.UI.toast('Archived the stalest over-budget tabs.');
    await over();
  });
  await over();
})();
