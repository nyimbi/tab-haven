'use strict';

// Updates the Chrome Web Store item through the Web Store API (v2). The API cannot create
// an item, so the first version goes in by hand through the developer dashboard.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(os.homedir(), '.config', 'tab-haven', 'webstore.json');
const API = 'https://chromewebstore.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const KEYS = ['CWS_PUBLISHER_ID', 'CWS_ITEM_ID', 'CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_ACCESS_TOKEN'];

const USAGE = `Usage: npm run store -- <command> [options]

  status    Show what is published and what is waiting (default)
  publish   Test, package, upload and submit the version in manifest.json
  submit    Submit an already uploaded package, or release a staged one
  cancel    Withdraw the submission that is under review
  init      Create an empty credentials file at ${CONFIG}

  --dry-run   publish: run every check and build the zip, but change nothing
  --staged    publish, submit: hold after approval until you run submit again
  --yes       Do not ask for confirmation`;

class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };

function loadConfig(env, file) {
  let saved = {};
  if (fs.existsSync(file)) {
    if (process.platform !== 'win32' && (fs.statSync(file).mode & 0o077)) refuse('Others can read ' + file + '. Run: chmod 600 ' + file);
    try {
      saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      refuse(file + ' is not valid JSON.'); // The parser's message would quote the secrets.
    }
  }
  const config = {};
  for (const key of KEYS) config[key] = env[key] || saved[key] || '';
  const needed = ['CWS_PUBLISHER_ID', 'CWS_ITEM_ID'].concat(config.CWS_ACCESS_TOKEN ? [] : ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN']);
  const missing = needed.filter((key) => !config[key]);
  if (missing.length) refuse('Missing ' + missing.join(', ') + '. Set them in the environment or in ' + file + ' (see the Web Store API guide: https://developer.chrome.com/docs/webstore/using-api).');
  if (!/^[a-p]{32}$/.test(config.CWS_ITEM_ID)) refuse('CWS_ITEM_ID should be the 32 letter extension ID from the dashboard.');
  return config;
}

function initConfig(file, log) {
  if (fs.existsSync(file)) refuse(file + ' already exists; leaving it alone.');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const blank = Object.fromEntries(KEYS.filter((k) => k !== 'CWS_ACCESS_TOKEN').map((k) => [k, '']));
  fs.writeFileSync(file, JSON.stringify(blank, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  log('Created ' + file + '. Fill it in, following https://developer.chrome.com/docs/webstore/using-api');
}

async function request(url, options) {
  const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(120000) });
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch (e) {
    if (res.ok) refuse('The store sent a reply that is not JSON.');
  }
  if (!res.ok) {
    const e = body.error || {};
    const detail = typeof e === 'string' ? [e, body.error_description].filter(Boolean).join(': ') :
      [e.message, e.details && JSON.stringify(e.details)].filter(Boolean).join(' ');
    refuse('HTTP ' + res.status + ' from ' + new URL(url).pathname + (detail ? ': ' + detail : ''));
  }
  return body;
}

async function accessToken(config, tokenUrl) {
  if (config.CWS_ACCESS_TOKEN) return config.CWS_ACCESS_TOKEN;
  const body = await request(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: config.CWS_CLIENT_ID, client_secret: config.CWS_CLIENT_SECRET, refresh_token: config.CWS_REFRESH_TOKEN })
  });
  if (!body.access_token) refuse('Google returned no access token.');
  return body.access_token;
}

async function connect(config, { api, tokenUrl }) {
  const authorization = 'Bearer ' + await accessToken(config, tokenUrl);
  const name = 'publishers/' + encodeURIComponent(config.CWS_PUBLISHER_ID) + '/items/' + config.CWS_ITEM_ID;
  const call = (method, url, body, type) => request(url, { method, body, headers: { authorization, ...(type ? { 'content-type': type } : {}) } });
  return {
    status: () => call('GET', api + '/v2/' + name + ':fetchStatus'),
    upload: (zip) => call('POST', api + '/upload/v2/' + name + ':upload', fs.readFileSync(zip), 'application/zip'),
    publish: (publishType) => call('POST', api + '/v2/' + name + ':publish', JSON.stringify({ publishType }), 'application/json'),
    cancel: () => call('POST', api + '/v2/' + name + ':cancelSubmission')
  };
}

const versions = (revision) => ((revision && revision.distributionChannels) || []).map((c) => c.crxVersion).filter(Boolean);

function describe(status) {
  const line = (label, r) => label + ': ' + (r ? (versions(r).join(', ') || 'unknown version') + ' (' + r.state + ')' : 'nothing');
  return [line('Published', status.publishedItemRevisionStatus), line('Submitted', status.submittedItemRevisionStatus)]
    .concat(status.lastAsyncUploadState ? 'Last upload: ' + status.lastAsyncUploadState : [])
    .concat(status.warned ? 'WARNING: the item has a policy warning. See the dashboard.' : [])
    .concat(status.takenDown ? 'WARNING: the item has been taken down. See the dashboard.' : [])
    .join('\n');
}

