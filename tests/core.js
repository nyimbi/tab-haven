'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ctx = { console, URL, atob };
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ['shared.js', 'core.js', 'insights.js', 'video-links.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);
const TH = ctx.TH;

let pass = 0;
let fail = 0;
const ck = (label, cond, extra) => {
  if (cond) pass++;
  else { fail++; console.log('  FAIL ' + label + (extra ? ' :: ' + extra : '')); }
};
const ids = (list) => list.map((t) => t.id).join();

(async () => {
  const D = TH.DAY;
  const now = 1000 * D;

  const same = (a, b) => TH.canonicalizeUrl(a) === TH.canonicalizeUrl(b);
  ck('mail threads are different pages', !same('https://m.com/#inbox/AAA', 'https://m.com/#inbox/BBB'));
  ck('hash routes are different pages', !same('https://a.com/#/one', 'https://a.com/#/two') && !same('https://a.com/#!x', 'https://a.com/#!y'));
  // An anchor cannot be told from a view's name (#inbox, #gid=1), so only text highlights are ignored.
  ck('views named by a fragment are different pages', !same('https://m.com/#inbox', 'https://m.com/#sent') && !same('https://s.com/d#gid=0', 'https://s.com/d#gid=1234'));
  ck('a text highlight or empty fragment is the same page', same('https://a.com/d#:~:text=x', 'https://a.com/d#') && same('https://a.com/d#top', 'https://a.com/d'));
  ck('pictures on private hosts are not fetched for a public page', !TH.mayFetchPicture('http://127.0.0.1/admin.png', 'https://a.com/') && !TH.mayFetchPicture('http://192.168.1.1/x.png', 'https://a.com/'));
  ck('public, same-site and local-page pictures are fetched', TH.mayFetchPicture('https://cdn.com/x.png', 'https://a.com/') &&
    TH.mayFetchPicture('http://10.0.0.1/x.png', 'http://10.0.0.1/page') && TH.mayFetchPicture('http://localhost:2/x.png', 'http://127.0.0.1:1/'));
  const rules = [{ match: 'text', pattern: 'PROD.', color: '#D93025' }, { match: 'regex', pattern: '^https://stag', color: '#188038' }, { match: 'regex', pattern: '(', color: '#000000' }];
  ck('the first matching rule colors an address', TH.colorFor('https://prod.a.com/', undefined, rules) === '#d93025' && TH.colorFor('https://staging.a.com/', undefined, rules) === '#188038' && TH.colorFor('https://a.com/', undefined, rules) === '');
  ck('a color picked on the tab beats rules, and no color stays none', TH.colorFor('https://prod.a.com/', '#123456', rules) === '#123456' && TH.colorFor('https://prod.a.com/', '', rules) === '');
  ck('only real colors are kept in rules', TH.sanitizeConfig({ colorRules: [{ pattern: 'a', color: 'red' }, { pattern: '', color: '#000000' }, ...rules] }).colorRules.length === 3);
  ck('favorite colors are cleaned and capped', JSON.stringify(TH.sanitizeConfig({ colorFavorites: ['#FF8800', 'red', '#123456', '#abcdef', '#000000', '#ffffff'] }).colorFavorites) === JSON.stringify(['#ff8800', '#123456', '#abcdef', '#000000']) &&
    TH.sanitizeConfig({}).colorFavorites.length === 4);
  const menuIds = TH.menuItems().map((i) => i.id);
  ck('both menus offer colors, custom and none', ['tab-color:#d93025', 'tab-color:custom', 'tab-color:none', 'color:#d93025', 'color:none'].every((i) => menuIds.includes(i)));
  const fam = [{ id: 1, windowId: 1, title: 'Work' }, { id: 2, windowId: 1, title: 'Fun' }, { id: 3, windowId: 1, title: 'Work / API' }, { id: 4, windowId: 2, title: 'Work / Docs' }, { id: 5, windowId: 1, title: 'Lost / X' }];
  ck('a family is the subgroups in the same window', ids(TH.family(fam, 1)) === '3' && ids(TH.family(fam, 3)) === '' && TH.parentTitle('a/b') === '' && TH.parentTitle(' / x') === '');
  ck('subgroups follow their parent, orphans stay put', ids(TH.familyOrder(fam)) === '1,3,2,4,5', ids(TH.familyOrder(fam)));
  ck('both menus can group the loose tabs', ['tab-ungrouped:site', 'tab-ungrouped:one', 'ungrouped:site', 'ungrouped:one'].every((i) => menuIds.includes(i)));
  const near = [{ id: 1, url: 'https://a.com/x', title: 'How otters price things - A Blog' }, { id: 2, url: 'https://b.com/y', title: 'How otters price things | Mirror' }, { id: 3, url: 'https://c.com/', title: 'Inbox' }, { id: 4, url: 'https://d.com/', title: 'Inbox' }];
  ck('near duplicates by title, short titles ignored', JSON.stringify(TH.nearDuplicates(near)) === '[[1,2]]', JSON.stringify(TH.nearDuplicates(near)));
  const words = Array.from({ length: 200 }, (_, i) => 'w' + i).join(' ');
  ck('near duplicates by saved text', TH.nearDuplicates([{ id: 1, url: 'https://a.com/1', title: 'a', text: words }, { id: 2, url: 'https://a.com/2', title: 'b', text: words + ' more' }]).length === 1);
  const fin = (url, title) => TH.finishedKind({ url, title: title || '' });
  ck('finished tabs are recognised', fin('https://www.google.com/search?q=a') === 'search results' && fin('https://x.zoom.us/j/1') === 'meeting link' && fin('https://x.com/login?n=1') === 'sign-in page' && fin('https://shop.com/o', 'Order confirmed') === 'receipt');
  ck('ordinary pages are not finished', fin('https://x.com/blog/logins-explained', 'Sign-in design') === '' && fin('chrome://settings') === '');
  ck('date buckets', TH.dateBucket(now, now) === 'Today' && TH.dateBucket(now - 3 * D, now) === 'This week' && TH.dateBucket(now - 30 * D, now) === 'Older');
  const many = [1, 2, 3, 4].map((id) => ({ id, windowId: 1, url: 'https://e.com/' + id, lastAccessed: id, active: id === 1, pinned: id === 2 }));
  ck('budget excess is the stalest, never active or pinned', ids(TH.excessTabs(many, 3)) === '3' && ids(TH.excessTabs(many, 1)) === '3,4' && TH.excessTabs(many, 9).length === 0);
  const came = { 'https://e.com/3': 'https://e.com/2', 'https://e.com/2': 'https://e.com/1', 'https://e.com/1': 'https://e.com/3' };
  ck('a trail follows grandchildren and survives a loop', TH.trails(many, came).length === 1 && TH.trails(many, came)[0].tabs.length === 3 && TH.trails(many, {}).length === 0);
  ck('a rule is suggested after three times', TH.suggestRules({ 'g.com': { Work: 3 }, 'h.com': { Work: 2 } }, []).length === 1 && TH.suggestRules({ 'g.com': { Work: 3 } }, [{ match: 'domain', pattern: 'g.com' }]).length === 0);
  ck('a shared page escapes titles and drops other schemes', !TH.shareHtml('<t>', [{ url: 'https://a.com/', title: '<img onerror=1>' }, { url: 'javascript:alert(1)', title: 'x' }]).match(/<img|javascript:|<t>/));
  ck('related words are cleaned', TH.relatedTerms('1. Otter, pricing\n- river otter, a').join('|') === 'otter|pricing|river otter');
  ck('merged results rank pages found twice', TH.mergeResults([[{ url: 'https://a.com/', score: 1 }], [{ url: 'https://b.com/', score: 1 }, { url: 'https://a.com/', score: 1 }]])[0].url === 'https://a.com/');
  ck('a model ranking is numbers to positions, in its order, out of range dropped', TH.parseRanking('4, 2, 2, 9', 5).join() === '3,1' && TH.parseRanking('NONE', 5).length === 0 && TH.parseRanking('', 5).length === 0);
  const three = ['a', 'b', 'c'].map((u) => ({ url: 'https://' + u + '.com/' }));
  ck('ranked pages come first, the rest keep their order', TH.reorder(three, [2, 0]).map((r) => r.url[8]).join('') === 'cab' && TH.reorder(three, []).map((r) => r.url[8]).join('') === 'abc');

  // ---- explain this video ----
  const vid = TH.videoId;
  ck('every YouTube page shape gives the same id',
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'https://youtu.be/dQw4w9WgXcQ?si=x', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ'].every((u) => vid(u) === 'dQw4w9WgXcQ'));
  ck('a channel, a search page or another site is not a video', !vid('https://www.youtube.com/@somechannel') && !vid('https://www.youtube.com/results?search_query=x') && !vid('https://example.com/watch?v=dQw4w9WgXcQ') && !vid('nonsense'));
  const listed = TH.parseItems('Here you go:\n```json\n{"items":[{"name":"Gemma 3 27B","kind":"model","description":"Open weights, 27B"},{"name":"gemma-3-27b","kind":"nonsense","description":"dupe"},{"name":"Ollama","kind":"tool","description":"Runs locally"}]}\n```');
  ck('items come out of a fenced reply, invalid kinds default and duplicates drop', listed.length === 2 && listed[0].name === 'Gemma 3 27B' && listed[1].kind === 'tool' && listed[0].kind === 'model');
  ck('a reply that is not JSON gives no items', TH.parseItems('I could not find any models.').length === 0 && TH.parseItems('').length === 0);
  const hf = (ids) => ids.map((id, i) => ({ modelId: id, downloads: (ids.length - i) * 100 }));
  ck('an exact name wins and a prefix name is found',
    TH.pickCandidate('gemma-3-27b-it', TH.hfRows(hf(['google/gemma-3-27b-it', 'x/gemma-3-27b-it-gguf']))).id === 'google/gemma-3-27b-it' &&
    TH.pickCandidate('Gemma 3 27B', TH.hfRows(hf(['x/other', 'google/gemma-3-27b-it']))).id === 'google/gemma-3-27b-it');
  ck('an ambiguous family name is flagged and a stranger name finds nothing',
    TH.pickCandidate('Gemma 3', TH.hfRows(hf(['google/gemma-3-27b-it', 'google/gemma-3-12b-it']))).tie === true &&
    TH.pickCandidate('Zebra Quantiser 9', TH.hfRows(hf(['google/gemma-3-27b-it']))) === null);
  ck('a name and its repository merge, two different repositories do not',
    TH.mergeItems([{ name: 'Ollama', hf: { id: 'a/ollama', url: 'u1' } }, { name: 'ollama', gh: { id: 'o/ollama', url: 'u2' } }]).length === 1 &&
    TH.mergeItems([{ name: 'Nano', hf: { id: 'a/nano', url: 'u1' } }, { name: 'Nano', hf: { id: 'b/nano', url: 'u2' } }]).filter((r) => r.similar).length === 2);
  ck('markdown links what was found and says when nothing was', TH.itemsMarkdown([{ name: 'Ollama', description: 'Runs locally', gh: { id: 'o/ollama', url: 'https://github.com/o/ollama' } }, { name: 'Gemma 3', description: '' }])
    .includes('[o/ollama](https://github.com/o/ollama)') && TH.itemsMarkdown([{ name: 'Gemma 3', description: '' }]).includes('(no repository found)'));
  const req = TH.videoRequest({ model: 'some-flash', id: 'dQw4w9WgXcQ', title: 'AI news' });
  ck('the request names the model, the video and the schema', req.url.endsWith('/models/some-flash:generateContent') && req.body.contents[0].parts[0].file_data.file_uri.endsWith('v=dQw4w9WgXcQ') && !!req.body.generationConfig.responseJsonSchema && !!req.retryBody.generationConfig.response_schema);
  ck('API errors become codes and a reply becomes text',
    TH.readGemini({ error: { code: 401, message: 'bad key' } }).error === 'key' && TH.readGemini({ error: { code: 429 } }).error === 'quota' &&
    TH.readGemini({ candidates: [{ content: { parts: [{ text: '{"items":[]}' }] } }] }).text === '{"items":[]}' && TH.readGemini({}).error === 'empty');
  ck('a 400 for a bad key reads as a key problem, not a video problem',
    TH.readGemini({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }).error === 'key');
  const calls = [];
  const resolved = await TH.resolveAll([{ name: 'Ollama', kind: 'tool', description: 'x' }, { name: 'Unknown Thing', kind: 'model', description: 'y' }], {
    sleep: async () => {},
    hf: async (u) => { calls.push(u); return u.includes('Ollama') ? hf(['ollama/ollama']) : []; },
    gh: async (u) => { calls.push(u); if (u.includes('Ollama')) return { items: [{ full_name: 'ollama/ollama', html_url: 'https://github.com/ollama/ollama', stargazers_count: 9 }] }; throw Object.assign(new Error('limited'), { status: 429 }); },
  });
  ck('a name is looked up on both hosts and an unknown one stays unresolved', resolved[0].hf.id === 'ollama/ollama' && resolved[0].gh.id === 'ollama/ollama' && !resolved[1].hf && !resolved[1].gh);
  const ghCalls = [];
  await TH.resolveAll([{ name: 'One Thing' }, { name: 'Two Thing' }], { sleep: async () => {}, hf: async () => [], gh: async () => { ghCalls.push(1); throw Object.assign(new Error('limited'), { status: 403 }); } });
  ck('a GitHub rate limit stops further GitHub searches', ghCalls.length === 1);
  ck('a file name keeps no path and no dots at the ends',
    TH.safeName('../../etc/passwd') === 'etc-passwd' && TH.safeName('..hidden..') === 'hidden' && TH.safeName('') === 'file' && TH.safeName('a/b\\c') === 'a-b-c');
  ck('a stamp reads as a date and time', TH.fileStamp(new Date(2026, 11, 23, 14, 5)) === '2026-12-23-1405');
  const notes = TH.notesMarkdown({ title: 'Weekly AI', url: 'https://www.youtube.com/watch?v=x', at: new Date('2026-12-23T10:00:00'),
    segments: [{ t: '00:12', text: 'A new model' }], summary: 'Gemini thinks so.' });
  ck('notes carry the summary label and the timestamped transcript',
    notes.includes("Gemini's summary, not a transcript") && notes.includes('**00:12** A new model') && notes.startsWith('# Weekly AI'));
  ck('a summary-only note does not pretend to be a transcript', !TH.notesMarkdown({ title: 'T', url: 'u', summary: 'S' }).includes('## Transcript'));
  ck('a summary keeps its paragraphs and bullets',
    TH.notesMarkdown({ title: 'T', url: 'u', summary: '## Points\n- one\n- two' }).includes('## Points\n- one\n- two'));
  ck('transcript segments stay on separate lines',
    TH.notesMarkdown({ title: 'T', url: 'u', segments: [{ t: '0:01', text: 'a' }, { t: '0:02', text: 'b' }] }).includes('- **0:01** a\n- **0:02** b'));
  const sreq = TH.summaryRequest({ model: 'some-flash', id: 'dQw4w9WgXcQ', title: 'AI news' });
  ck('the summary request names the model and the video', sreq.url.endsWith('/models/some-flash:generateContent') && sreq.body.contents[0].parts[0].file_data.file_uri.endsWith('v=dQw4w9WgXcQ') && !sreq.body.generationConfig.responseJsonSchema);
  const back = TH.parseBackup(JSON.stringify({ app: 'tab-haven', version: 1, highlights: [{ url: 'https://a.com/', text: 'q' }, { url: 'javascript:1', text: 'x' }], projects: [{ name: 'P', windows: [{ tabs: [{ url: 'https://a.com/' }, { url: 'data:text/html,x' }] }] }] }));
  ck('a backup keeps highlights and projects, and drops unsafe addresses', back.highlights.length === 1 && back.projects[0].count === 1);
  const messages = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '_locales', 'en', 'messages.json'), 'utf8'));
  const wrong = TH.menuItems().filter((i) => (messages[TH.menuMessage(i.id)] || {}).message !== i.title).map((i) => i.id);
  ck('every menu title has its English message', wrong.length === 0, wrong.join());
  const list = (t) => TH.parseLinkList(t).join(' ');
  ck('a plain list gives each address once', list('https://a.com/x_(y)\r\n\n# note\nhttps://b.com/\nhttps://b.com/\njavascript:alert(1)\nfile:///etc/passwd') === 'https://a.com/x_(y) https://b.com/');
  ck('our Markdown and JSON exports can be opened', list(TH.exportMarkdown([{ title: 't [1]', url: 'https://a.com/(z)' }], 'n')) === 'https://a.com/%28z%29' && list(TH.exportJson([{ url: 'https://c.com/' }])) === 'https://c.com/');
  const b64 = (bytes) => Buffer.from(bytes).toString('base64');
  ck('pictures are typed by an allowed list and their first bytes', TH.pictureKind('data:image/PNG;base64,' + b64([137, 80, 78, 71, 13, 10])) === 'png' &&
    TH.pictureKind('data:image/SVG+XML,<svg/>') === 'svg' && TH.pictureKind('data:image/html;base64,' + b64([60, 115])) === '' &&
    TH.pictureKind('data:image/png;base64,' + b64([60, 115, 99, 114])) === '' && TH.pictureKind('data:text/html,x') === '');
  const old30 = Array.from({ length: 30 }, (_, i) => ({ id: 'a' + i, reason: 'before-close', at: 100 + i }));
  const kept = TH.snapshotsToDrop([{ id: 'mine', reason: 'manual', at: 1 }, ...old30, { id: 'new', reason: 'before-close', at: 999 }], 30);
  ck('automatic snapshots never push out your own', kept.join() === 'a0');
  ck('ref can name content', !same('https://a.com/f?ref=main', 'https://a.com/f?ref=dev'));
  const pair = [{ id: 1, url: 'https://a.com/', incognito: false }, { id: 2, url: 'https://a.com/', incognito: true }];
  ck('private and normal tabs are not duplicates', TH.computeDuplicateMap(pair).size === 0);
  const snoozed = TH.parseBackup(JSON.stringify({ app: 'tab-haven', version: 1,
    snoozed: [{ url: 'https://a.com/', wakeAt: 5, pinned: true, groupTitle: 'Read', groupColor: 'red' }] })).snoozed[0];
  ck('a backup keeps snoozed pin and group', snoozed.pinned && snoozed.groupTitle === 'Read' && snoozed.groupColor === 'red', JSON.stringify(snoozed));
  const placed = TH.parseBackup(JSON.stringify({ app: 'tab-haven', version: 1,
    archive: [{ url: 'https://a.com/', reason: 'bookmark', parentId: '42', windowId: 7 }],
    snoozed: [{ url: 'https://b.com/', wakeAt: 9, windowId: 8 }] }));
  ck('a backup keeps bookmark folders and windows',
    placed.archive[0].parentId === '42' && placed.archive[0].windowId === 7 && placed.snoozed[0].windowId === 8,
    JSON.stringify(placed));

  const q = TH.serialQueue();
  const order = [];
  const a = q(async () => { await null; await null; order.push(1); });
  const b = q(async () => { throw new Error('x'); }).catch(() => order.push(2));
  await Promise.all([a, b, q(async () => order.push(3))]);
  ck('queue keeps order and survives errors', order.join() === '1,2,3', order.join());

  const cfg = TH.sanitizeConfig({ autoArchiveDays: '3', nudgeEnabled: 'yes', evil: 1, archiveExclude: ['https://A.com/x'] });
  ck('config coerces numbers', cfg.autoArchiveDays === 3);
  ck('config rejects wrong types', cfg.nudgeEnabled === true);
  ck('config drops unknown keys', !('evil' in cfg));
  ck('config normalizes domains', cfg.archiveExclude.join() === 'a.com');

  // After a restart Chrome's lastAccessed can look fresh; the stored age wins.
  const start = now - 1000;
  ck('stored age wins at session start', TH.effectiveLastUsed({ lastAccessed: start }, { lastUsed: now - 30 * D }, start) === now - 30 * D);
  ck('use this session wins', TH.effectiveLastUsed({ lastAccessed: start + 120000 }, { lastUsed: 5 }, start) === start + 120000);
  const rec = TH.updateAge({ firstSeen: 7, lastUsed: 8 }, { url: 'https://a.com', lastAccessed: now }, now, now);
  ck('age keeps first seen', rec.firstSeen === 7 && rec.lastUsed === 8);

  const old = now - 20 * D;
  const mk = (id, extra) => ({ id, windowId: 1, url: 'https://s' + id + '.com', lastAccessed: old, ...extra });
  const tabs = [mk(1), mk(2, { pinned: true }), mk(3, { audible: true }), mk(4, { active: true }),
    mk(5, { lastAccessed: now - D }), mk(6, { url: 'chrome://x' }), mk(7, { url: 'https://keep.com' }),
    mk(8, { incognito: true }), mk(9, { windowId: 2 }), mk(10)];
  const opts = { now, days: 14, exclude: ['keep.com'] };
  ck('auto-archive picks only stale unprotected', ids(TH.autoArchiveCandidates(tabs, opts)) === '1,10', ids(TH.autoArchiveCandidates(tabs, opts)));
  ck('auto-archive never empties a window', TH.autoArchiveCandidates([mk(1), mk(2)], opts).length === 1);
  const reviewed = { [TH.urlKey('https://s1.com')]: { lastUsed: old, reviewedAt: now - D } };
  ck('kept tabs are left alone', ids(TH.autoArchiveCandidates(tabs, { ...opts, ages: reviewed })) === '10');
  ck('triage oldest first, skips reviewed', ids(TH.triageQueue([mk(5, { lastAccessed: now - D }), mk(10), mk(1)], { now, ages: reviewed })) === '10,5');

  const entry = TH.makeArchiveEntry(mk(1, { groupId: 4, title: 'T' }), { id: 'e', batchId: 'b', now, groups: [{ id: 4, title: 'Work', color: 'blue' }] });
  ck('archive entry keeps window', entry.windowId === 1);
  ck('archive entry keeps group', entry.groupTitle === 'Work' && entry.reason === 'manual' && entry.key.startsWith('https://s1.com'));

  const items = [
    { source: 'history', url: 'https://a.com/x', title: 'Rust book' },
    { source: 'open', url: 'https://www.a.com/x', title: 'Rust book' },
    { source: 'archive', url: 'https://b.com', title: 'Other', text: 'all about the rust borrow checker' },
    { source: 'bookmark', url: 'https://c.com', title: 'Cooking' }
  ];
  const found = TH.searchItems('rust', items);
  ck('search merges same page, open first', found.length === 2 && found[0].source === 'open' && found[0].sources.length === 2);
  ck('search finds page text with snippet', found[1].snippet.includes('borrow') && !('text' in found[1]));
  ck('search needs all terms', TH.searchItems('rust cooking', items).length === 0);
  ck('empty search', TH.searchItems(' ', items).length === 0);
  const sug = TH.omniboxSuggestions([{ source: 'open', url: 'https://a.com/?a=1&b=<', title: '<x> & "y"' }, { source: 'open', url: 'javascript:1' }]);
  ck('omnibox escapes and filters', sug.length === 1 && sug[0].description.includes('&lt;x&gt; &amp;'));

  const wed = new Date(2026, 11, 2, 15, 0).getTime();
  ck('snooze later', TH.snoozeTime('later', wed) === wed + 3 * 3600000);
  ck('snooze tomorrow 9am', TH.snoozeTime('tomorrow', wed) === new Date(2026, 11, 3, 9).getTime());
  ck('snooze monday', TH.snoozeTime('monday', wed) === new Date(2026, 11, 7, 9).getTime());
  ck('snooze monday from monday', TH.snoozeTime('monday', new Date(2026, 11, 7, 8).getTime()) === new Date(2026, 11, 14, 9).getTime());
  ck('snooze unknown', TH.snoozeTime('never', wed) === 0);

  const snap = TH.buildSnapshot([mk(2, { index: 1 }), mk(1, { index: 0 }), mk(6, { url: 'chrome://x', index: 2 })], [], { id: 's', now, reason: 'daily' });
  ck('snapshot ordered, internal skipped', snap.count === 2 && snap.windows[0].tabs[0].url === 'https://s1.com');
  ck('snapshot signature ignores time', TH.snapshotSignature(snap) === TH.snapshotSignature({ ...snap, at: 1 }));

  const md = TH.exportMarkdown([{ title: 'A [b]', url: 'https://a.com/(x)', groupTitle: 'G', note: 'why' }], 'Out');
  ck('markdown escapes', md.includes('## G') && md.includes('- [A \\[b\\]](https://a.com/%28x%29): why'), md);

  ck('json export keeps group', JSON.parse(TH.exportJson([{ url: 'https://a.com', groupTitle: 'G' }]))[0].group === 'G');

  const backup = TH.buildBackup({ config: { autoArchiveDays: 9 }, archive: [{ url: 'javascript:alert(1)' }, { url: 'https://ok.com', extra: 1 }],
    notes: [{ url: 'https://ok.com', note: 'n' }], snoozed: [{ url: 'https://ok.com' }] }, now);
  const parsed = TH.parseBackup(JSON.stringify(backup));
  ck('import drops unsafe urls and unknown fields', parsed.archive.length === 1 && !('extra' in parsed.archive[0]));
  ck('import keeps config and notes', parsed.config.autoArchiveDays === 9 && parsed.notes.length === 1 && parsed.snoozed.length === 0);
  let threw = 0;
  for (const bad of ['nope', '{"app":"other"}']) { try { TH.parseBackup(bad); } catch (e) { threw++; } }
  ck('import rejects other files', threw === 2);

  const tree = [{ title: '', children: [{ title: 'Bar', children: [
    { id: '1', url: 'https://a.com', dateAdded: now - 900 * D },
    { id: '2', url: 'https://www.a.com', dateAdded: now - D },
    { id: '3', url: 'https://m.com', dateAdded: now - 900 * D, unmodifiable: 'managed' }] }] }];
  const bm = TH.analyzeBookmarks(tree, { now, years: 2 });
  ck('bookmark duplicates keep newest', bm.duplicates.map((x) => x.id).join() === '1');
  ck('old bookmarks, managed excluded', bm.old.map((x) => x.id).join() === '1' && bm.old[0].folder === 'Bar');

  const dir = (id, parentId, title, children, extra) => ({ id, parentId, title, children: children || [], ...extra });
  const link = (id, parentId, url, title) => ({ id, parentId, url, title: title || url });
  const full = [dir('0', undefined, '', [
    dir('1', '0', 'Bar', [
      dir('10', '1', 'Dev', [link('100', '10', 'https://github.com/a', 'repo')]),
      dir('11', '1', 'dev ', [link('101', '11', 'https://x.com'), link('102', '11', 'https://y.com')]),
      dir('12', '1', 'Hollow', [dir('13', '12', 'Inner')]),
      dir('14', '1', 'Managed', [], { unmodifiable: 'managed' }),
      dir('15', '1', 'Holder', [dir('16', '15', 'Mirror')])]),
    dir('2', '0', 'Other', [link('200', '2', 'https://github.com/b', 'b')])])];
  ck('other folder found', TH.otherBookmarks(full).id === '2');
  const empties = TH.emptyFolders(full, ['16']);
  ck('empty folders: topmost only, roots, managed and skipped kept', empties.map((x) => x.id).join() === '12', empties.map((x) => x.id).join());
  const dups = TH.duplicateFolders(full);
  ck('duplicate siblings keep the fullest', dups.length === 1 && dups[0].id === '11' && dups[0].others.join() === '10' && dups[0].items === 1);
  const plan = TH.planFiling(full, [{ match: 'domain', pattern: 'github.com', groupName: 'Dev' }]);
  ck('filing skips bookmarks already in a folder of that name', plan.map((p) => p.id).join() === '200' && plan[0].folder === 'Dev', JSON.stringify(plan));
  ck('filing honours skipped folders', TH.planFiling(full, [{ pattern: 'b', match: 'title_contains' }], ['2']).every((p) => p.id !== '200'));
  ck('filing without rules does nothing', TH.planFiling(full, []).length === 0);
  ck('analysis honours skipped folders', TH.analyzeBookmarks(full, { now, years: 1, skip: ['11'] }).all.length === 2);

  ck('link list unique, ordered, no internal pages',
    TH.linkList([{ url: 'https://b.com' }, { url: 'chrome://x' }, { url: 'https://a.com' }, { url: 'https://b.com' }]) === 'https://b.com\nhttps://a.com');
  const t3 = [{ id: 11 }, { id: 12 }, { id: 13 }];
  const reply = TH.parseTopicReply('```json\n{"groups":[{"name":"A","tabs":[1,2,2,9,"3"]},{"name":"B","tabs":[2,3]},{"name":" ","tabs":[1]}]}\n```', t3);
  ck('topic reply validated', JSON.stringify(reply) === JSON.stringify([{ name: 'A', tabIds: [11, 12] }, { name: 'B', tabIds: [13] }]), JSON.stringify(reply));
  ck('topic reply garbage', TH.parseTopicReply('sorry', t3).length === 0);
  const merged = TH.mergeTopicGroups([{ name: 'Rust', tabIds: [1] }, { name: 'rust', tabIds: [2] }, { name: 'Solo', tabIds: [3] }]);
  ck('topic groups merge across batches, singles dropped', merged.length === 1 && merged[0].tabIds.join() === '1,2');
  const batches = TH.topicBatches([{ id: 1, url: 'https://b.com' }, { id: 2, url: 'https://a.com' }, { id: 3, url: 'https://b.com/2' }], 2);
  ck('topic batches keep sites together', batches.length === 2 && batches[0][0].id === 2 && batches[1][0].id === 3);
  ck('topic prompt numbers tabs and offers names', TH.topicPrompt([{ title: 'x', url: 'https://a.com' }], ['Work']).includes('1. x (a.com)') && TH.topicPrompt([], ['Work']).includes('Work'));

  const g = [{ id: 1, index: 5, title: 'Item 10', url: 'https://b.com', lastAccessed: 30 }, { id: 2, index: 3, title: 'item 9', url: 'https://c.com', lastAccessed: 10 },
    { id: 3, index: 4, title: 'Zed', url: 'https://a.com', lastAccessed: 20 }];
  const ord = (how, seen) => TH.groupOrder(g, how, seen).join();
  ck('group order by title is numeric and case-blind', ord('title') === '2,1,3', ord('title'));
  ck('group order by website', ord('domain') === '3,1,2', ord('domain'));
  ck('group order by use', ord('recent') === '1,3,2' && ord('stale') === '2,3,1');
  ck('group order by first seen', ord('oldest', { 1: 3, 2: 2, 3: 1 }) === '3,2,1' && ord('newest', { 1: 3, 2: 2, 3: 1 }) === '1,2,3');
  ck('group order ties and unknown keep current order', ord('oldest') === '2,3,1' && ord('newest') === '2,3,1' && ord('bogus') === '2,3,1');

  const menu = TH.menuItems();
  ck('menu ids unique', new Set(menu.map((m) => m.id)).size === menu.length);
  ck('menu parents come first', menu.every((m, i) => !m.parentId || menu.slice(0, i).some((p) => p.id === m.parentId)));
  ck('toolbar menu within Chrome limit', menu.filter((m) => m.contexts.includes('action') && !m.parentId).length <= 6);
  ck('every order and snooze offered', Object.keys(TH.GROUP_ORDERS).every((k) => menu.some((m) => m.id === 'sort:' + k)) &&
    menu.filter((m) => m.id.startsWith('snooze:')).every((m) => TH.snoozeTime(m.id.slice(7), now) > now));
  const moveTop = menu.find((m) => m.id === 'tab-move-top');
  ck('tab menu can move tab to top', !!moveTop && moveTop.contexts.includes('tab') && /top|first/i.test(moveTop.title), moveTop && moveTop.title);

  const sha = 'a'.repeat(40);
  const other = 'b'.repeat(40);
  ck('commit from branch file', TH.commitId('ref: refs/heads/main\n', sha + '\n', null) === sha);
  ck('commit from packed refs', TH.commitId('ref: refs/heads/main\n', null, '# pack\n' + other + ' refs/heads/mainline\n' + sha + ' refs/heads/main\n') === sha);
  ck('detached head', TH.commitId(sha + '\n') === sha);
  ck('no git folder', TH.commitId(null, null, null) === null);
  ck('versions compare as numbers', TH.newerVersion('0.10.0', '0.9.9') && !TH.newerVersion('0.4.0', '0.4') && !TH.newerVersion('0.3.0', '0.4.0'));
  const facts = { disk: sha, loaded: sha, runningVersion: '0.4.0', diskVersion: '0.4.0', compare: { ahead_by: 0, behind_by: 0 } };
  const say = (more) => TH.updateReport({ ...facts, ...more });
  ck('up to date', /up to date/.test(say({}).message) && !say({}).needsReload);
  ck('files changed since load', say({ loaded: other }).needsReload && say({ diskVersion: '0.5.0' }).needsReload);
  const behind = say({ compare: { ahead_by: 2, behind_by: 0, commits: [{ commit: { message: 'old\n\nbody' } }, { commit: { message: 'new' } }] } });
  ck('new changes listed newest first', /2 newer/.test(behind.message) && /git pull/.test(behind.message) && behind.changes.join() === 'new,old');
  ck('local only commits', /ahead of GitHub/.test(say({ compare: { ahead_by: 0, behind_by: 1 } }).message));
  ck('unknown commit', /does not know/.test(say({ compare: null }).message));
  ck('offline keeps reload advice', say({ error: 'offline', loaded: other }).message.includes('Press Reload') && say({ error: 'offline' }).message.includes('offline'));
  ck('zip copy compares versions', /Version 0.5.0 is on GitHub/.test(say({ disk: null, loaded: null, remoteVersion: '0.5.0' }).message) &&
    /No newer/.test(say({ disk: null, loaded: null, remoteVersion: '0.4.0' }).message));

  ck('public url', TH.isPublicHttpUrl('https://example.com/a') && TH.isPublicHttpUrl('http://8.8.8.8/'));
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://2130706433/', 'http://192.168.1.1/', 'http://172.20.0.1/',
    'http://169.254.169.254/', 'http://nas.local/', 'http://router/', 'http://[::1]/', 'file:///etc/hosts']) {
    ck('private or non-web skipped ' + u, !TH.isPublicHttpUrl(u));
  }
  ck('link classes', ['ok', 'dead', 'dead', 'unsure', 'unsure', 'unreachable'].join() === [200, 404, 410, 403, 503, 0].map(TH.classifyLink).join());

  const os = require('os');
  const { stage } = require('../tools/package.js');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'th-pkg-'));
  const { manifest, files } = stage(out);
  ck('package has no debugger', !manifest.permissions.includes('debugger'));
  const wanted = [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, manifest.side_panel.default_path, 'library.html', ...Object.values(manifest.icons)];
  for (const f of files.filter((f) => f.endsWith('.html'))) {
    for (const m of fs.readFileSync(path.join(out, f), 'utf8').matchAll(/(?:src|href)="([\w-]+\.(?:js|css|html))"/g)) wanted.push(m[1]);
  }
  for (const f of fs.readFileSync(path.join(out, 'background.js'), 'utf8').matchAll(/'([\w-]+\.js)'/g)) wanted.push(f[1]);
  ck('package is complete', wanted.every((f) => files.includes(f)), wanted.filter((f) => !files.includes(f)).join());
  ck('package hides memory section', fs.readFileSync(path.join(out, 'dashboard.html'), 'utf8').includes('<details hidden>'));
  fs.rmSync(out, { recursive: true, force: true });

  const dup = (a, b, u) => TH.nearDuplicates([{ id: 1, url: u[0], title: a }, { id: 2, url: u[1], title: b }]).length;
  ck('pages of one site that differ in the ending are not copies', dup('Amazon Web Services Documentation - Lambda', 'Amazon Web Services Documentation - DynamoDB', ['https://docs.aws.amazon.com/lambda', 'https://docs.aws.amazon.com/ddb']) === 0 &&
    dup('How otters price things - A Blog', 'How otters price things - A Blog', ['https://a.com/1', 'https://a.com/2']) === 1);
  const n = (key, note, at) => ({ key, note, at });
  const m = TH.mergeNotes([n('a', 'old', 1), n('b', 'mine', 5), n('d', 'back', 9)], { c: 7 }, [n('a', 'new', 2), n('c', 'stale', 3), n('b', 'theirs', 4)], { d: 8, e: 1 });
  ck('notes merge by newest, deletions included', m.notes.map((x) => x.key + ':' + x.note).sort().join() === 'a:new,b:mine,d:back' && JSON.stringify(m.gone) === '{"c":7,"e":1}', JSON.stringify(m));
  const hit = TH.searchItems('otter', [{ source: 'archive', url: 'https://a.com/', title: 'otter', note: 'why' }, { source: 'highlight', url: 'https://a.com/', title: 'otter', note: 'quote' }]);
  ck('a highlight does not take over an archived hit', hit[0].source === 'archive' && hit[0].note === 'why', JSON.stringify(hit));
  const noon = Date.parse('2026-12-22T12:00:00Z');
  const week = TH.digest({ opened: { '2026-12-21': 3, '2026-11-01': 9 }, archive: [{ archivedAt: noon }, { archivedAt: 0 }], tabs: [{ url: 'https://a.com/' }], ages: {} }, noon);
  ck('the digest counts the last seven days', week.opened === 3 && week.archived === 1 && week.open === 1, JSON.stringify(week));
  const sites = TH.siteReport([{ id: 1, url: 'https://a.com/1' }, { id: 2, url: 'https://a.com/2', discarded: true }], { 1: 10 });
  ck('the memory report totals by site', sites.length === 1 && sites[0].awake === 1 && sites[0].asleep === 1 && sites[0].bytes === 10);
  const day = TH.timeline(noon, [{ at: noon - 1, windows: [{ tabs: [1] }] }, { at: noon, windows: [{ tabs: [2, 3] }] }], [{ archivedAt: noon }, { archivedAt: 0 }]);
  ck('the timeline takes the last snapshot of the day', day.open.join() === '2,3' && day.archived.length === 1);
  console.log('tab_haven core: ' + pass + ' passed, ' + fail + ' failed');
  if (fail > 0) process.exit(1);
})();
