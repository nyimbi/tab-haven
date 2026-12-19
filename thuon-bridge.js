'use strict';

// Thuon relay (T/BRW): runs only on the Thuon app's own origins and carries
// commands between the Thuon page and the extension background.
//
// Page -> extension (window.postMessage):
//   { channel: 'thuon-extension', id, direction: 'request', op, params }
// Extension -> page (window.postMessage):
//   { channel: 'thuon-extension', id, direction: 'response', ok, data | error }
//
// The page can never reach the background except through the ops agent.js
// implements, and agent.js enforces the owner's allow list, the pause switch
// and the active-tab rule. This file adds no policy of its own.
(function () {
  if (window.__thuonBridge) return;
  window.__thuonBridge = { version: 1 };

  const CHANNEL = 'thuon-extension';

  function reply(id, payload) {
    window.postMessage({ channel: CHANNEL, id, direction: 'response', ...payload }, window.location.origin);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return; // only the page itself, never a frame
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.direction !== 'request') return;
    const { id, op, params } = data;
    if (typeof op !== 'string') return;
    chrome.runtime.sendMessage({ type: 'TH_AGENT_CALL', op, params: params || {} })
      .then((res) => {
        const { ok, error, ...rest } = res || {};
        reply(id, ok ? { ok: true, data: rest } : { ok: false, error: error || 'unknown error' });
      })
      .catch((err) => reply(id, { ok: false, error: String(err && err.message || err) }));
  });

  window.postMessage({ channel: CHANNEL, direction: 'ready', version: 1 }, window.location.origin);
})();
