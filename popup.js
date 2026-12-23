'use strict';

(function () {
  const TH = window.TH;

  const els = {
    meta: document.getElementById('meta'),
    q: document.getElementById('q'),
    results: document.getElementById('results'),
    openDashboard: document.getElementById('open-dashboard'),
    sleepInactive: document.getElementById('sleep-inactive'),
    groupDomain: document.getElementById('group-domain'),
    closeDupes: document.getElementById('close-dupes')
  };

  let state = null;
  let query = '';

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

  function faviconHtml(tab) {
    const url = tab.favIconUrl || '';
    if (url && !url.startsWith('chrome://')) {
      return '<img class="favicon" src="' + escapeHtml(url) + '" alt="">';
    }
    return '<span class="favicon placeholder" aria-hidden="true"></span>';
  }

  let found = [];
  async function runSearch() {
    const asked = query.trim();
    if (!asked) return render();
    const resp = await send({ type: 'search', query: asked, limit: 40 });
    if (asked !== query.trim()) return;
    found = (resp && resp.results) || [];
    els.results.innerHTML = found.map(window.UI.resultHtml).join('') || '<div class="empty">Nothing found.</div>';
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
    els.meta.textContent = tabs.length + ' tabs · ' + windows.size + ' windows · ' + dupCount + ' dupes · ' + sleeping + ' sleeping';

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

    els.results.innerHTML = matches.map((tab) => {
      const title = tab.title || tab.pendingUrl || tab.url || '(untitled)';
      const url = tab.url || tab.pendingUrl || '';
      const age = TH.formatAge(Math.max(0, now - (tab.lastAccessed || now)));
      const isDup = dupIds.has(tab.id);
      const badges = [];
      if (tab.discarded) badges.push('<span class="r-badge">sleeping</span>');
      if (isDup) badges.push('<span class="r-badge dup">dupe</span>');
      if (tab.audible) badges.push('<span class="r-badge">audio</span>');
      return '<div class="result" data-tab-id="' + tab.id + '" data-window-id="' + (tab.windowId || '') + '">' +
        faviconHtml(tab) +
        '<div class="r-main">' +
          '<span class="r-title">' + escapeHtml(title) + badges.join('') + '</span>' +
          '<span class="r-url">' + escapeHtml(url) + '</span>' +
        '</div>' +
        '<span class="r-meta">' + escapeHtml(age) + '</span>' +
      '</div>';
    }).join('');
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
    runSearch();
  });

  els.results.addEventListener('click', async (e) => {
    const hit = e.target.closest('[data-result]');
    if (hit) {
      await send({ type: 'openResult', result: found[Number(hit.dataset.result)] });
      window.close();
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

  const menu = document.getElementById('more-menu');
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) menu.hidePopover(); });

  els.openDashboard.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  els.sleepInactive.addEventListener('click', async () => {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const ids = tabs
      .filter((t) => !t.active && !t.pinned && !t.audible && !t.discarded && t.id)
      .map((t) => t.id);
    if (ids.length === 0) {
      els.meta.textContent = 'No inactive tabs to sleep in this window.';
      return;
    }
    await send({ type: 'discardTabs', tabIds: ids });
    await refresh();
  });

  els.groupDomain.addEventListener('click', async () => {
    await send({ type: 'groupTabs', mode: 'domain', tabIds: null });
    els.meta.textContent = 'Grouped by domain.';
    setTimeout(refresh, 300);
  });

  els.closeDupes.addEventListener('click', async () => {
    if (!confirm('Close duplicate tabs across all windows? (keeps the most recent / active one per URL)')) return;
    const resp = await send({ type: 'sleepDuplicates', strategy: 'recent', tabIds: null });
    if (resp && resp.error) {
      els.meta.textContent = 'Error: ' + resp.error;
      return;
    }
    await refresh();
  });

  async function initCurrentTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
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
          els.meta.textContent = 'Saving a transcript needs downloads access.';
          return;
        }
        els.meta.textContent = 'Saving…';
        const r = await send({ type: 'videoSave', tabId: tab.id });
        els.meta.textContent = r.ok ? (r.via === 'transcript' ? 'Saved the transcript to ' : 'Saved a Gemini summary to ') + r.file :
          r.error === 'no-transcript' ? 'This video has no captions, and no Gemini key and model are set to summarise it.' :
          r.error === 'no-permission' ? 'Saving a summary needs access to Google, Hugging Face and GitHub. Grant it in Library > Settings.' :
          r.error === 'no-youtube-permission' ? 'Saving a transcript needs access to YouTube for this site.' :
          r.error === 'not-video' ? 'This works on YouTube videos.' : 'Not saved: ' + (r.message || r.error);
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
        els.meta.textContent = page.error;
        return;
      }
      window.UI.download(page.filename, page.markdown, 'text/markdown');
      els.meta.textContent = 'Saved ' + page.filename;
    });
    byId('archive-tab').addEventListener('click', async () => {
      const r = await send({ type: 'archiveTabs', tabIds: [tab.id] });
      if (r && r.archived) window.close();
      else els.meta.textContent = 'This page cannot be archived.';
    });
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
  refresh();
})();

// Why the tab in front is open, and whether its window is over budget.
(async () => {
  const why = document.getElementById('why');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab && (tab.url || tab.pendingUrl);
  why.hidden = !url || tab.incognito || !window.TH.isArchivable(url);
  if (!why.hidden) why.value = (await chrome.runtime.sendMessage({ type: 'getNote', url })).note;
  why.addEventListener('input', () => chrome.runtime.sendMessage({ type: 'setNote', url, note: why.value }));
  const over = async () => {
    const { excess } = await chrome.runtime.sendMessage({ type: 'budget' });
    document.getElementById('over').hidden = !excess;
    document.getElementById('over-text').textContent = excess + ' tabs over budget.';
  };
  document.getElementById('over-archive').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'archiveExcess' });
    await over();
  });
  await over();
})();
