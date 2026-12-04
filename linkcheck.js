'use strict';

// Link checking runs in the library page: it can outlive the service worker.
(function (root) {
  const TH = root.TH;
  const TIMEOUT_MS = 10000;
  const PARALLEL = 4;

  async function request(url, method, signal) {
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    const timer = setTimeout(stop, TIMEOUT_MS);
    signal.addEventListener('abort', stop);
    try {
      const res = await fetch(url, { method, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
      return res.status;
    } catch (e) {
      return 0;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      ctl.abort(); // Headers are enough; do not download the body.
    }
  }

  async function checkOne(url, signal) {
    let status = await request(url, 'HEAD', signal);
    // Many servers answer HEAD wrongly, so confirm any bad news with GET.
    if (TH.classifyLink(status) !== 'ok') status = await request(url, 'GET', signal);
    return { status, verdict: TH.classifyLink(status) };
  }

  async function checkLinks(items, signal, onResult) {
    const queue = items.slice();
    const worker = async () => {
      while (queue.length && !signal.aborted) {
        const item = queue.shift();
        const result = TH.isPublicHttpUrl(item.url) ? await checkOne(item.url, signal) : { status: null, verdict: 'skipped' };
        if (!signal.aborted) onResult(item, result);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }

  root.checkLinks = checkLinks;
})(window);
