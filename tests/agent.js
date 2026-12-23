'use strict';

// Agent policy tests: the allow list, pause switch, revocation and log cap.
// Runs agent.js in a vm with a fake chrome, then drives its message handler.

const fs = require('fs');
const vm = require('vm');
const path = require('path');

let pass = 0;
let fail = 0;
const ck = (label, cond, extra) => {
  if (cond) pass++;
  else { fail++; console.log('  FAIL ' + label + (extra ? ' :: ' + extra : '')); }
};

const store = {};
let hostGranted = false;
let tabsPresent = true;
const activeTab = { id: 7, url: 'https://jobs.example.com/list', title: 'Jobs' };
let sent = [];

const fakeChrome = {
  storage: {
    local: {
      get: async (keys) => {
        const out = {};
        for (const k of [].concat(keys)) if (k in store) out[k] = store[k];
        return out;
      },
      set: async (obj) => { Object.assign(store, obj); }
    }
  },
  permissions: {
    contains: async () => hostGranted,
    remove: async () => { hostGranted = false; return true; }
  },
  tabs: {
    query: async () => (tabsPresent ? [activeTab] : []),
    get: async () => ({ id: 99, url: 'https://pay.example.com/', title: 'Secret' }),
    sendMessage: async (id, msg) => {
      sent.push(msg);
      if (msg.op === 'ping') return { ok: true };
      if (msg.op === 'act') return { ok: true, action: msg.action, ref: msg.ref };
      return { ok: true, snapshot: { url: activeTab.url, title: activeTab.title, elements: [] } };
    }
  },
  scripting: { executeScript: async () => {} },
  runtime: { getURL: (p) => 'chrome-extension://me/' + p }
};

const ctx = { self: null, chrome: fakeChrome, URL, console, Date, JSON, Promise, setTimeout, String, Boolean, Object, Array };
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'agent.js'), 'utf8'), ctx);

const OWN = { url: 'chrome-extension://me/agent.html' };
function call(op, params = {}, sender = OWN) {
  return ctx.AGENT_CALL({ type: 'TH_AGENT_CALL', op, params }, sender)
    .catch((err) => ({ ok: false, error: String(err.message || err) }));
}

