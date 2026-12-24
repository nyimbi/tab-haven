'use strict';

// Helpers shared by the extension pages.
(function (root) {
  const TH = root.TH;

  const send = (msg) => new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(resp || { error: 'No response' });
    });
  });

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const when = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'unknown');

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function exportText(tabs, groups, format, name) {
    const titles = new Map(groups.map((g) => [g.id, g.title]));
    const rows = tabs.map((t) => ({ title: t.title, url: t.url, note: t.note, groupTitle: titles.get(t.groupId) || '' }));
    if (format === 'json') return TH.exportJson(rows.filter((r) => TH.isArchivable(r.url)));
    if (format === 'md') return TH.exportMarkdown(rows.filter((r) => TH.isArchivable(r.url)), name);
    return TH.linkList(rows);
  }

  function exportTabs(tabs, groups, format, name) {
    const file = String(name).replace(/[^\w-]+/g, '-').slice(0, 40) || 'tabs';
    const kind = { json: ['.json', 'application/json'], md: ['.md', 'text/markdown'] }[format] || ['.txt', 'text/plain'];
    download(file + kind[0], exportText(tabs, groups, format, name), kind[1]);
  }

  const copyTabs = (tabs, groups, format, name) => navigator.clipboard.writeText(exportText(tabs, groups, format, name));

  const resultHtml = (r, i) =>
    '<button type="button" class="hit" data-result="' + i + '">' +
      '<span class="hit-title">' + esc(r.title || r.url) + ' ' + r.sources.map((s) => '<span class="tag">' + esc(s) + '</span>').join(' ') + '</span>' +
      '<span class="hit-url">' + esc(r.url) + '</span>' +
      (r.note ? '<span class="note-text">' + esc(r.note) + '</span>' : '') +
      (r.snippet ? '<span class="hit-snippet">' + esc(r.snippet) + '</span>' : '') +
      '<span class="row-copy" data-copy="' + esc(r.url) + '" role="button" tabindex="0" title="Copy link">⧉</span>' +
    '</button>';

  const SNOOZE_OPTIONS = '<option value="">Snooze…</option><option value="later">In 3 hours</option>' +
    '<option value="tomorrow">Tomorrow 9:00</option><option value="monday">Monday 9:00</option><option value="week">In a week</option>';

  // Favicon image for a tab, or a placeholder when there is nothing safe to show.
  function faviconHtml(tab, extra) {
    const url = tab.favIconUrl || '';
    if (url && !url.startsWith('chrome://')) {
      return '<img class="favicon" src="' + esc(url) + '" alt=""' + (extra ? ' ' + extra : '') + '>';
    }
    return '<span class="favicon placeholder" aria-hidden="true"></span>';
  }

  // Row for an open tab: favicon, title with badges, URL, age. Used by the popup.
  function tabRowHtml(tab, opts) {
    opts = opts || {};
    const now = opts.now || Date.now();
    const title = tab.title || tab.pendingUrl || tab.url || '(untitled)';
    const url = tab.url || tab.pendingUrl || '';
    const age = TH.formatAge(Math.max(0, now - (tab.lastAccessed || now)));
    const badges = (opts.badges || []).map((b) => '<span class="r-badge' + (b.kind ? ' ' + esc(b.kind) : '') + '">' + esc(b.text) + '</span>').join('');
    const check = opts.selectable
      ? '<input type="checkbox" class="row-check" data-check="' + tab.id + '"' + (opts.checked ? ' checked' : '') + ' aria-label="Select ' + esc(title) + '">'
      : '';
    return '<div class="result' + (opts.cursor ? ' cursor' : '') + (opts.selected ? ' selected' : '') + '" role="option" data-tab-id="' + tab.id + '" data-window-id="' + (tab.windowId || '') + '">' +
      check +
      faviconHtml(tab) +
      '<div class="r-main">' +
        '<span class="r-title">' + esc(title) + badges + '</span>' +
        '<span class="r-url">' + esc(url) + '</span>' +
      '</div>' +
      '<span class="r-meta">' + esc(age) + '</span>' +
      '<span class="row-copy" data-copy="' + esc(url) + '" role="button" tabindex="-1" title="Copy link">⧉</span>' +
    '</div>';
  }

  // Arrow-key navigation over the direct children of a list container.
  // enter runs the callback with the child under the cursor; the cursor is a
  // plain class so callers keep their own markup. Returns nothing.
  function listKeyboard(input, container, selector, enter) {
    let cursor = -1;
    const rows = () => Array.from(container.querySelectorAll(selector));
    const paint = () => rows().forEach((r, i) => r.classList.toggle('cursor', i === cursor));
    input.addEventListener('keydown', (e) => {
      const list = rows();
      if (!list.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        cursor = cursor === -1
          ? (e.key === 'ArrowDown' ? 0 : list.length - 1)
          : (cursor + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length;
        paint();
        list[cursor].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && cursor !== -1) {
        e.preventDefault();
        enter(list[cursor]);
      }
    });
    container.addEventListener('mousemove', () => { if (cursor !== -1) { cursor = -1; paint(); } });
    return { reset() { cursor = -1; paint(); } };
  }

  // Toast that injects its own box; for pages without one in their markup.
  // The optional second argument is an undo callback that adds an Undo button.
  let toastBox = null;
  let toastTimer = null;
  function toast(text, undo) {
    if (!toastBox) {
      toastBox = document.createElement('div');
      toastBox.className = 'toast';
      toastBox.setAttribute('role', 'status');
      toastBox.hidden = true;
      document.body.appendChild(toastBox);
    }
    toastBox.textContent = text;
    if (undo) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-small';
      btn.textContent = 'Undo';
      btn.addEventListener('click', async () => {
        toastBox.hidden = true;
        await undo();
      });
      toastBox.appendChild(btn);
    }
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastBox.hidden = true; }, 8000);
  }

  // Middle-click (or Ctrl/Cmd+Enter) on a search hit opens it in a background tab.
  function backgroundOpen(container, results) {
    const open = (el) => {
      const hit = el.closest('[data-result]');
      if (!hit) return;
      const r = results()[Number(hit.dataset.result)];
      if (r) send({ type: 'openResult', result: r, disposition: 'newBackgroundTab' });
    };
    container.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      open(e.target);
    });
    container.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        open(e.target);
      }
    });
  }

  root.UI = { send, esc, when, download, exportTabs, exportText, copyTabs, resultHtml, SNOOZE_OPTIONS, faviconHtml, tabRowHtml, listKeyboard, backgroundOpen, toast, domain: (url) => TH.getDomain(url) };
})(window);
