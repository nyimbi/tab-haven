'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const DIR = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

let pass = 0;
let fail = 0;
const ck = (label, cond, extra) => {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.log('  FAIL ' + label + (extra ? ' :: ' + extra : ''));
  }
};

function loadTH(src) {
  const ctx = { console, URL, setTimeout, clearTimeout };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.TH;
}

(async () => {
  const TH = loadTH(read('shared.js'));

  // ---------- canonicalizeUrl ----------
  {
    ck('canon strips utm and fbclid',
      TH.canonicalizeUrl('https://www.Example.com/path?b=2&utm_source=x&a=1&fbclid=abc#top') ===
      'https://example.com/path?a=1&b=2');

    ck('canon keeps non-tracking params',
      TH.canonicalizeUrl('https://example.com/search?q=hello&page=2') ===
      'https://example.com/search?page=2&q=hello');

    ck('canon keeps a fragment that may name a view',
      TH.canonicalizeUrl('https://example.com/page#section') ===
      'https://example.com/page#section');
    ck('canon drops a fragment that only points within the page',
      TH.canonicalizeUrl('https://example.com/page#:~:text=hi') ===
      'https://example.com/page');

    ck('canon keeps hash when asked',
      TH.canonicalizeUrl('https://example.com/page#section', { stripHash: false }) ===
      'https://example.com/page#section');

    ck('canon normalizes default port',
      TH.canonicalizeUrl('https://example.com:443/a') === 'https://example.com/a');

    ck('canon keeps non-default port',
      TH.canonicalizeUrl('https://example.com:8443/a') === 'https://example.com:8443/a');

    ck('canon handles bare origin',
      TH.canonicalizeUrl('https://EXAMPLE.com') === 'https://example.com/');

    ck('canon preserves chrome url identity',
      TH.canonicalizeUrl('chrome://extensions/') === 'chrome://extensions/');

    ck('canon preserves chrome-extension url without hash',
      TH.canonicalizeUrl('chrome-extension://abcd/index.html#top') ===
      'chrome-extension://abcd/index.html');

    ck('canon handles invalid url gracefully',
      TH.canonicalizeUrl('not a url') === 'not a url');

    ck('canon handles empty',
      TH.canonicalizeUrl('') === '');

    ck('canon strips gclid',
      TH.canonicalizeUrl('https://shop.com/item?id=9&gclid=xyz') ===
      'https://shop.com/item?id=9');

    ck('canon keeps distinct real params',
      TH.canonicalizeUrl('https://x.com/a?id=1') !== TH.canonicalizeUrl('https://x.com/a?id=2'));
  }

  // ---------- getDomain ----------
  {
    ck('domain strips www', TH.getDomain('https://www.bbc.co.uk/news') === 'bbc.co.uk');
    ck('domain lowercases', TH.getDomain('https://NEWS.YCombinator.com') === 'news.ycombinator.com');
    ck('domain chrome scheme', TH.getDomain('chrome://settings/') === 'settings');
    ck('domain invalid', TH.getDomain('') === '(no url)');
    ck('domain file', TH.getDomain('file:///Users/me/doc.txt') === 'file');
  }

  // ---------- formatAge / ageBucket ----------
  {
    ck('formatAge seconds', TH.formatAge(45 * 1000) === '45s');
    ck('formatAge minutes', TH.formatAge(5 * 60 * 1000) === '5m');
    ck('formatAge hours', TH.formatAge(2 * 60 * 60 * 1000) === '2h');
    ck('formatAge days', TH.formatAge(3 * 24 * 60 * 60 * 1000) === '3d');
    ck('formatAge months', TH.formatAge(60 * 24 * 60 * 60 * 1000) === '2mo');
    ck('formatAge years', TH.formatAge(400 * 24 * 60 * 60 * 1000) === '1y');
    ck('formatAge 12 months stays months', TH.formatAge(360 * 24 * 60 * 60 * 1000) === '12mo');
    ck('formatAge null', TH.formatAge(null) === '-');
    ck('formatAge negative', TH.formatAge(-1) === '-');

    ck('ageBucket fresh', TH.ageBucket(10 * 60 * 1000) === 'fresh');
    ck('ageBucket today', TH.ageBucket(3 * 60 * 60 * 1000) === 'today');
    ck('ageBucket week', TH.ageBucket(3 * 24 * 60 * 60 * 1000) === 'week');
    ck('ageBucket month', TH.ageBucket(20 * 24 * 60 * 60 * 1000) === 'month');
    ck('ageBucket old', TH.ageBucket(90 * 24 * 60 * 60 * 1000) === 'old');
    ck('ageBucket ancient', TH.ageBucket(400 * 24 * 60 * 60 * 1000) === 'ancient');
  }

  // ---------- classifyTypes ----------
  {
    ck('classify plain', JSON.stringify(TH.classifyTypes({})) === JSON.stringify(['plain']));
    ck('classify pinned+audible', JSON.stringify(TH.classifyTypes({ pinned: true, audible: true })) === JSON.stringify(['pinned', 'audible']));
    ck('classify discarded', TH.classifyTypes({ discarded: true }).includes('discarded'));
    ck('classify grouped', TH.classifyTypes({ groupId: 7 }).includes('grouped'));
    ck('classify not grouped for -1', !TH.classifyTypes({ groupId: -1 }).includes('grouped'));
    ck('classify duplicate flag', TH.classifyTypes({}, { isDuplicate: true }).includes('duplicate'));
    ck('classify active', TH.classifyTypes({ active: true }).includes('active'));
  }

  // ---------- matchQuery ----------
  {
    const tab = { title: 'GitHub - Example Repo', url: 'https://github.com/example/repo' };
    ck('match title case-insensitive', TH.matchQuery(tab, 'github'));
    ck('match url', TH.matchQuery(tab, 'example/repo'));
    ck('match domain', TH.matchQuery(tab, 'github.com'));
    ck('match empty query', TH.matchQuery(tab, ''));
    ck('match miss', !TH.matchQuery(tab, 'gitlab'));
  }

  // ---------- computeDuplicateMap ----------
  {
    const tabs = [
      { id: 1, url: 'https://example.com/a?utm_source=x' },
      { id: 2, url: 'https://www.example.com/a' },
      { id: 3, url: 'https://example.com/b' },
      { id: 4, url: 'https://example.com/a#top' },
      { id: 5, url: 'chrome://extensions/' }
    ];
    const dupes = TH.computeDuplicateMap(tabs);
    ck('dupes finds group of 3', dupes.size === 1);
    const group = Array.from(dupes.values())[0];
    ck('dupe group contains 1,2,4', group.length === 3 && [1, 2, 4].every((id) => group.some((t) => t.id === id)));
    ck('non-dupe excluded', !Array.from(dupes.values()).some((g) => g.some((t) => t.id === 3)));

    const noHashStrip = TH.computeDuplicateMap([
      { id: 1, url: 'https://example.com/a#1' },
      { id: 2, url: 'https://example.com/a#2' }
    ], { stripHash: false });
    ck('hash-sensitive when configured', noHashStrip.size === 0);
  }

  // ---------- pickKeepTab ----------
  {
    const tabs = [
      { id: 1, lastAccessed: 100, pinned: false, active: false },
      { id: 2, lastAccessed: 300, pinned: false, active: false },
      { id: 3, lastAccessed: 200, pinned: true, active: false }
    ];
    ck('keep recent', TH.pickKeepTab(tabs, 'recent') === 2);
    ck('keep oldest', TH.pickKeepTab(tabs, 'oldest') === 1);
    ck('keep pinned', TH.pickKeepTab(tabs, 'pinned') === 3);
    ck('keep pinned prefers active', TH.pickKeepTab([
      { id: 1, lastAccessed: 500, active: false, pinned: false },
      { id: 2, lastAccessed: 100, active: true, pinned: false }
    ], 'pinned') === 2);
  }

  // ---------- groupKeyForTab ----------
  {
    const tab = { title: 'Inbox - Gmail', url: 'https://mail.google.com/mail/u/0/#inbox', groupId: -1, lastAccessed: Date.now() - (2 * 24 * 60 * 60 * 1000) };
    ck('group by domain', TH.groupKeyForTab(tab, 'domain') === 'mail.google.com');
    ck('group by title', TH.groupKeyForTab(tab, 'title') === 'Inbox');
    ck('group by age label', TH.groupKeyForTab(tab, 'age') === 'This week');
    ck('group by type plain', TH.groupKeyForTab({ groupId: -1 }, 'type') === 'plain');
    ck('group by type audible', TH.groupKeyForTab({ audible: true, groupId: -1 }, 'type') === 'audible');
  }

  // ---------- sortTabs ----------
  {
    const tabs = [
      { id: 1, title: 'Banana', url: 'https://b.com', lastAccessed: 100, windowId: 2, index: 0 },
      { id: 2, title: 'Apple',  url: 'https://a.com', lastAccessed: 300, windowId: 1, index: 1 },
      { id: 3, title: 'Cherry', url: 'https://a.com', lastAccessed: 200, windowId: 1, index: 0 }
    ];
    ck('sort by title asc', TH.sortTabs(tabs, { key: 'title', dir: 'asc' }).map((t) => t.id).join(',') === '2,1,3');
    ck('sort by lastAccessed desc', TH.sortTabs(tabs, { key: 'lastAccessed', dir: 'desc' }).map((t) => t.id).join(',') === '2,3,1');
    ck('sort by domain asc then title', TH.sortTabs(tabs, { key: 'domain', dir: 'asc' }).map((t) => t.id).join(',') === '2,3,1');
    ck('sort by window asc', TH.sortTabs(tabs, { key: 'window', dir: 'asc' }).map((t) => t.id).join(',') === '3,2,1');
    ck('sort is stable', TH.sortTabs([
      { id: 1, title: 'Same', lastAccessed: 100 },
      { id: 2, title: 'Same', lastAccessed: 100 }
    ], { key: 'title', dir: 'asc' }).map((t) => t.id).join(',') === '1,2');
  }

  // ---------- colorForGroupName ----------
  {
    const c = TH.colorForGroupName('github.com');
    const allowed = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];
    ck('color is allowed', allowed.includes(c));
    ck('color deterministic', TH.colorForGroupName('github.com') === c);
  }

  // ---------- group rules ----------
  {
    const tab = { title: 'PROJ-12 Fix login - Jira', url: 'https://acme.atlassian.net/browse/PROJ-12' };
    const m = (match, pattern) => TH.matchRule(tab, { match, pattern });
    ck('rule title contains', m('title_contains', 'jira'));
    ck('rule title regex', m('title_regex', 'proj-\\d+'));
    ck('rule url contains', m('url_contains', '/browse/'));
    ck('rule url regex', m('url_regex', 'atlassian\\.net'));
    ck('rule domain covers subdomain', m('domain', 'atlassian.net'));
    ck('rule domain rejects suffix lookalike', !m('domain', 'sian.net'));
    ck('rule invalid regex never matches', !m('title_regex', '('));
    ck('rule disabled never matches', !TH.matchRule(tab, { pattern: 'jira', enabled: false }));
    ck('rule error invalid regex', TH.ruleError({ match: 'url_regex', pattern: '(' }) !== '');
    ck('rule error empty', TH.ruleError({ pattern: ' ' }) !== '');
    ck('rule ok', TH.ruleError({ pattern: 'jira' }) === '');
    ck('first matching rule wins', TH.matchingRuleForTab(tab, [
      { pattern: 'nomatch', groupName: 'a' }, { pattern: 'jira', groupName: 'b' }, { pattern: 'proj', groupName: 'c' }
    ]).groupName === 'b');
    ck('domain rule names group after domain',
      TH.ruleGroupName(tab, { match: 'domain', pattern: 'atlassian.net' }) === 'acme.atlassian.net');
  }

  // ---------- duplicate whitelist ----------
  {
    ck('entry from url', TH.normalizeDomainEntry('https://www.Example.com/a?b') === 'example.com');
    ck('entry from wildcard', TH.normalizeDomainEntry('*.example.com') === 'example.com');
    ck('entry with path', TH.normalizeDomainEntry('example.com/a') === 'example.com');
    ck('entry junk', TH.normalizeDomainEntry('not a domain') === '');
    ck('whitelist dedupes', TH.normalizeWhitelist(['b.com', 'www.b.com', '', 'a.com']).join() === 'a.com,b.com');
    const tabs = [
      { id: 1, url: 'https://docs.example.com/a' }, { id: 2, url: 'https://docs.example.com/a' },
      { id: 3, url: 'https://other.com/a' }, { id: 4, url: 'https://other.com/a' }
    ];
    const d = TH.computeDuplicateMap(tabs, { whitelist: ['example.com'] });
    ck('whitelisted subdomain skipped', d.size === 1 && Array.from(d.values())[0][0].id === 3);
  }

  // ---------- heap ----------
  {
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
    const heap = { 1: { usedSize: 10 }, 3: { usedSize: 30 }, 4: { error: 'x' } };
    const order = (dir) => TH.sortTabs(tabs, { key: 'heap', dir, heap }).map((t) => t.id).join();
    ck('heap sort desc, unmeasured last', order('desc') === '3,1,2,4', order('desc'));
    ck('heap sort asc, unmeasured last', order('asc') === '1,3,2,4', order('asc'));
    ck('formatBytes', TH.formatBytes(5 * 1024 * 1024) === '5.0 MB' && TH.formatBytes(undefined) === '-');
    ck('measurable urls', TH.isMeasurableUrl('https://a.com') && !TH.isMeasurableUrl('chrome://x'));

    const { setDebugger } = require('../tools/memory-permission.js');
    const manifest = JSON.parse(read('manifest.json'));
    ck('shipped manifest has no debugger', !manifest.permissions.includes('debugger'));
    const on = setDebugger(setDebugger(manifest, true), true);
    ck('opt-in adds debugger once', on.permissions.filter((p) => p === 'debugger').length === 1);
    ck('opt-out restores permissions', setDebugger(on, false).permissions.join() === manifest.permissions.join());
  }

  console.log('tab_haven: ' + pass + ' passed, ' + fail + ' failed');
  if (fail > 0) process.exit(1);
})();
