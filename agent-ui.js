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

async function refresh() {
  const status = await send('status');
  if (status && status.ok) {
    badge($('origin'), status.origin || 'not a web page', status.origin ? 'yes' : 'no');
    const state = status.allowed ? 'allowed' : (status.reason || 'not allowed');
    badge($('state'), state, status.allowed ? 'yes' : 'no');
    $('title').textContent = status.title || '';
    $('paused').checked = Boolean(status.paused);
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
    li.innerHTML = `<code>${origin}</code> <span class="muted">(approved ${new Date(sites[origin].approvedAt).toLocaleString()})</span>`;
    ul.appendChild(li);
  }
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

$('allow').addEventListener('click', async () => {
  const status = await send('status');
  if (!status || !status.ok || !status.origin) return;
  const origin = status.origin;
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) return;
  await send('allow_site', { origin });
  refresh();
});

$('revoke').addEventListener('click', async () => {
  const status = await send('status');
  if (!status || !status.ok || !status.origin) return;
  await send('revoke_site', { origin: status.origin });
  refresh();
});

$('paused').addEventListener('change', async (event) => {
  await send('set_paused', { paused: event.target.checked });
  refresh();
});

$('refresh').addEventListener('click', refresh);
refresh();