function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

// Reasons the store would reject this upload, or that make it unwise.
function checkUpload(version, status) {
  if (status.takenDown) refuse('The item has been taken down. Resolve that in the dashboard first.');
  const waiting = status.submittedItemRevisionStatus;
  if (waiting && ['PENDING_REVIEW', 'STAGED'].includes(waiting.state)) {
    refuse('Version ' + (versions(waiting).join(', ') || '?') + ' is ' + waiting.state + '. ' +
      (waiting.state === 'STAGED' ? 'Release it with submit, or cancel it.' : 'Wait for the review, or run cancel.'));
  }
  for (const old of [status.publishedItemRevisionStatus, waiting].flatMap(versions)) {
    if (!newer(version, old)) refuse('manifest.json says ' + version + ', which is not newer than ' + old + ' in the store. Raise the version.');
  }
}

async function uploadAndWait(store, zip, wait) {
  let state = (await store.upload(zip)).uploadState || '';
  for (let i = 0; state.includes('IN_PROGRESS') && i < 60; i++) {
    await wait(5000);
    state = (await store.status()).lastAsyncUploadState || '';
  }
  if (state.includes('IN_PROGRESS')) refuse('The upload is still processing. Check status later, then run submit.');
  if (state !== 'SUCCEEDED') refuse('The upload did not succeed (state: ' + (state || 'unknown') + '). See the dashboard.');
}

async function submit(store, publishType, log) {
  const result = await store.publish(publishType);
  for (const w of (result.warningInfo && result.warningInfo.warnings) || []) log('Warning: ' + w.reason + ' ' + w.description);
  if (['REJECTED', 'CANCELLED'].includes(result.state)) refuse('The store answered ' + result.state + '. See the dashboard.');
  log('Done. State: ' + (result.state || 'unknown'));
}

// The checks and build that touch this machine, kept apart so tests can replace them.
const local = {
  version: () => JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version,
  gate() {
    if (execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim()) refuse('There are uncommitted changes. Commit them so the upload matches a commit.');
    if (spawnSync(process.execPath, [path.join(ROOT, 'tests', 'run.js')], { cwd: ROOT, stdio: 'inherit' }).status !== 0) refuse('Tests failed.');
  },
  build: () => require('./package.js').build()
};

async function ask(question) {
  if (!process.stdin.isTTY) refuse('Not an interactive terminal. Add --yes to go ahead.');
  const io = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => io.question(question + ' Type yes to continue: ', resolve));
  io.close();
  return answer.trim() === 'yes';
}

async function run(argv, options = {}) {
  const o = { env: process.env, configFile: CONFIG, api: API, tokenUrl: TOKEN_URL, log: console.log, confirm: ask, local, wait: (ms) => new Promise((r) => setTimeout(r, ms)), ...options };
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const words = argv.filter((a) => !a.startsWith('--'));
  const command = words[0] || 'status';
  // A mistyped flag must not turn a rehearsal into a release.
  const allowed = { status: [], init: [], cancel: ['--yes'], submit: ['--yes', '--staged'], publish: ['--yes', '--staged', '--dry-run'] };
  if (flags.has('--help')) return o.log(USAGE);
  if (words.length > 1 || !Object.hasOwn(allowed, command) || [...flags].some((f) => !allowed[command].includes(f))) refuse('Unknown command or option.\n\n' + USAGE);
  if (command === 'init') return initConfig(o.configFile, o.log);

  const config = loadConfig(o.env, o.configFile);
  const confirmed = async (question) => flags.has('--yes') || await o.confirm(question) || refuse('Stopped. Nothing was changed.');
  const publishType = flags.has('--staged') ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH';
  const after = flags.has('--staged') ? 'It will wait for you after approval.' : 'It goes live once approved.';
  const store = await connect(config, o);
  const status = await store.status();
  o.log(describe(status));

  if (command === 'cancel') {
    await confirmed('Withdraw the submission under review?');
    await store.cancel();
    return o.log('Cancelled.');
  }
  if (command === 'submit') {
    await confirmed('Submit the uploaded package to the store? ' + after);
    return submit(store, publishType, o.log);
  }
  if (command === 'publish') {
    const version = o.local.version();
    checkUpload(version, status);
    o.local.gate();
    const zip = o.local.build();
    o.log('Built ' + zip);
    if (flags.has('--dry-run')) return o.log('Dry run: nothing was uploaded.');
    await confirmed('Upload ' + version + ' and submit it for review? ' + after);
    await uploadAndWait(store, zip, o.wait);
    o.log('Uploaded.');
    try {
      await submit(store, publishType, o.log);
    } catch (e) {
      e.message += '\nThe package is uploaded. Fix the problem, then run submit.';
      throw e;
    }
  }
}

module.exports = { run, newer, Refusal };
if (require.main === module) {
  run(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Refusal ? e.message : e);
    process.exitCode = 1;
  });
}
