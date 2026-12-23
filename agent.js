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
  // Saving is a write, not a read. save_page and save_video use the site allow list; save_pages
  // may name tabs Thuon cannot read (the design's one widening) and returns paths and counts only.
  const SAVE_OPS = new Set(['save_page', 'save_video', 'save_pages', 'save_text']);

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

  // One writer at a time, or overlapping calls lose entries.
  let logged = Promise.resolve();
  function log(entry) {
    logged = logged.then(async () => {
      const data = await chrome.storage.local.get([LOG_KEY]);
      const rows = data[LOG_KEY] || [];
      rows.unshift({ at: Date.now(), ...entry, op: String(entry.op).slice(0, 40) });
      await chrome.storage.local.set({ [LOG_KEY]: rows.slice(0, LOG_CAP) });
    }).catch(console.error);
    return logged;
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

  const isOwn = (sender) => String(sender.url || '').startsWith(chrome.runtime.getURL(''));
  const isTrusted = async (sender) => !sender.frameId && (await trustedOrigins()).includes(originOf(sender.url));

  // Why a caller may not do this, or '' when it may.
  async function refusal(op, params, sender) {
    if (isOwn(sender)) return '';
    if (!(await isTrusted(sender))) return 'this page is not trusted to control the agent';
    if ((!PAGE_OPS.has(op) && !SAVE_OPS.has(op)) || (op === 'set_paused' && params.paused !== true)) return `${op} can only be done from Tab Haven's own pages`;
    return '';
  }

  // The front tab, if the owner has allowed its site for the agent.
  async function allowedActive() {
    const tab = await activeTab();
    const state = await siteState(originOf(tab.url));
    return { tab, ...state };
  }

  async function noDownloads() {
    return (await chrome.permissions.contains({ permissions: ['downloads'] }).catch(() => false)) ? '' :
      'saving files needs the downloads permission; grant it from a page save in Tab Haven';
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
        ? { channel: 'thuon-agent', op: 'act', ref: params.ref, action: params.action, value: params.value, origin }
        : { channel: 'thuon-agent', op: 'snapshot', origin };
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
      // Strangers are not logged: they could push out the record of what really happened.
      if (await isTrusted(sender)) await log({ origin: originOf(sender.url), op: msg.op, outcome: 'refused', error: refused });
      return { ok: false, error: refused };
    }
    if (SAVE_OPS.has(msg.op) && (await isPaused())) return { ok: false, error: 'the agent is paused' };
    switch (msg.op) {
      case 'save_page': {
        const { tab, allowed, reason } = await allowedActive();
        if (!allowed) return { ok: false, error: reason };
        const missing = await noDownloads();
        if (missing) return { ok: false, error: missing };
        const page = await pageMarkdown(tab.id, '', true);
        if (page.error) return { ok: false, error: page.error };
        const file = await downloadText(page.filename, page.markdown);
        await log({ origin: originOf(tab.url), op: 'save_page', outcome: 'ok' });
        return { ok: true, file };
      }
      case 'save_video': {
        const { tab, allowed, reason } = await allowedActive();
        if (!allowed) return { ok: false, error: reason };
        const missing = await noDownloads();
        if (missing) return { ok: false, error: missing };
        const r = await videoSave({ tabId: tab.id });
        await log({ origin: originOf(tab.url), op: 'save_video', outcome: r.ok ? 'ok' : 'error', error: r.error || '' });
        return r.ok ? { ok: true, file: r.file, via: r.via } : { ok: false, error: r.error, ...(r.message ? { message: r.message } : {}) };
      }
      case 'save_pages': {
        const missing = await noDownloads();
        if (missing) return { ok: false, error: missing };
        const r = await savePages({ tabIds: params.tabIds || [], all: params.all === true });
        await log({ origin: originOf(sender.url), op: 'save_pages', outcome: r.error ? 'error' : 'ok', error: r.error || '' });
        return r.error ? { ok: false, error: r.error } : { ok: true, folder: r.folder, saved: r.saved, failed: (r.failed || []).map((f) => f.title) };
      }
      case 'save_text': {
        const text = String(params.text || '');
        if (!text.trim()) return { ok: false, error: 'nothing to save' };
        const missing = await noDownloads();
        if (missing) return { ok: false, error: missing };
        const file = 'tab-haven/from-thuon/' + TH.safeName(params.name || 'notes', 60) + '.md';
        try {
          await downloadText(file, text);
        } catch (e) {
          return { ok: false, error: String((e && e.message) || e) };
        }
        await log({ origin: originOf(sender.url), op: 'save_text', outcome: 'ok' });
        return { ok: true, file };
      }
      case 'snapshot': return call('snapshot');
      case 'act': return call('act', params);
      case 'status': {
        // The Agent page names the tab it is about; Thuon means the one in front.
        let tab;
        try {
          tab = params.tabId && isOwn(sender) ? await chrome.tabs.get(params.tabId) : await activeTab();
        } catch (e) {
          // No web tab is open, but the pause switch is still the owner's business.
          return { ok: false, origin: '', reason: 'open a web page first', paused: await isPaused() };
        }
        const origin = originOf(tab.url);
        const state = await siteState(origin);
        // A title is page content: a web page sees it only for a site it may read.
        return { ok: true, origin, ...(isOwn(sender) || state.allowed ? { title: tab.title } : {}), ...state, paused: await isPaused() };
      }
      case 'allow_site': return { ok: true, record: await allowSite(params.origin) };
      case 'revoke_site': return { ok: true, revoked: await revokeSite(params.origin) };
      case 'list_sites': return { ok: true, sites: await readSites() };
      case 'get_log': return { ok: true, log: await getLog(params.limit || 100) };
      case 'set_paused': return { ok: true, paused: await setPaused(params.paused) };
      case 'get_origins': return { ok: true, origins: await trustedOrigins() };
      case 'set_origins': {
        const origins = (params.origins || []).map(originOf).filter(Boolean);
        // The bridge is only placed on this machine's pages.
        if (origins.some((o) => !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))) {
          return { ok: false, error: 'Only http://localhost or http://127.0.0.1 addresses can be trusted.' };
        }
        await chrome.storage.local.set({ [ORIGINS_KEY]: origins });
        await log({ origin: origins.join(' '), op: 'set_origins', outcome: 'ok' });
        return { ok: true, origins };
      }
      default: return { ok: false, error: `unknown op ${msg.op}` };
    }
  };
})();
