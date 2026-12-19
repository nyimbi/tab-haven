'use strict';

// Agent background logic (T/BRW): the policy for Thuon controlling a tab.
// Imported by background.js. Page-side reading/acting lives in agent-content.js;
// the Thuon relay lives in thuon-bridge.js.
//
// Policy, in one place:
//  - a site must be explicitly allowed by the owner (per origin) AND its
//    optional host permission granted;
//  - a global pause switch stops everything;
//  - every call is logged (bounded ring buffer);
//  - only the ACTIVE tab of the focused window is ever controlled;
//  - credentials, login, 2FA and CAPTCHA are handed to the owner (agent-content).
(function () {
  const SITES_KEY = 'thAgentSites';
  const LOG_KEY = 'thAgentLog';
  const PAUSE_KEY = 'thAgentPaused';
  const LOG_CAP = 500;

  async function readSites() {
    const data = await chrome.storage.local.get([SITES_KEY]);
    return data[SITES_KEY] || {};
  }

  async function writeSites(sites) {
    await chrome.storage.local.set({ [SITES_KEY]: sites });
  }

  async function isPaused() {
    const data = await chrome.storage.local.get([PAUSE_KEY]);
    return Boolean(data[PAUSE_KEY]);
  }

  async function setPaused(paused) {
    await chrome.storage.local.set({ [PAUSE_KEY]: Boolean(paused) });
    return Boolean(paused);
  }

  async function log(entry) {
    const data = await chrome.storage.local.get([LOG_KEY]);
    const rows = data[LOG_KEY] || [];
    rows.unshift({ at: Date.now(), ...entry });
    await chrome.storage.local.set({ [LOG_KEY]: rows.slice(0, LOG_CAP) });
  }

  async function getLog(limit = 100) {
    const data = await chrome.storage.local.get([LOG_KEY]);
    return (data[LOG_KEY] || []).slice(0, limit);
  }

  function originOf(url) {
    try {
      const parsed = new URL(String(url || ''));
      return /^https?:$/.test(parsed.protocol) ? parsed.origin : '';
    } catch (_) {
      return '';
    }
  }

  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || tab.id == null) throw new Error('no active tab');
    return tab;
  }

  async function siteState(origin) {
    if (!origin) return { allowed: false, reason: 'not a web page' };
    const sites = await readSites();
    const record = sites[origin];
    if (!record || !record.allowed) return { allowed: false, reason: 'site not allowed by the owner' };
    const granted = await chrome.permissions.contains({ origins: [`${origin}/*`] });
    if (!granted) return { allowed: false, reason: 'host permission was revoked in the browser' };
    if (await isPaused()) return { allowed: false, reason: 'agent paused by the owner' };
    return { allowed: true, record };
  }

  async function allowSite(origin) {
    if (!origin) throw new Error('not a web page');
    // The caller (UI) must have requested the host permission from a user gesture.
    const granted = await chrome.permissions.contains({ origins: [`${origin}/*`] });
    if (!granted) throw new Error('host permission is not granted');
    const sites = await readSites();
    sites[origin] = { allowed: true, approvedAt: Date.now() };
    await writeSites(sites);
    await log({ origin, op: 'allow_site', outcome: 'ok' });
    return sites[origin];
  }

  async function revokeSite(origin) {
    const sites = await readSites();
    delete sites[origin];
    await writeSites(sites);
    try { await chrome.permissions.remove({ origins: [`${origin}/*`] }); } catch (_) { /* already gone */ }
    await log({ origin, op: 'revoke_site', outcome: 'ok' });
    return true;
  }

  async function ensureInjected(tabId) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { channel: 'thuon-agent', op: 'ping' });
      if (pong && pong.ok) return;
    } catch (_) { /* not injected yet */ }
    await chrome.scripting.executeScript({ target: { tabId }, files: ['agent-content.js'] });
  }

  async function call(op, params = {}) {
    const tab = await activeTab();
    const origin = originOf(tab.url);
    const state = await siteState(origin);
    if (!state.allowed) {
      await log({ origin, op, outcome: 'refused', error: state.reason });
      return { ok: false, error: state.reason, origin };
    }
    try {
      await ensureInjected(tab.id);
      const msg = op === 'act'
        ? { channel: 'thuon-agent', op: 'act', ref: params.ref, action: params.action, value: params.value }
        : { channel: 'thuon-agent', op: 'snapshot' };
      const reply = await chrome.tabs.sendMessage(tab.id, msg);
      await log({ origin, op, ref: params.ref || '', action: params.action || '',
        outcome: reply && reply.ok ? 'ok' : 'error', error: (reply && reply.error) || '' });
      return { ...(reply || { ok: false, error: 'no reply' }), origin, tabId: tab.id };
    } catch (err) {
      const error = String(err && err.message || err);
      await log({ origin, op, outcome: 'error', error });
      return { ok: false, error, origin };
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'TH_AGENT_CALL') return false;
    (async () => {
      switch (msg.op) {
        case 'snapshot': sendResponse(await call('snapshot')); break;
        case 'act': sendResponse(await call('act', msg.params || {})); break;
        case 'status': {
          const tab = await activeTab();
          const origin = originOf(tab.url);
          sendResponse({ ok: true, origin, title: tab.title, ...(await siteState(origin)),
            paused: await isPaused() });
          break;
        }
        case 'allow_site': sendResponse({ ok: true, record: await allowSite(msg.params.origin) }); break;
        case 'revoke_site': sendResponse({ ok: true, revoked: await revokeSite(msg.params.origin) }); break;
        case 'list_sites': sendResponse({ ok: true, sites: await readSites() }); break;
        case 'get_log': sendResponse({ ok: true, log: await getLog(msg.params.limit || 100) }); break;
        case 'set_paused': sendResponse({ ok: true, paused: await setPaused(msg.params.paused) }); break;
        default: sendResponse({ ok: false, error: `unknown op ${msg.op}` });
      }
    })().catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
    return true;
  });
})();
