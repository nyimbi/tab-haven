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
    '</button>';

  const SNOOZE_OPTIONS = '<option value="">Snooze…</option><option value="later">In 3 hours</option>' +
    '<option value="tomorrow">Tomorrow 9:00</option><option value="monday">Monday 9:00</option><option value="week">In a week</option>';

  root.UI = { send, esc, when, download, exportTabs, exportText, copyTabs, resultHtml, SNOOZE_OPTIONS, domain: (url) => TH.getDomain(url) };
})(window);
