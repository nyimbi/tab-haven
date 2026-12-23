'use strict';

// Explain this video: the service-worker half. Secrets, the Gemini call, the lookups,
// and the cache. The parsing and matching live in video-links.js.
const VIDEO_KEY = 'thGeminiKey';
const VIDEO_MODEL = 'thGeminiModel';
const GITHUB_KEY = 'thGithubToken';
const VIDEO_TTL = 30 * TH.DAY;

async function videoSecrets() {
  const s = await chrome.storage.local.get([VIDEO_KEY, VIDEO_MODEL, GITHUB_KEY]);
  return { key: s[VIDEO_KEY] || '', model: s[VIDEO_MODEL] || '', ghToken: s[GITHUB_KEY] || '' };
}

async function videoPermission() {
  return chrome.permissions.contains({ origins: TH.VIDEO_ORIGINS }).catch(() => false);
}

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (json && json.error && json.error.message) || 'HTTP ' + res.status;
    throw Object.assign(new Error(message), { status: res.status, json });
  }
  return json;
}

// One request; a model that rejects the schema fields gets one retry in the older shape.
async function askGemini(req, key) {
  const post = (body) => fetchJson(req.url + '?key=' + encodeURIComponent(key), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const from = (e) => (e && e.json ? TH.readGemini(e.json) : { error: 'network', message: String((e && e.message) || e) });
  try {
    return TH.readGemini(await post(req.body));
  } catch (e) {
    const first = from(e);
    if (first.error !== 'request') return first;
    try {
      return TH.readGemini(await post(req.retryBody));
    } catch (e2) {
      return from(e2);
    }
  }
}

async function videoExplain(m) {
  const id = TH.videoId(m && m.url);
  if (!id) return { error: 'not-video' };
  const { key, model, ghToken } = await videoSecrets();
  if (!key) return { error: 'no-key' };
  if (!model) return { error: 'no-model' };
  if (!(await videoPermission())) return { error: 'no-permission' };
  const cached = await DB.get('videos', id).catch(() => null);
  if (cached && !m.force && Date.now() - cached.at < VIDEO_TTL) {
    return { items: cached.items, at: cached.at, model: cached.model, cached: true };
  }
  const out = await askGemini(TH.videoRequest({ model, id, title: m.title || '' }), key);
  if (out.error) return { error: out.error, message: out.message || '', status: out.code || 0 };
  const items = TH.parseItems(out.text);
  if (!items.length) return { error: 'empty' };
  const headers = ghToken ? { authorization: 'Bearer ' + ghToken } : {};
  const rows = await TH.resolveAll(items, {
    hf: (url) => fetchJson(url),
    gh: (url) => fetchJson(url, { headers }),
  });
  const rec = { key: id, at: Date.now(), model, items: rows };
  await DB.put('videos', rec);
  return { items: rows, at: rec.at, model, cached: false };
}

// Runs in the page's own world: reads the captions track the player advertises, else opens the
// page's own transcript panel. Self-contained, because it is serialised and injected.
async function grabTranscript() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const stamp = (ms) => {
    const s = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  try {
    const player = window.ytInitialPlayerResponse || {};
    const tracks = (((player.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks) || [];
    const url = tracks[0] && tracks[0].baseUrl;
    if (url) {
      const res = await fetch(url + '&fmt=json3', { credentials: 'omit' });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const lines = (((data || {}).events) || []).map((e) => ({
          t: stamp(e.tStartMs),
          text: clean((e.segs || []).map((s) => s.utf8 || '').join('')),
        })).filter((l) => l.text);
        if (lines.length) return { segments: lines, via: 'captions' };
      }
    }
  } catch (e) {
    // The panel below is the second attempt.
  }
  const panel = () => Array.from(document.querySelectorAll('ytd-transcript-segment-renderer')).map((el) => ({
    t: clean((el.querySelector('.segment-timestamp') || {}).textContent),
    text: clean((el.querySelector('.segment-text') || {}).textContent),
  })).filter((s) => s.text);
  let segments = panel();
  if (!segments.length) {
    const expander = document.querySelector('tp-yt-paper-button#expand');
    if (expander) expander.click();
    await sleep(300);
    const opener = Array.from(document.querySelectorAll('button, tp-yt-paper-button'))
      .find((b) => /transcript/i.test(b.getAttribute('aria-label') || '') || /^(show )?transcript$/i.test(clean(b.textContent)));
    if (!opener) return { error: 'no-transcript' };
    opener.click();
    for (let i = 0; i < 24 && !segments.length; i += 1) {
      await sleep(250);
      segments = panel();
    }
  }
  return segments.length ? { segments, via: 'panel' } : { error: 'no-transcript' };
}

async function extractTranscript(tabId) {
  if (!(await chrome.permissions.contains({ origins: ['https://www.youtube.com/*'] }).catch(() => false))) {
    return { error: 'no-youtube-permission' };
  }
  try {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: grabTranscript });
    const out = frame && frame.result;
    return out && out.segments && out.segments.length ? out : { error: (out && out.error) || 'no-transcript' };
  } catch (e) {
    return { error: 'no-transcript' };
  }
}

