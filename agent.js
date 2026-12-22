'use strict';

// Agent background logic (T/BRW): the policy for Thuon controlling a tab.
// Imported by background.js. Page-side reading/acting lives in agent-content.js;
// the Thuon relay lives in thuon-bridge.js.
//
// Policy, in one place:
//  - a web page may call in only from a trusted Thuon origin, and only for what Thuon
//    needs; widening what the agent may do takes one of Tab Haven's own pages;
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
  const ORIGINS_KEY = 'thAgentOrigins';
  const DEFAULT_ORIGINS = ['http://127.0.0.1:5111', 'http://localhost:5111'];
  const PAGE_OPS = new Set(['status', 'snapshot', 'act', 'list_sites', 'set_paused']);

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

  async function trustedOrigins() {
    const data = await chrome.storage.local.get([ORIGINS_KEY]);
    return data[ORIGINS_KEY] || DEFAULT_ORIGINS;
  }

  // Why a caller may not do this, or '' when it may.
  async function refusal(op, params, sender) {
    if (String(sender.url || '').startsWith(chrome.runtime.getURL(''))) return '';
    if (sender.frameId || !(await trustedOrigins()).includes(originOf(sender.url))) return 'this page is not trusted to control the agent';
    if (!PAGE_OPS.has(op) || (op === 'set_paused' && params.paused !== true)) return `${op} can only be done from Tab Haven's own pages`;
    return '';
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
    if (originOf(origin) !== origin) throw new Error('not a bare web origin');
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

  // Called by the one message listener in background.js.
  self.AGENT_CALL = async (msg, sender) => {
    const params = msg.params || {};
    const refused = await refusal(msg.op, params, sender);
    if (refused) {
      await log({ origin: originOf(sender.url), op: String(msg.op), outcome: 'refused', error: refused });
      return { ok: false, error: refused };
    }
    switch (msg.op) {
      case 'snapshot': return call('snapshot');
      case 'act': return call('act', params);
      case 'status': {
        // The Agent page names the tab it is about; Thuon means the one in front.
        const tab = params.tabId ? await chrome.tabs.get(params.tabId) : await activeTab();
        const origin = originOf(tab.url);
        return { ok: true, origin, title: tab.title, ...(await siteState(origin)), paused: await isPaused() };
      }
      case 'allow_site': return { ok: true, record: await allowSite(params.origin) };
      case 'revoke_site': return { ok: true, revoked: await revokeSite(params.origin) };
      case 'list_sites': return { ok: true, sites: await readSites() };
      case 'get_log': return { ok: true, log: await getLog(params.limit || 100) };
      case 'set_paused': return { ok: true, paused: await setPaused(params.paused) };
      case 'get_origins': return { ok: true, origins: await trustedOrigins() };
      case 'set_origins': {
        const origins = (params.origins || []).map(originOf).filter(Boolean);
        await chrome.storage.local.set({ [ORIGINS_KEY]: origins });
        await log({ origin: origins.join(' '), op: 'set_origins', outcome: 'ok' });
        return { ok: true, origins };
      }
      default: return { ok: false, error: `unknown op ${msg.op}` };
    }
  };
})();
