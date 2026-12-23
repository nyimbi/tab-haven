'use strict';

// Explain this video: the parts that touch no network.
// A video id from a page URL, the model's reply into items, an API answer into a
// repository choice, and the request the service worker sends. Pure, so it is tested
// in node without a browser.
(function (root) {
  const TH = root.TH || (root.TH = {});

  const VIDEO_ORIGINS = [
    'https://generativelanguage.googleapis.com/*',
    'https://huggingface.co/*',
    'https://api.github.com/*',
  ];
  const KINDS = ['model', 'repo', 'dataset', 'tool'];
  const MAX_ITEMS = 25;

  // The 11-character id behind every YouTube page shape.
  function videoId(raw) {
    const u = TH.parseUrl(raw);
    if (!u) return '';
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
    }
    if (!/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return '';
    if (u.pathname === '/watch') {
      const v = u.searchParams.get('v') || '';
      return /^[A-Za-z0-9_-]{11}$/.test(v) ? v : '';
    }
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
    return m ? m[1] : '';
  }

  // The first JSON object in a reply, fenced or not. The model is asked for bare JSON,
  // but a chatty one still sometimes wraps it.
  function jsonIn(reply) {
    const text = String(reply || '');
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fence ? fence[1] : text;
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(body.slice(start, end + 1));
    } catch (e) {
      return null;
    }
  }

  const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
  // Prose that keeps its paragraphs and bullets, unlike a one-line label.
  const tidy = (s, max) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

  // The model's reply as a list of items: valid fields only, duplicates dropped.
  function parseItems(reply) {
    const parsed = typeof reply === 'string' ? jsonIn(reply) : reply;
    const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.items) ? parsed.items : [];
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const name = clean(raw.name, 80);
      const key = normName(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        name,
        kind: KINDS.includes(raw.kind) ? raw.kind : 'tool',
        description: clean(raw.description, 300),
        quote: clean(raw.quote, 200),
      });
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  }

  const nameTokens = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const normName = (s) => nameTokens(s).join(' ');

  // What Hugging Face and GitHub return, in one shape: id, url, last segment, popularity.
  const hfRows = (json) => (Array.isArray(json) ? json : []).filter((r) => r && typeof r.modelId === 'string').map((r) => ({
    id: r.modelId,
    url: 'https://huggingface.co/' + r.modelId,
    segment: r.modelId.split('/').pop(),
    heat: Number(r.downloads) || 0,
    archived: false,
  }));
  const ghRows = (json) => ((json && Array.isArray(json.items)) ? json.items : []).filter((r) => r && typeof r.full_name === 'string').map((r) => ({
    id: r.full_name,
    url: r.html_url,
    segment: r.full_name.split('/').pop(),
    heat: Number(r.stargazers_count) || 0,
    archived: !!r.archived,
  }));

  // The best row for a name, or nothing. Exact wins; then a token-prefix match, so
  // "Gemma 3 27B" finds gemma-3-27b-it; then the same words in any order. A tie at the
  // winning score is reported, because "Gemma 3" alone names a dozen repositories.
  function pickCandidate(name, rows) {
    const q = nameTokens(name);
    const qs = q.join(' ');
    if (qs.length < 3 || !rows.length) return null;
    const scored = [];
    for (const row of rows) {
      const t = nameTokens(row.segment);
      const full = nameTokens(row.id);
      let score = 0;
      if (t.join(' ') === qs || full.join(' ') === qs) score = 3;
      else if (t.length >= q.length && q.every((w, i) => t[i] === w)) score = 2.5;
      else if (q.every((w) => t.includes(w))) score = 2;
      else if (t.length && t.every((w) => q.includes(w))) score = 2;
      if (score) scored.push({ ...row, score });
    }
    if (!scored.length) return null;
    scored.sort((a, b) => b.score - a.score || b.heat - a.heat || a.id.length - b.id.length);
    const tie = scored.length > 1 && scored[1].score === scored[0].score;
    return { id: scored[0].id, url: scored[0].url, score: scored[0].score, tie, archived: scored[0].archived };
  }

  // One row per project. Same name and the same repository merge; same name but
  // different repositories stay apart, each marked similar.
  function mergeItems(items) {
    const out = [];
    const byKey = new Map();
    for (const item of items) {
      const key = normName(item.name);
      const prev = byKey.get(key);
      const clash = !!prev && ((prev.hf && item.hf && prev.hf.id !== item.hf.id) || (prev.gh && item.gh && prev.gh.id !== item.gh.id));
      if (!prev || clash) {
        const row = { ...item };
        out.push(row);
        if (clash) {
          prev.similar = true;
          row.similar = true;
        } else {
          byKey.set(key, row);
        }
      } else {
        prev.hf = prev.hf || item.hf;
        prev.gh = prev.gh || item.gh;
        prev.guess = prev.guess || item.guess;
      }
    }
    return out;
  }

  function itemsMarkdown(items, title) {
    const one = (it) => {
      const links = [it.hf && '[' + it.hf.id + '](' + it.hf.url + ')', it.gh && '[' + it.gh.id + '](' + it.gh.url + ')'].filter(Boolean);
      return '- **' + it.name + '**' + (links.length ? ' ' + links.join(' ') : ' (no repository found)') +
        (it.description ? ': ' + clean(it.description, 300) : '');
    };
    return (title ? '# ' + clean(title, 120) + '\n\n' : '') + (items.length ? items.map(one).join('\n') : 'Nothing found.');
  }

  // The Gemini call: the video by URL, the schema for the answer, and the prompt.
  function videoRequest(opts) {
    const { model, id, title = '' } = opts;
    const prompt = 'This video is an AI news item. The page title is ' + JSON.stringify(clean(title, 160)) + '.\n' +
      'List every AI model, repository, dataset or tool the video names, using the name as it is spoken or shown on screen. ' +
      'Give each one a short, factual description of what the video says about it, not what you remember. ' +
      'Do not include generic words such as "transformer", "GPU" or "the model". At most 25 items.';
    const schema = {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              kind: { type: 'string', enum: KINDS },
              description: { type: 'string' },
              quote: { type: 'string' },
            },
            required: ['name', 'kind', 'description'],
          },
        },
      },
      required: ['items'],
    };
    return {
      method: 'POST',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
      body: {
        contents: [{ parts: [{ file_data: { file_uri: 'https://www.youtube.com/watch?v=' + id } }, { text: prompt }] }],
        generationConfig: {
          response_mime_type: 'application/json',
          responseJsonSchema: schema,
          media_resolution: 'MEDIA_RESOLUTION_LOW',
        },
      },
      // Older models take the OpenAPI subset under another name and do not know media_resolution.
      retryBody: {
        contents: [{ parts: [{ file_data: { file_uri: 'https://www.youtube.com/watch?v=' + id } }, { text: prompt }] }],
        generationConfig: { response_mime_type: 'application/json', response_schema: schema },
      },
    };
  }

  // A name that is safe as a single path segment, with no separators or leading dots.
  const safeName = (s, max = 60) => String(s || '').normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^[-.]+|-+$/g, '').slice(0, max) || 'file';

  // A stamp for folder and file names: 2026-12-23-1430, local time.
  function fileStamp(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const two = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
  }

  // A summary request: prose, no schema, the same video by URL.
  function summaryRequest(opts) {
    const { model, id, title = '' } = opts;
    const prompt = 'This video is an AI news item. The page title is ' + JSON.stringify(clean(title, 160)) + '.\n' +
      'Summarise it in about 250 words, then list its main claims as short bullets. Say only what the video says.';
    const contents = [{ parts: [{ file_data: { file_uri: 'https://www.youtube.com/watch?v=' + id } }, { text: prompt }] }];
    return {
      method: 'POST',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
      body: { contents, generationConfig: { media_resolution: 'MEDIA_RESOLUTION_LOW' } },
      retryBody: { contents },
    };
  }

  // The saved notes for a video: where it came from, what Gemini said, what was actually said.
  function notesMarkdown({ title, url, at, segments, summary }) {
    const lines = ['# ' + clean(title, 160), '', 'Source: <' + String(url || '').replace(/>/g, '%3E') + '>',
      'Saved: ' + new Date(at || Date.now()).toISOString().slice(0, 10), ''];
    if (summary) lines.push('## Summary (Gemini\'s summary, not a transcript)', '', tidy(summary, 8000), '');
    if (segments && segments.length) {
      lines.push('## Transcript', '');
      for (const s of segments) lines.push('- ' + (s.t ? '**' + clean(s.t, 20) + '** ' : '') + clean(s.text, 2000));
      lines.push('');
    }
    return lines.join('\n');
  }

  // What the API said, as text or as a code the view can explain.
  function readGemini(json) {
    if (!json || typeof json !== 'object') return { error: 'empty' };
    if (json.error) {
      const code = Number(json.error.code) || 0;
      const message = String(json.error.message || '');
      const reasons = (Array.isArray(json.error.details) ? json.error.details : []).map((d) => d && d.reason).filter(Boolean).join(' ');
      // Google reports a bad, revoked or disabled key as a 400, not a 401.
      const keyProblem = /API_KEY_INVALID|SERVICE_DISABLED|api[ _-]?key (?:is )?(?:not valid|expired|invalid)/i.test(message + ' ' + reasons);
      const kind = keyProblem && (code === 400 || code === 403) ? 'key' :
        code === 401 || code === 403 ? 'key' : code === 404 ? 'model' : code === 429 ? 'quota' :
          code >= 500 ? 'google' : code === 400 ? 'request' : 'unknown';
      return { error: kind, message: clean(message, 300), code };
    }
    if (json.promptFeedback && json.promptFeedback.blockReason) return { error: 'blocked' };
    const parts = ((json.candidates || [])[0] || {}).content || {};
    const text = (parts.parts || []).map((p) => p.text || '').join('');
    return text ? { text } : { error: 'empty' };
  }

  // Look each name up, with a budget: names, GitHub searches, and a gap between calls.
  // A fetcher takes a full URL and resolves with parsed JSON, or rejects with .status.
  async function resolveAll(items, deps) {
    const { hf, gh, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxNames = 12, maxGh = 6, gap = 150 } = deps;
    let names = 0;
    let ghLeft = maxGh;
    const rows = [];
    for (const item of items) {
      if (names >= maxNames) {
        rows.push({ ...item });
        continue;
      }
      names += 1;
      const row = { ...item };
      try {
        const found = pickCandidate(item.name, hfRows(await hf('https://huggingface.co/api/models?search=' + encodeURIComponent(item.name) + '&limit=8')));
        if (found) {
          row.hf = { id: found.id, url: found.url };
          row.guess = !!found.tie;
        }
      } catch (e) {
        // Hugging Face down or slow: the row stays unresolved.
      }
      if (ghLeft > 0) {
        ghLeft -= 1;
        try {
          const hit = pickCandidate(item.name, ghRows(await gh('https://api.github.com/search/repositories?q=' + encodeURIComponent(item.name) + '+in:name&sort=stars&per_page=5')));
          if (hit) {
            row.gh = { id: hit.id, url: hit.url };
            row.guess = !!row.guess || !!hit.tie;
          }
        } catch (e) {
          if (e && (e.status === 403 || e.status === 429)) ghLeft = 0;
        }
      }
      rows.push(row);
      await sleep(gap);
    }
    return mergeItems(rows);
  }

  Object.assign(TH, {
    VIDEO_ORIGINS, KINDS, MAX_ITEMS, videoId, jsonIn, parseItems, nameTokens, normName,
    hfRows, ghRows, pickCandidate, mergeItems, itemsMarkdown, videoRequest, readGemini, resolveAll,
    safeName, fileStamp, summaryRequest, notesMarkdown,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