// A transcript when the page has one, else a Gemini summary of the video, written to Downloads.
async function videoSave(m) {
  const tabId = m && Number.isInteger(m.tabId) ? m.tabId : ((await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0] || {}).id;
  if (!Number.isInteger(tabId)) return { error: 'no-tab' };
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (e) { return { error: 'no-tab' }; }
  const id = TH.videoId(tab.url);
  if (!id) return { error: 'not-video' };
  const got = await extractTranscript(tabId);
  const segments = got.segments || null;
  let summary = '';
  let via = segments ? 'transcript' : '';
  if (!segments) {
    const { key, model } = await videoSecrets();
    if (!key || !model) return { error: got.error || 'no-transcript' };
    if (!(await videoPermission())) return { error: 'no-permission' };
    const out = await askGemini(TH.summaryRequest({ model, id, title: tab.title || '' }), key);
    if (out.error) return { error: out.error, message: out.message || '' };
    summary = out.text || '';
    via = 'summary';
  }
  const file = 'tab-haven/video/' + TH.fileStamp(new Date()) + '-' + id + '-' + TH.safeName(tab.title || 'video', 40) + '.md';
  try {
    await downloadText(file, TH.notesMarkdown({ title: tab.title || 'Video', url: tab.url, at: Date.now(), segments, summary }));
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
  return { ok: true, file, via, lines: segments ? segments.length : 0 };
}

async function videoGet(m) {
  const id = TH.videoId(m && m.url);
  if (!id) return { error: 'not-video' };
  const rec = await DB.get('videos', id).catch(() => null);
  return rec ? { items: rec.items, at: rec.at, model: rec.model, cached: true, stale: Date.now() - rec.at >= VIDEO_TTL } : { items: null };
}

// The models this key can use for a video answer, so no model name is hardcoded.
async function videoModels() {
  const { key } = await videoSecrets();
  if (!key) return { error: 'no-key' };
  if (!(await videoPermission())) return { error: 'no-permission' };
  const out = [];
  let pageToken = '';
  try {
    for (let page = 0; page < 3; page += 1) {
      const url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=' + encodeURIComponent(key) +
        (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
      const json = await fetchJson(url);
      for (const m of json.models || []) {
        const name = String(m.name || '').replace(/^models\//, '');
        if (!name || /embedding|aqa|imagen|veo/i.test(name)) continue;
        if (!(m.supportedGenerationMethods || []).includes('generateContent')) continue;
        out.push({ id: name, label: String(m.displayName || name) });
      }
      pageToken = json.nextPageToken || '';
      if (!pageToken) break;
    }
    return { models: out.sort((a, b) => a.id.localeCompare(b.id)) };
  } catch (e) {
    const mapped = e && e.json ? TH.readGemini(e.json) : { error: 'network', message: String(e.message || e) };
    return { error: mapped.error, message: mapped.message || '' };
  }
}

Object.assign(FEATURES, { videoExplain, videoGet, videoModels, videoSave });
