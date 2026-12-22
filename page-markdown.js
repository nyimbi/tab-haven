'use strict';

// Injected into a page to turn its readable content into Markdown. No dependencies.
(function (root) {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'DIALOG', 'AUDIO', 'VIDEO']);
  const CHROME = new Set(['NAV', 'ASIDE', 'FOOTER']);
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BODY', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'HEADER', 'MAIN', 'NAV', 'P', 'SECTION', 'SUMMARY']);

  const escapeText = (s) => s.replace(/([\\`*_[\]<])/g, '\\$1');
  // Characters that only mean something at the start of a line.
  const escapeStart = (s) => s.replace(/^(\s*)(#{1,6}\s|>|[-+]\s)/gm, '$1\\$2').replace(/^(\s*\d+)([.)]\s)/gm, '$1\\$2');

  function address(value, allowed) {
    try {
      const u = new URL(value, document.baseURI);
      return allowed.includes(u.protocol) ? u.href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20') : '';
    } catch (e) {
      return '';
    }
  }

  function hidden(el) {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    const style = getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden';
  }

  const fence = (text, least) => '`'.repeat(Math.max(least, ...(text.match(/`+/g) || []).map((t) => t.length + 1)));
  const wrap = (mark, inner) => {
    const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return m[2] ? m[1] + mark + m[2] + mark + m[3] : inner;
  };
  const block = (s) => (s.trim() ? '\n\n' + s.trim() + '\n\n' : '');

  // Code blocks are held aside while the text around them is tidied and indented.
  const held = [];
  const hold = (code) => '\u0000' + (held.push(code) - 1) + '\u0000';
  // Each line of a returning block takes the indent or quote mark of the line it was on;
  // a list marker is repeated as spaces.
  const release = (markdown) => markdown.replace(/^(.*?)\u0000(\d+)\u0000/gm, (_, prefix, i) => {
    const rest = prefix.replace(/(?:[-*+]|\d+[.)]) /g, (m) => ' '.repeat(m.length));
    return prefix + held[Number(i)].split('\n').map((l, n) => (n === 0 ? l : l ? rest + l : rest.trimEnd())).join('\n');
  });
  const inlined = (markdown) => markdown.replace(/\u0000(\d+)\u0000/g, (_, i) =>
    held[Number(i)].split('\n').slice(1, -1).map((l) => '`' + l.trim() + '`').join(' '));

  function children(el, ctx) {
    return Array.from(el.childNodes, (n) => convert(n, ctx)).join('');
  }

  function list(el, ctx) {
    let n = Number(el.getAttribute('start')) || 1;
    const items = [];
    for (const li of el.children) {
      if (li.tagName !== 'LI' || hidden(li)) continue;
      const marker = el.tagName === 'OL' ? (n++) + '. ' : '- ';
      const body = tidy(children(li, ctx)).replace(/\n{2,}/g, '\n');
      if (body) items.push(marker + body.replace(/\n/g, '\n' + ' '.repeat(marker.length)));
    }
    return block(items.join('\n'));
  }

  function table(el, ctx) {
    const rows = Array.from(el.rows).filter((r) => !hidden(r)).map((r) =>
      Array.from(r.cells, (c) => inlined(tidy(children(c, ctx))).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')));
    const width = Math.max(0, ...rows.map((r) => r.length));
    if (width === 0) return '';
    // Single-column tables are usually page layout, not data.
    if (width === 1) return block(rows.map((r) => r[0] || '').join('\n\n'));
    const line = (r) => '| ' + Array.from({ length: width }, (_, i) => r[i] || ' ').join(' | ') + ' |';
    return block([line(rows[0]), '|' + ' --- |'.repeat(width), ...rows.slice(1).map(line)].join('\n'));
  }

  function convert(node, ctx) {
    if (node.nodeType === 3) {
      const text = escapeText(node.nodeValue.replace(/\s+/g, ' '));
      const prior = node.previousSibling;
      const opensLine = prior ? prior.nodeName === 'BR' : BLOCK.has(node.parentNode.tagName) || node.parentNode.tagName === 'LI';
      return opensLine ? escapeStart(text.replace(/^ /, '')) : text;
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toUpperCase();
    if (SKIP.has(tag) || (ctx.trim && CHROME.has(tag)) || hidden(node)) return '';
    if (/^H[1-6]$/.test(tag)) {
      const text = tidy(children(node, ctx)).replace(/\n+/g, ' ');
      return text ? block('#'.repeat(Number(tag[1])) + ' ' + text) : '';
    }
    switch (tag) {
      case 'BR': return '\n';
      case 'HR': return block('---');
      case 'PRE': {
        const code = node.innerText.replace(/\n+$/, '');
        const hint = (node.className + ' ' + ((node.querySelector('code') || {}).className || '')).match(/(?:language|lang)-([\w+-]+)/);
        const f = fence(code, 3);
        return '\n\n' + hold(f + (hint ? hint[1] : '') + '\n' + code + '\n' + f) + '\n\n';
      }
      case 'CODE': case 'KBD': case 'SAMP': {
        const code = node.textContent.replace(/\s+/g, ' ');
        if (!code.trim()) return code;
        const f = fence(code, 1);
        const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
        return f + pad + code + pad + f;
      }
      case 'A': {
        const inner = children(node, ctx);
        const href = node.getAttribute('href');
        const url = href && !href.startsWith('#') ? address(href, ['http:', 'https:', 'mailto:']) : '';
        const label = inner.replace(/\s+/g, ' ').trim();
        return url && label ? (/^\s/.test(inner) ? ' ' : '') + '[' + label + '](' + url + ')' + (/\s$/.test(inner) ? ' ' : '') : inner;
      }
      case 'IMG': {
        const url = address(node.currentSrc || node.getAttribute('src') || '', ['http:', 'https:']);
        const alt = (node.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
        return url && alt ? '![' + escapeText(alt) + '](' + url + ')' : '';
      }
      case 'STRONG': case 'B': return wrap('**', children(node, ctx));
      case 'EM': case 'I': return wrap('*', children(node, ctx));
      case 'DEL': case 'S': return wrap('~~', children(node, ctx));
      case 'BLOCKQUOTE': return block(tidy(children(node, ctx)).replace(/^/gm, '> '));
      case 'UL': case 'OL': return list(node, ctx);
      case 'TABLE': return table(node, ctx);
      default: return BLOCK.has(tag) ? block(children(node, ctx)) : children(node, ctx);
    }
  }

  // Collapses the spacing the walk leaves behind. Code blocks are not in the text yet.
  function tidy(markdown) {
    return markdown.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+(?![ \t]*(?:(?:[-+*]|\d+\.) |\u0000))/g, '\n')
      .replace(/([^\n ]) {2,}/g, '$1 ').replace(/\n{3,}/g, '\n\n').trim();
  }

  // The article or main region if there is a substantial one, else the whole body.
  function contentRoot() {
    const total = (document.body.innerText || '').length;
    const best = Array.from(document.querySelectorAll('article, main, [role=main]'))
      .filter((el) => !hidden(el))
      .sort((a, b) => b.innerText.length - a.innerText.length)[0];
    return best && best.innerText.length > total * 0.3 ? best : document.body;
  }

  root.thPageMarkdown = function () {
    const region = contentRoot();
    const title = (document.title || location.href).replace(/\s+/g, ' ').trim();
    held.length = 0;
    const body = release(tidy(convert(region, { trim: region === document.body })));
    const head = '# ' + escapeText(title) + '\n\nSource: <' + location.href.replace(/>/g, '%3E') + '>\nSaved: ' + new Date().toISOString().slice(0, 10);
    const name = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
    // A page that opens with its own title should not state it twice.
    const first = '# ' + escapeText(title);
    const rest = body.startsWith(first + '\n') || body === first ? body.slice(first.length).trim() : body;
    return { title, url: location.href, filename: name + '.md', markdown: head + '\n\n' + rest + '\n' };
  };

})(globalThis);
