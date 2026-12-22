'use strict';

// Injected into a page to mark its icon. The page's own icon links are kept, so the mark can be undone.
(() => {
  if (window.thColor) return;
  const mine = () => document.querySelector('link[data-th-color]');
  const originals = () => Array.from(document.querySelectorAll('link[rel~="icon" i], link[data-th-rel]')).filter((l) => !l.hasAttribute('data-th-color'));
  const isIcon = (n) => n.nodeName === 'LINK' && !n.hasAttribute('data-th-color') && (/(^|\s)icon(\s|$)/i.test(n.rel) || n.hasAttribute('data-th-rel'));
  let observer = null;

  function source() {
    const last = originals().pop();
    if (last && last.href) return last.href;
    return /^https?:$/.test(location.protocol) ? location.origin + '/favicon.ico' : '';
  }

  const load = (data) => new Promise((done) => {
    if (!data) return done(null);
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = data;
  });

  // A dot in the corner of the site's icon, or a wash over it. A page with no icon gets a solid square.
  async function draw(data, color, wash) {
    const img = await load(data);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const g = canvas.getContext('2d');
    g.fillStyle = color;
    if (!img) {
      g.beginPath();
      g.roundRect(2, 2, 28, 28, 7);
      g.fill();
      return canvas.toDataURL('image/png');
    }
    g.drawImage(img, 0, 0, 32, 32);
    if (!color) return canvas.toDataURL('image/png');
    if (wash) {
      g.globalCompositeOperation = 'source-atop';
      g.globalAlpha = 0.65;
      g.fillRect(0, 0, 32, 32);
    } else {
      g.beginPath();
      g.arc(22, 22, 9, 0, 2 * Math.PI);
      g.fill();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 2;
      g.stroke();
    }
    return canvas.toDataURL('image/png');
  }

  const hide = () => {
    for (const link of originals()) {
      if (link.rel === 'th-hidden') continue;
      link.setAttribute('data-th-rel', link.rel);
      link.rel = 'th-hidden';
    }
  };

  // A page that changes its own icon (unread counts) is marked again over the new one.
  function watch() {
    if (observer) return;
    observer = new MutationObserver((changes) => {
      const touched = changes.some((c) => (c.type === 'childList' ? Array.from(c.addedNodes).some(isIcon)
        : isIcon(c.target) && !(c.attributeName === 'rel' && c.target.rel === 'th-hidden')));
      if (touched) chrome.runtime.sendMessage({ type: 'repaintTab' }).catch(() => {});
    });
    observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'rel'] });
  }

  async function mark(data, color, wash) {
    if (!document.head) return false;
    const href = await draw(data, color, wash);
    if (observer) observer.disconnect();
    observer = null;
    hide();
    const link = mine() || document.createElement('link');
    link.setAttribute('data-th-color', color);
    link.rel = 'icon';
    link.href = href;
    document.head.append(link);
    watch();
    return true;
  }

  // `icon` is the page's own picture. It is shown straight away, standing in until the page next
  // changes its icon; without one, an address that is not there makes Chrome drop the mark.
  async function clear(icon) {
    if (!mine()) return true;
    if (observer) observer.disconnect();
    observer = null;
    for (const link of originals()) {
      link.rel = link.getAttribute('data-th-rel') || link.rel;
      link.removeAttribute('data-th-rel');
    }
    const stand = mine();
    if (icon) {
      stand.setAttribute('data-th-color', '');
      stand.href = await draw(icon, '', false);
      observer = new MutationObserver((changes) => {
        if (!changes.some((c) => c.type === 'childList' ? Array.from(c.addedNodes).some(isIcon) : c.target !== stand && isIcon(c.target))) return;
        observer.disconnect();
        observer = null;
        stand.remove();
      });
      observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    } else {
      stand.remove();
      if (!originals().length && /^https?:$/.test(location.protocol)) {
        const link = document.createElement('link');
        link.rel = 'icon';
        link.href = '/favicon.ico?restored';
        document.head.append(link);
      }
    }
    return true;
  }

  window.thColor = { source, mark, clear };
})();
