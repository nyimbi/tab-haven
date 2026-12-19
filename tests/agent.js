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
const activeTab = { id: 7, url: 'https://jobs.example.com/list', title: 'Jobs' };
let listener = null;
let sent = [];

const chrome = {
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
    query: async () => [activeTab],
    sendMessage: async (id, msg) => {
      sent.push(msg);
      if (msg.op === 'ping') return { ok: true };
      if (msg.op === 'act') return { ok: true, action: msg.action, ref: msg.ref };
      return { ok: true, snapshot: { url: activeTab.url, title: activeTab.title, elements: [] } };
    }
  },
  scripting: { executeScript: async () => {} },
  runtime: { onMessage: { addListener: (fn) => { listener = fn; } } }
};

const ctx = { chrome, URL, console, Date, JSON, Promise, setTimeout, String, Boolean, Object, Array };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'agent.js'), 'utf8'), ctx);

function call(op, params = {}) {
  return new Promise((resolve) => {
    listener({ type: 'TH_AGENT_CALL', op, params }, {}, resolve);
  });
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

  // The log is a bounded ring buffer.
  for (let i = 0; i < 520; i++) await call('snapshot');
  log = (await call('get_log', { limit: 1000 })).log;
  ck('log is capped at 500', log.length === 500, String(log.length));

  console.log(`tab_haven agent: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
