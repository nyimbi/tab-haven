'use strict';

// Injected into a page to turn its readable content into Markdown. No dependencies.
(function (root) {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'DIALOG', 'AUDIO', 'VIDEO']);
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

  // Pictures are collected during the walk and written out after the text, by label.
  const LIMIT = 5e6;
  const TOTAL = 3e7;
  // Properties a stylesheet may set on a drawing, which would be lost outside the page.
  const PAINT = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'display', 'visibility'];
  const MOST = 100;
  const pictures = new Map();
  let extra = 0;
  let stamp = '';

  function refer(alt, source, data) {
    const key = data || source;
    if (!pictures.has(key) && pictures.size >= MOST) {
      extra++;
      return source ? '![' + escapeText(alt) + '](' + source + ')' : '';
    }
    if (!pictures.has(key)) pictures.set(key, { label: 'img-' + stamp + '-' + (pictures.size + 1), url: source, data: data || '' });
    return '![' + escapeText(alt) + '][' + pictures.get(key).label + ']';
  }

  // Skips tracking pixels, and icons that say nothing.
  function worthKeeping(el, alt) {
    const box = el.getBoundingClientRect();
    const w = box.width || el.naturalWidth || Number(el.getAttribute('width')) || 0;
    const h = box.height || el.naturalHeight || Number(el.getAttribute('height')) || 0;
    if (!w || !h) return true;
    if (w <= 2 && h <= 2) return false;
    return !!alt || (w >= 48 && h >= 48);
  }

  const base64 = (text) => {
    let binary = '';
    for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
    return btoa(binary);
  };

  // The drawing as a standalone file: its styles written in, and shared shapes copied along.
  function drawing(svg) {
    const copy = svg.cloneNode(true);
    const from = [svg, ...svg.querySelectorAll('*')];
    const to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((el, i) => {
      if (!el.style || el.namespaceURI !== 'http://www.w3.org/2000/svg') return;
      const style = getComputedStyle(el);
      for (const p of PAINT) to[i].style.setProperty(p, style.getPropertyValue(p));
    });
    for (const use of svg.querySelectorAll('use')) {
      const ref = use.getAttribute('href') || use.getAttribute('xlink:href') || '';
      const shape = ref.startsWith('#') && document.getElementById(ref.slice(1));
      if (shape && !svg.contains(shape)) copy.appendChild(document.createElementNS(svg.namespaceURI, 'defs')).appendChild(shape.cloneNode(true));
    }
    const box = svg.getBoundingClientRect();
    if (box.width && box.height) {
      copy.setAttribute('width', Math.round(box.width));
      copy.setAttribute('height', Math.round(box.height));
    }
    return 'data:image/svg+xml;base64,' + base64(new XMLSerializer().serializeToString(copy));
  }

  function picture(node, tag) {
    const title = tag === 'SVG' && node.querySelector(':scope > title');
    const alt = (node.getAttribute('alt') || node.getAttribute('aria-label') || (title && title.textContent) || '').replace(/\s+/g, ' ').trim();
    if (!worthKeeping(node, alt)) return '';
    if (tag === 'SVG') return refer(alt || 'diagram', '', drawing(node));
    if (tag === 'CANVAS') {
      try {
        return refer(alt || 'diagram', '', node.toDataURL('image/png'));
      } catch (e) {
        return '*(a drawing that could not be saved)*';
      }
    }
    const lazy = node.getAttribute('data-src') || node.getAttribute('data-lazy-src');
    const shown = node.currentSrc || node.getAttribute('src') || '';
    const url = address((lazy && (!node.complete || node.naturalWidth <= 2) ? lazy : shown) || '', ['http:', 'https:', 'data:', 'blob:']);
    if (!url) return '';
    return url.startsWith('data:') ? (url.startsWith('data:image/') ? refer(alt, '', url) : '') : refer(alt, url, '');
  }

  // A saved drawing may be opened as a page, so anything in it that could run is taken out.
  function cleanDrawing(data) {
    try {
      const comma = data.indexOf(',');
      const body = data.slice(comma + 1);
      const text = /;base64$/i.test(data.slice(0, comma))
        ? new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))) : decodeURIComponent(body);
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') return '';
      for (const el of [doc.documentElement, ...doc.documentElement.querySelectorAll('*')]) {
        if (/^(script|iframe|object|embed|animate|set|handler|listener)$/i.test(el.localName)) {
          el.remove();
          continue;
        }
        for (const a of Array.from(el.attributes)) {
          const link = /^(href|src|action|formaction|data)$/i.test(a.localName) &&
            !/^(#|https?:|mailto:|data:image\/(?!svg))/i.test(a.value.replace(/[\u0000-\u0020]/g, ''));
          if (/^on/i.test(a.localName) || link) el.removeAttributeNode(a);
        }
      }
      return 'data:image/svg+xml;base64,' + base64(new XMLSerializer().serializeToString(doc.documentElement));
    } catch (e) {
      return '';
    }
  }
  root.thCleanDrawings = (list) => list.map(cleanDrawing);

  // Runs the jobs a few at a time.
  async function few(items, job) {
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < items.length) await job(items[next++]);
    }));
  }

  // What the page itself is allowed to read. The rest is left for the worker.
  async function load(item) {
    if (item.data || !item.url) return;
    try {
      const response = await fetch(item.url, { signal: AbortSignal.timeout(15000) });
      const blob = response.ok && await response.blob();
      if (!blob || !blob.type.startsWith('image/') || blob.size > LIMIT) return;
      item.data = await new Promise((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result);
        reader.onerror = fail;
        reader.readAsDataURL(blob);
      });
    } catch (e) {
      // Another site without permission to read it, or gone: it stays a link.
    }
  }

  function children(el, ctx) {
    return Array.from(el.childNodes, (n) => convert(n, ctx)).join('');
  }

  function list(el, ctx) {
    let n = Number(el.getAttribute('start')) || 1;
    const items = [];
    for (const li of el.children) {
      // A list placed straight inside a list belongs under the item before it.
      if ((li.tagName === 'UL' || li.tagName === 'OL') && !hidden(li)) {
        const nested = list(li, ctx).trim();
        if (nested) items.push('  ' + nested.replace(/\n/g, '\n  '));
        continue;
      }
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
      case 'IMG': case 'SVG': case 'CANVAS': return picture(node, tag);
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

  root.thPageMarkdown = async function () {
    const region = contentRoot();
    const title = (document.title || location.href).replace(/\s+/g, ' ').trim();
    held.length = 0;
    pictures.clear();
    extra = 0;
    let hash = 5381;
    for (const c of location.href) hash = (hash * 33 + c.charCodeAt(0)) >>> 0;
    stamp = hash.toString(36);
    const body = release(tidy(convert(region, { trim: region === document.body })));
    const now = new Date();
    const two = (n) => String(n).padStart(2, '0');
    const when = now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate()) + ' ' + two(now.getHours()) + ':' + two(now.getMinutes());
    const words = (region.innerText || '').trim().split(/\s+/).filter(Boolean).length;
    const head = '# ' + escapeText(title) + '\n\nSource: <' + location.href.replace(/>/g, '%3E') + '>' +
      '\nWebsite: ' + escapeText(location.hostname || location.protocol) + '\nSaved: ' + when + '\nWords: ' + words;
    const name = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
    // A page that opens with its own title should not state it twice.
    const first = '# ' + escapeText(title);
    const rest = body.startsWith(first + '\n') || body === first ? body.slice(first.length).trim() : body;
    const images = Array.from(pictures.values());
    await few(images, load);
    let total = 0;
    for (const item of images) {
      // Over budget, a picture with an address goes back to being a link.
      if (item.url && total + item.data.length > TOTAL) item.data = '';
      total += item.data.length;
    }
    return { title, url: location.href, filename: name + '.md', markdown: head + '\n\n' + rest + '\n', images, extra, limit: LIMIT, budget: TOTAL, total };
  };

})(globalThis);
