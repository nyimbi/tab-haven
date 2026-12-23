'use strict';

// UI for agent.html: allow/revoke sites, pause, and read the action log.
// Host permission requests must happen in a click handler (Chrome rule).

const $ = (id) => document.getElementById(id);

function send(op, params = {}) {
  return chrome.runtime.sendMessage({ type: 'TH_AGENT_CALL', op, params });
}

function badge(el, text, cls) {
  el.textContent = text;
  el.className = `agent-badge ${cls || ''}`;
}

function shortTime(ms) {
  return new Date(ms).toLocaleTimeString();
}

// The web tab the owner was on last; this page is itself the active tab.
let current = '';

async function lastWebTab() {
  const tabs = (await chrome.tabs.query({})).filter((t) => /^https?:/.test(t.url || ''));
  return tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
}

async function refresh() {
  const tab = await lastWebTab();
  // Ask even without a web tab: the pause switch belongs to the owner, not to any page.
  const status = await send('status', tab ? { tabId: tab.id } : {});
  current = (status && status.origin) || '';
  $('paused').checked = Boolean(status && status.paused);
  if (status && status.ok) {
    badge($('origin'), status.origin || 'not a web page', status.origin ? 'yes' : 'no');
    const state = status.allowed ? 'allowed' : (status.reason || 'not allowed');
    badge($('state'), state, status.allowed ? 'yes' : 'no');
    $('title').textContent = status.title || '';
  }
  const sitesRes = await send('list_sites');
  const sites = (sitesRes && sitesRes.sites) || {};
  const ul = $('sites');
  ul.innerHTML = '';
  const origins = Object.keys(sites);
  if (!origins.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No site is allowed yet.';
    ul.appendChild(li);
  }
  for (const origin of origins) {
    const li = document.createElement('li');
    const name = document.createElement('code');
    name.textContent = origin;
    const when = document.createElement('span');
    when.className = 'muted';
    when.textContent = ` (approved ${new Date(sites[origin].approvedAt).toLocaleString()})`;
    li.append(name, when);
    ul.appendChild(li);
  }
  const trusted = await send('get_origins');
  if (document.activeElement !== $('origins')) $('origins').value = ((trusted && trusted.origins) || []).join(' ');
  const logRes = await send('get_log', { limit: 50 });
  const tbody = $('log');
  tbody.innerHTML = '';
  for (const row of (logRes && logRes.log) || []) {
    const tr = document.createElement('tr');
    for (const value of [shortTime(row.at), row.origin || '', row.op || '',
      row.action || row.ref || '', row.outcome || '', row.error || '']) {
      const td = document.createElement('td');
      td.textContent = String(value);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

// permissions.request must be the first thing a click does, so the origin is already known.
$('allow').addEventListener('click', async () => {
  const origin = current;
  if (!origin) return;
  if (!(await chrome.permissions.request({ origins: [`${origin}/*`] }))) return;
  await send('allow_site', { origin });
  refresh();
});

$('revoke').addEventListener('click', async () => {
  if (!current) return;
  await send('revoke_site', { origin: current });
  refresh();
});

$('origins').addEventListener('change', async (event) => {
  const r = await send('set_origins', { origins: event.target.value.split(/[\s,]+/).filter(Boolean) });
  if (r && !r.ok) alert(r.error);
  event.target.blur();
  refresh();
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

$('paused').addEventListener('change', async (event) => {
  await send('set_paused', { paused: event.target.checked });
  refresh();
});

$('refresh').addEventListener('click', refresh);
refresh();