(async () => {
  // Nothing is allowed until the owner allows it.
  let status = await call('status');
  ck('status is refused by default', status.ok && status.allowed === false, JSON.stringify(status));
  ck('the reason is the allow list', /not allowed/.test(status.reason || ''), status.reason);

  // Snapshot on a disallowed site is refused AND logged.
  let snap = await call('snapshot');
  ck('snapshot refused when not allowed', snap.ok === false, JSON.stringify(snap));
  let log = (await call('get_log')).log;
  ck('the refusal is logged', log.some((r) => r.outcome === 'refused'), JSON.stringify(log[0]));

  // Allowing without the host permission is refused (the UI requests it first).
  const beforeAllow = await call('allow_site', { origin: 'https://jobs.example.com' });
  ck('allow needs the host permission', beforeAllow.ok === false, JSON.stringify(beforeAllow));

  // Grant the permission and allow the site.
  hostGranted = true;
  const allowed = await call('allow_site', { origin: 'https://jobs.example.com' });
  ck('allow_site records the site', allowed.ok && allowed.record && allowed.record.allowed === true,
    JSON.stringify(allowed));

  status = await call('status');
  ck('status is allowed now', status.allowed === true, JSON.stringify(status));

  snap = await call('snapshot');
  ck('snapshot runs on an allowed site', snap.ok === true && snap.snapshot, JSON.stringify(snap));

  const act = await call('act', { ref: 'e3', action: 'click' });
  ck('act runs and reaches the page', act.ok === true && sent.some((m) => m.op === 'act' && m.ref === 'e3'),
    JSON.stringify(act));

  // Pause stops everything, allow list or not.
  await call('set_paused', { paused: true });
  const paused = await call('snapshot');
  ck('pause stops calls', paused.ok === false && /paused/.test(paused.error || ''), JSON.stringify(paused));
  await call('set_paused', { paused: false });

  // Revocation removes the site and its permission.
  await call('revoke_site', { origin: 'https://jobs.example.com' });
  status = await call('status');
  ck('revoked site is refused', status.allowed === false && hostGranted === false,
    JSON.stringify(status));

  // Web pages: only Thuon's origin, and only what Thuon needs.
  hostGranted = true;
  const thuon = { url: 'http://127.0.0.1:5111/settings', frameId: 0 };
  const other = { url: 'http://localhost:3000/', frameId: 0 };
  for (const [op, params] of [['status'], ['snapshot'], ['allow_site', { origin: 'https://jobs.example.com' }], ['set_paused', { paused: true }]]) {
    const r = await call(op, params || {}, other);
    ck(`another local page cannot ${op}`, r.ok === false && /not trusted/.test(r.error), JSON.stringify(r));
  }
  for (const [op, params] of [['status'], ['list_sites'], ['set_paused', { paused: true }]]) {
    ck(`Thuon can ${op}`, (await call(op, params || {}, thuon)).ok === true, op);
  }
  for (const [op, params] of [['set_paused', { paused: false }], ['allow_site', { origin: 'https://jobs.example.com' }], ['revoke_site', { origin: 'x' }],
    ['get_log'], ['set_origins', { origins: ['http://localhost:3000'] }]]) {
    const r = await call(op, params || {}, thuon);
    ck(`Thuon cannot ${op} ${JSON.stringify(params || {})}`, r.ok === false && /Tab Haven/.test(r.error), JSON.stringify(r));
  }
  ck('a frame on the Thuon origin is refused', (await call('status', {}, { ...thuon, frameId: 3 })).ok === false);
  await call('set_paused', { paused: false });
  ck('the owner can trust another origin', (await call('set_origins', { origins: ['http://localhost:3000'] })).ok &&
    (await call('status', {}, other)).ok === true && (await call('status', {}, thuon)).ok === false);
  const bad = await call('allow_site', { origin: 'http://localhost/<a href=x>y</a>' });
  ck('an allowed site must be a bare origin', bad.ok === false && /origin/.test(bad.error), JSON.stringify(bad));

  await call('set_origins', { origins: ['http://127.0.0.1:5111'] });
  const lan = await call('set_origins', { origins: ['http://192.168.0.9:5111', 'https://localhost:5111'] });
  ck('only loopback http can be trusted', lan.ok === false && /localhost/.test(lan.error), JSON.stringify(lan));
  const before = (await call('get_log', { limit: 500 })).log.length;
  for (let i = 0; i < 20; i++) await call('x'.repeat(5000), {}, other);
  ck('strangers cannot fill the log', (await call('get_log', { limit: 500 })).log.length === before);
  await call('x'.repeat(5000), {}, thuon);
  ck('logged names are short', (await call('get_log', { limit: 1 })).log[0].op.length <= 40);
  const start = (await call('get_log', { limit: 500 })).log.length;
  await Promise.all(Array.from({ length: 20 }, () => call('allow_site', { origin: 'https://jobs.example.com' })));
  ck('overlapping calls are all logged', (await call('get_log', { limit: 500 })).log.length === start + 20);
  await call('set_paused', { paused: true });
  const peek = await call('status', { tabId: 99 }, thuon);
  ck('a page cannot pick a tab or read an unallowed title', peek.title === undefined && peek.tabId === undefined && !JSON.stringify(peek).includes('Secret'), JSON.stringify(peek));
  ck('the Agent page can pick a tab', (await call('status', { tabId: 99 })).title === 'Secret');
  tabsPresent = false;
  const noTab = await call('status', {});
  ck('status still reports the pause with no web tab', noTab.ok === false && noTab.paused === true, JSON.stringify(noTab));
  tabsPresent = true;
  await call('set_paused', { paused: false });
  sent = [];
  await call('snapshot', {}, thuon);
  ck('the page is told which site was approved', sent.some((m) => m.op === 'snapshot' && m.origin === 'https://jobs.example.com'), JSON.stringify(sent));

  // The log is a bounded ring buffer.
  for (let i = 0; i < 520; i++) await call('snapshot');
  log = (await call('get_log', { limit: 1000 })).log;
  ck('log is capped at 500', log.length === 500, String(log.length));

  console.log(`tab_haven agent: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
