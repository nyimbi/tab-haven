'use strict';

// Drives tools/publish.js against a real local HTTP server standing in for Google.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { run } = require('../tools/publish.js');

let pass = 0;
let fail = 0;
const ck = (label, cond, extra) => {
  if (cond) pass++;
  else { fail++; console.log('  FAIL ' + label + (extra ? ' :: ' + extra : '')); }
};

const revision = (version, state) => ({ state, distributionChannels: [{ crxVersion: version, deployPercentage: 100 }] });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-publish-'));
  const zip = path.join(dir, 'x.zip');
  fs.writeFileSync(zip, 'zipbytes');
  let calls = [];
  let replies = {};
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const action = req.url === '/token' ? 'token' : req.url.split(':').pop();
      calls.push({ action, method: req.method, url: req.url, body, auth: req.headers.authorization });
      const queued = replies[action];
      const reply = (Array.isArray(queued) ? queued.shift() : queued) || {};
      res.writeHead(reply.http || 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body || reply));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const env = { CWS_PUBLISHER_ID: 'pub', CWS_ITEM_ID: 'a'.repeat(32), CWS_CLIENT_ID: 'id', CWS_CLIENT_SECRET: 'hush-secret', CWS_REFRESH_TOKEN: 'hush-refresh' };
  let version = '1.2.0';
  let gated = 0;

  async function go(argv, extra = {}, answers = {}) {
    calls = [];
    replies = { token: { access_token: 'tok' }, fetchStatus: { publishedItemRevisionStatus: revision('1.1.0', 'PUBLISHED') }, upload: { uploadState: 'SUCCEEDED' }, publish: { state: 'PENDING_REVIEW' }, ...answers };
    const out = [];
    let error = '';
    try {
      await run(argv, { env, configFile: path.join(dir, 'none.json'), api: base, tokenUrl: base + '/token', log: (s) => out.push(s), wait: async () => {},
        confirm: async () => false, local: { version: () => version, gate: () => { gated++; }, build: () => zip }, ...extra });
    } catch (e) {
      error = e.message;
    }
    return { out: out.join('\n'), error, actions: calls.map((c) => c.action).join() };
  }

  let r = await go([]);
  ck('status reads only', r.actions === 'token,fetchStatus' && r.out.includes('Published: 1.1.0 (PUBLISHED)'), r.actions + r.error);
  ck('token is sent', calls[1].auth === 'Bearer tok' && calls[1].url === '/v2/publishers/pub/items/' + env.CWS_ITEM_ID + ':fetchStatus', calls[1].url);

  r = await go(['publish']);
  ck('publish without a yes changes nothing', r.actions === 'token,fetchStatus' && r.error.includes('Nothing was changed'), r.actions + r.error);
  r = await go(['publish', '--dry-run', '--yes']);
  ck('dry run changes nothing', r.actions === 'token,fetchStatus' && r.out.includes('Dry run'), r.actions + r.error);
  r = await go(['publish', '--dryrun', '--yes']);
  ck('mistyped flag is refused', r.actions === '' && r.error.includes('Unknown'), r.actions);

  gated = 0;
  r = await go(['publish', '--yes']);
  ck('publish uploads then submits', r.actions === 'token,fetchStatus,upload,publish' && !r.error && gated === 1, r.actions + r.error);
  ck('upload sends the zip', calls[2].body === 'zipbytes' && calls[2].url.startsWith('/upload/v2/'), calls[2].url);
  ck('default publish type', JSON.parse(calls[3].body).publishType === 'DEFAULT_PUBLISH', calls[3].body);
  r = await go(['publish', '--yes', '--staged']);
  ck('staged publish type', JSON.parse(calls[3].body).publishType === 'STAGED_PUBLISH', calls[3].body);

  r = await go(['publish', '--yes'], {}, { upload: { uploadState: 'IN_PROGRESS' }, fetchStatus: [{}, { lastAsyncUploadState: 'IN_PROGRESS' }, { lastAsyncUploadState: 'SUCCEEDED' }] });
  ck('waits for a slow upload', r.actions === 'token,fetchStatus,upload,fetchStatus,fetchStatus,publish', r.actions + r.error);
  r = await go(['publish', '--yes'], {}, { upload: { uploadState: 'FAILED' } });
  ck('failed upload is not submitted', !r.actions.includes('publish') && r.error.includes('FAILED'), r.actions + r.error);
  r = await go(['publish', '--yes'], {}, { publish: { http: 400, body: { error: { message: 'no screenshots' } } } });
  ck('failed submit says what next', r.error.includes('no screenshots') && r.error.includes('run submit'), r.error);

  version = '1.1.0';
  r = await go(['publish', '--yes']);
  ck('same version is refused', r.actions === 'token,fetchStatus' && r.error.includes('Raise the version'), r.error);
  version = '1.2.0';
  r = await go(['publish', '--yes'], {}, { fetchStatus: { submittedItemRevisionStatus: revision('1.1.5', 'PENDING_REVIEW') } });
  ck('pending review blocks upload', r.actions === 'token,fetchStatus' && r.error.includes('cancel'), r.error);
  r = await go(['publish', '--yes'], { local: { version: () => version, gate: () => { throw new Error('Tests failed.'); }, build: () => zip } });
  ck('failed gate blocks upload', !r.actions.includes('upload') && r.error.includes('Tests failed'), r.error);

  r = await go(['submit', '--yes']);
  ck('submit does not upload', r.actions === 'token,fetchStatus,publish', r.actions + r.error);
  r = await go(['cancel'], { confirm: async () => true });
  ck('cancel after confirmation', r.actions === 'token,fetchStatus,cancelSubmission', r.actions + r.error);

  r = await go([], {}, { token: { http: 400, body: { error: 'invalid_grant', error_description: 'expired' } } });
  ck('token failure is explained without secrets', r.error.includes('invalid_grant: expired') && !r.error.includes('hush'), r.error);
  r = await go([], { env: {} });
  ck('missing settings are named', r.actions === '' && r.error.includes('CWS_PUBLISHER_ID'), r.error);

  const file = path.join(dir, 'conf', 'webstore.json');
  r = await go(['init'], { configFile: file });
  ck('init writes a private file', !r.error && (fs.statSync(file).mode & 0o777) === 0o600, r.error);
  fs.writeFileSync(file, JSON.stringify(env));
  r = await go([], { env: {}, configFile: file });
  ck('settings come from the file', r.actions === 'token,fetchStatus', r.error);
  fs.writeFileSync(file, '{"CWS_CLIENT_SECRET": hush-secret}');
  r = await go([], { env: {}, configFile: file });
  ck('bad file does not echo secrets', r.error.includes('not valid JSON') && !r.error.includes('hush'), r.error);
  fs.chmodSync(file, 0o644);
  r = await go([], { env: {}, configFile: file });
  ck('readable file is refused', r.error.includes('chmod 600'), r.error);

  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('tab_haven publish: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
