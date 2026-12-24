'use strict';

// Shared by dashboard, popup, background, and tests.
// Attaches a single namespace to whatever global this file is evaluated in.
(function (root) {
  const TRACKING_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'utm_id', 'utm_source_platform', 'utm_creative_format', 'utm_marketing_tactic',
    'gclid', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'twclid',
    'igshid', 'mc_cid', 'mc_eid', 'yclid', '_hsenc', '_hsmi', 'vero_id',
    'ref_src'
  ]);

  const AGE_BUCKETS = [
    { id: 'fresh',   label: '< 1 hour',    maxMs: 60 * 60 * 1000 },
    { id: 'today',   label: 'Today',       maxMs: 24 * 60 * 60 * 1000 },
    { id: 'week',    label: 'This week',   maxMs: 7 * 24 * 60 * 60 * 1000 },
    { id: 'month',   label: 'This month',  maxMs: 30 * 24 * 60 * 60 * 1000 },
    { id: 'old',     label: '1-6 months',  maxMs: 180 * 24 * 60 * 60 * 1000 },
    { id: 'ancient', label: '> 6 months',  maxMs: Infinity }
  ];

  const TYPE_LABELS = {
    pinned: 'pinned',
    audible: 'audible',
    discarded: 'sleeping',
    grouped: 'grouped',
    duplicate: 'duplicate',
    active: 'active',
    plain: 'plain'
  };

  // The colors offered on a tab's menu. Any other #rrggbb comes from the picker.
  const TAB_COLORS = { Red: '#d93025', Orange: '#e8710a', Yellow: '#f2b600', Green: '#188038', Blue: '#1a73e8', Purple: '#9334e6', Black: '#202124' };
  // Context menus cannot carry per-item icons, so the color words get a matching circle.
  const COLOR_DOTS = { '#d93025': '🔴', '#e8710a': '🟠', '#f2b600': '🟡', '#188038': '🟢', '#1a73e8': '🔵', '#9334e6': '🟣', '#202124': '⚫' };
  const hexColor = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '');

  function normalizeColorRules(rules) {
    return (Array.isArray(rules) ? rules : []).map((r) => ({
      match: r && r.match === 'regex' ? 'regex' : 'text',
      pattern: String((r && r.pattern) || '').slice(0, 300),
      color: hexColor(r && r.color)
    })).filter((r) => r.pattern && r.color).slice(0, 100);
  }

  // choice: undefined follows the rules, '' means no color at all, '#rrggbb' is that color.
  function colorFor(url, choice, rules) {
    if (choice !== undefined && choice !== null) return hexColor(choice);
    const text = String(url || '');
    const hit = normalizeColorRules(rules).find((r) => {
      if (r.match === 'text') return text.toLowerCase().includes(r.pattern.toLowerCase());
      try { return new RegExp(r.pattern, 'i').test(text); } catch (e) { return false; }
    });
    return hit ? hit.color : '';
  }

  const DEFAULT_CONFIG = {
    colorRules: [],
    colorWash: false,
    colorFavorites: ['#d93025', '#e8710a', '#188038', '#1a73e8'],
    tabBudgetEnabled: false,
    tabBudget: 30,
    sleepCollapsedEnabled: false,
    sleepCollapsedMinutes: 30,
    autoBackupEnabled: false,
    syncEnabled: false,
    offlineCopyEnabled: false,
    autoSleepEnabled: false,
    autoSleepMinutes: 60,
    stripHashForDuplicates: true,
    stripTrackingForDuplicates: true,
    confirmBulkClose: true,
    groupRules: [],
    dupeWhitelist: [],
    heapEnabled: false,
    autoArchiveEnabled: false,
    autoArchiveDays: 14,
    archiveExclude: [],
    nudgeEnabled: true,
    snapshotsEnabled: true,
    textIndexEnabled: false,
    bookmarkMirror: false,
    textExclude: ['accounts.google.com', 'mail.google.com', 'outlook.live.com', 'outlook.office.com']
  };

  function defaultConfig() {
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }

  function parseUrl(raw) {
    if (typeof raw !== 'string' || raw.length === 0) return null;
    try {
      return new URL(raw);
    } catch (e) {
      return null;
    }
  }

  function safeHostname(raw) {
    const u = parseUrl(raw);
    if (!u) return '';
    return u.hostname.toLowerCase();
  }

  function getDomain(raw) {
    const host = safeHostname(raw);
    if (!host) {
      const u = parseUrl(raw);
      if (!u) return '(no url)';
      return u.protocol.replace(/:$/, '') || '(no url)';
    }
    return host.replace(/^www\./, '');
  }

  function stripTrackingParams(urlObj) {
    const out = new URL(urlObj.toString());
    const toDelete = [];
    out.searchParams.forEach((_, key) => {
      const k = key.toLowerCase();
      if (TRACKING_PARAMS.has(k) || k.startsWith('utm_')) toDelete.push(key);
    });
    toDelete.forEach((k) => out.searchParams.delete(k));
    return out;
  }

  function normalizeRule(rule, index) {
    const r = rule && typeof rule === 'object' ? rule : {};
    const id = typeof r.id === 'string' && r.id ? r.id : ('rule-' + (index + 1));
    const match = ['title_contains','title_regex','url_contains','url_regex','domain'].includes(r.match)
      ? r.match : 'title_contains';
    return {
      id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : 'Rule ' + (index + 1),
      pattern: typeof r.pattern === 'string' ? r.pattern.trim() : '',
      match,
      groupName: typeof r.groupName === 'string' ? r.groupName.trim() : '',
      enabled: r.enabled !== false,
      auto: !!r.auto
    };
  }

  function normalizeRules(rules) {
    if (!Array.isArray(rules)) return [];
    return rules.map((r, i) => normalizeRule(r, i)).filter((r) => r.pattern);
  }

  // Accepts bare domains, *.example.com, host/path, or full URLs. '' if unusable.
  function normalizeDomainEntry(entry) {
    let e = String(entry || '').trim().toLowerCase().replace(/^\*\./, '');
    if (!e || /\s/.test(e)) return '';
    const u = parseUrl(e.includes('://') ? e : 'http://' + e);
    return u ? u.hostname.replace(/^www\./, '') : '';
  }

  function normalizeWhitelist(list) {
    if (!Array.isArray(list)) return [];
    return Array.from(new Set(list.map(normalizeDomainEntry).filter(Boolean))).sort();
  }

  function domainMatchesEntry(domain, entry) {
    const d = (domain || '').toLowerCase().replace(/^www\./, '');
    const e = normalizeDomainEntry(entry);
    if (!d || !e) return false;
    return d === e || d.endsWith('.' + e);
  }

  function isDomainWhitelisted(domain, whitelist) {
    if (!Array.isArray(whitelist)) return false;
    for (const entry of whitelist) {
      const v = typeof entry === 'string' ? entry : (entry && entry.domain);
      if (domainMatchesEntry(domain, v)) return true;
    }
    return false;
  }

  function matchRule(tab, rule) {
    const r = normalizeRule(rule, 0);
    if (!r.enabled || !r.pattern) return false;
    const title = (tab && (tab.title || '')) || '';
    const url = (tab && (tab.url || tab.pendingUrl || '')) || '';
    const domain = getDomain(url);
    const pattern = r.pattern;

    try {
      switch (r.match) {
        case 'title_contains':
          return title.toLowerCase().includes(pattern.toLowerCase());
        case 'title_regex':
          return new RegExp(pattern, 'i').test(title);
        case 'url_contains':
          return url.toLowerCase().includes(pattern.toLowerCase());
        case 'url_regex':
          return new RegExp(pattern, 'i').test(url);
        case 'domain':
          return domainMatchesEntry(domain, pattern);
        default:
          return false;
      }
    } catch (e) {
      // Invalid regex or bad input: treat as no match.
      return false;
    }
  }

  function ruleGroupName(tab, rule) {
    const r = normalizeRule(rule, 0);
    if (r.groupName) return r.groupName;
    if (r.match === 'domain') return getDomain(tab && (tab.url || tab.pendingUrl || ''));
    // Default: use the rule name as the group name.
    return r.name || r.pattern.slice(0, 40);
  }

  function matchingRuleForTab(tab, rules) {
    const list = normalizeRules(rules);
    for (const rule of list) {
      if (matchRule(tab, rule)) return rule;
    }
    return null;
  }

  // Human-readable reason a rule cannot be saved, or '' if it is fine.
  function ruleError(rule) {
    const r = normalizeRule(rule, 0);
    if (!r.pattern) return 'Enter a pattern.';
    if (r.match.endsWith('_regex')) {
      try { new RegExp(r.pattern, 'i'); } catch (e) { return 'Invalid regular expression.'; }
    }
    if (r.match === 'domain' && !normalizeDomainEntry(r.pattern)) return 'Invalid domain.';
    return '';
  }

  function isMeasurableUrl(raw) {
    const u = parseUrl(raw);
    return !!u && ['http:', 'https:', 'file:'].includes(u.protocol);
  }

  function formatBytes(n) {
    if (typeof n !== 'number' || !isFinite(n) || n < 0) return '-';
    if (n < 1024) return Math.round(n) + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  // Apps name their views in the fragment (#inbox, #gid=1, #/settings), and nothing tells those
  // from an anchor. Only what certainly points within a page is ignored: wrongly keeping two
  // copies is harmless, wrongly closing one is not.
  const isPointer = (hash) => hash === '' || hash === '#' || hash === '#top' || hash.startsWith('#:~:');

  function canonicalizeUrl(raw, opts) {
    const o = opts || {};
    const stripHash = o.stripHash !== false;
    const stripTracking = o.stripTracking !== false;
    const u = parseUrl(raw);
    if (!u) return (raw || '').trim();

    // Non-http(s) URLs: keep protocol + path as identity, drop fragment by default.
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      if (stripHash && isPointer(u.hash)) u.hash = '';
      return u.toString();
    }

    u.hostname = u.hostname.toLowerCase();
    if (u.hostname.startsWith('www.')) u.hostname = u.hostname.slice(4);

    // Default ports are noise.
    if ((u.protocol === 'https:' && u.port === '443') ||
        (u.protocol === 'http:' && u.port === '80')) {
      u.port = '';
    }

    // Normalize trailing slash for bare origins.
    if (u.pathname === '') u.pathname = '/';

    let out = stripTracking ? stripTrackingParams(u) : u;

    // Sort remaining params for stable comparison.
    const sorted = new URL(out.toString());
    const pairs = [];
    sorted.searchParams.forEach((v, k) => pairs.push([k, v]));
    pairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    sorted.search = '';
    pairs.forEach(([k, v]) => sorted.searchParams.append(k, v));

    if (stripHash && isPointer(sorted.hash)) sorted.hash = '';
    return sorted.toString();
  }

  function formatAge(ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return '-';
    const s = Math.floor(ms / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h';
    const d = Math.floor(h / 24);
    if (d < 30) return d + 'd';
    const mo = Math.floor(d / 30);
    if (d < 365) return mo + 'mo';
    const y = Math.floor(d / 365);
    return y + 'y';
  }

  function ageBucket(ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return 'fresh';
    for (const b of AGE_BUCKETS) {
      if (ms < b.maxMs) return b.id;
    }
    return 'ancient';
  }

  function ageBucketLabel(bucketId) {
    const b = AGE_BUCKETS.find((x) => x.id === bucketId);
    return b ? b.label : bucketId;
  }

  function classifyTypes(tab, ctx) {
    const types = [];
    if (tab.active) types.push('active');
    if (tab.pinned) types.push('pinned');
    if (tab.audible) types.push('audible');
    if (tab.discarded) types.push('discarded');
    if (tab.groupId != null && tab.groupId !== -1) types.push('grouped');
    if (ctx && ctx.isDuplicate) types.push('duplicate');
    if (types.length === 0) types.push('plain');
    return types;
  }

  function tabTypeLabel(type) {
    return TYPE_LABELS[type] || type;
  }

  function normalizeText(s) {
    return (s || '').toLowerCase();
  }

  function matchQuery(tab, q) {
    const needle = normalizeText((q || '').trim());
    if (!needle) return true;
    const hayTitle = normalizeText(tab.title);
    const hayUrl = normalizeText(tab.url);
    const hayDomain = normalizeText(getDomain(tab.url || ''));
    return normalizeText(tab.note).indexOf(needle) !== -1 ||
      hayTitle.indexOf(needle) !== -1 ||
      hayUrl.indexOf(needle) !== -1 ||
      hayDomain.indexOf(needle) !== -1;
  }

  function compare(a, b) {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  }

  function sortTabs(tabs, opts) {
    const key = (opts && opts.key) || 'lastAccessed';
    const dir = (opts && opts.dir) === 'asc' ? 1 : -1;
    const firstSeen = (opts && opts.firstSeen) || {};
    const dupCounts = (opts && opts.dupCounts) || {};

    const heap = (opts && opts.heap) || {};

    const decorated = tabs.map((t, i) => ({ t, i }));
    decorated.sort((A, B) => {
      const a = A.t;
      const b = B.t;
      let c;
      if (key === 'heap') {
        // Unmeasured tabs go last in both directions.
        const ha = heap[a.id] && heap[a.id].usedSize;
        const hb = heap[b.id] && heap[b.id].usedSize;
        const ma = typeof ha === 'number';
        const mb = typeof hb === 'number';
        if (ma !== mb) return ma ? -1 : 1;
        c = ma ? compare(ha, hb) : 0;
        return c !== 0 ? c * dir : compare(A.i, B.i);
      }
      switch (key) {
        case 'title':
          c = compare(normalizeText(a.title), normalizeText(b.title));
          break;
        case 'domain':
          c = compare(getDomain(a.url || ''), getDomain(b.url || ''));
          if (c === 0) c = compare(normalizeText(a.title), normalizeText(b.title));
          break;
        case 'window':
          c = compare(a.windowId || 0, b.windowId || 0);
          if (c === 0) c = compare(a.index || 0, b.index || 0);
          break;
        case 'index':
          c = compare(a.windowId || 0, b.windowId || 0);
          if (c === 0) c = compare(a.index || 0, b.index || 0);
          break;
        case 'firstSeen': {
          const fa = firstSeen[a.id] || 0;
          const fb = firstSeen[b.id] || 0;
          c = compare(fa, fb);
          break;
        }
        case 'lastAccessed': {
          const la = a.lastAccessed || 0;
          const lb = b.lastAccessed || 0;
          c = compare(la, lb);
          break;
        }
        case 'status': {
          const sa = statusRank(a);
          const sb = statusRank(b);
          c = compare(sa, sb);
          break;
        }
        case 'duplicates': {
          const da = dupCounts[a.id] || 0;
          const db = dupCounts[b.id] || 0;
          c = compare(da, db);
          break;
        }
        default: {
          const la = a.lastAccessed || 0;
          const lb = b.lastAccessed || 0;
          c = compare(la, lb);
        }
      }
      if (c === 0) c = compare(A.i, B.i); // stable
      return c * dir;
    });
    return decorated.map((x) => x.t);
  }

  function statusRank(tab) {
    // Higher = more "attention worthy" / active.
    let r = 0;
    if (tab.active) r += 100;
    if (tab.audible) r += 50;
    if (tab.pinned) r += 20;
    if (tab.discarded) r -= 50;
    if (tab.status === 'loading') r += 5;
    return r;
  }

  function computeDuplicateMap(tabs, opts) {
    const o = opts || {};
    const whitelist = o.whitelist || [];
    const byKey = new Map();
    for (const tab of tabs) {
      const url = tab.url || tab.pendingUrl || '';
      if (!url) continue;
      const domain = getDomain(url);
      if (whitelist.length > 0 && isDomainWhitelisted(domain, whitelist)) continue;
      const canon = canonicalizeUrl(url, {
        stripHash: o.stripHash !== false,
        stripTracking: o.stripTracking !== false
      });
      if (!canon) continue;
      // A private tab is never a copy of a normal one.
      const key = (tab.incognito ? 'private ' : '') + canon;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(tab);
    }
    // Keep only actual duplicates.
    const out = new Map();
    byKey.forEach((group, key) => {
      if (group.length > 1) out.set(key, group);
    });
    return out;
  }

  function pickKeepTab(tabs, strategy) {
    if (!tabs || tabs.length === 0) return null;
    const s = strategy || 'recent';
    const copy = tabs.slice();
    if (s === 'pinned') {
      copy.sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.lastAccessed || 0) - (a.lastAccessed || 0);
      });
      return copy[0].id;
    }
    if (s === 'oldest') {
      copy.sort((a, b) => (a.lastAccessed || 0) - (b.lastAccessed || 0));
      return copy[0].id;
    }
    // default: recent, keep the most recently accessed tab.
    copy.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return copy[0].id;
  }

  function groupKeyForTab(tab, mode) {
    switch (mode) {
      case 'domain':
        return getDomain(tab.url || tab.pendingUrl || '');
      case 'window':
        return 'Window ' + (tab.windowId || 0);
      case 'type': {
        const types = classifyTypes(tab, {});
        // Pick the most specific single bucket.
        for (const t of ['audible', 'pinned', 'discarded', 'grouped', 'plain']) {
          if (types.indexOf(t) !== -1) return t;
        }
        return 'plain';
      }
      case 'age': {
        const last = tab.lastAccessed || 0;
        const ageMs = last ? (Date.now() - last) : 0;
        return ageBucketLabel(ageBucket(ageMs));
      }
      case 'title': {
        // First token / prefix heuristic: up to first " - " or " | " or ": ".
        const title = (tab.title || '').trim();
        if (!title) return '(untitled)';
        const sep = title.match(/\s[-|:·\u2014]\s/);
        if (sep && sep.index > 0) return title.slice(0, sep.index).trim().slice(0, 40);
        return title.split(/\s+/).slice(0, 3).join(' ').slice(0, 40);
      }
      default:
        return getDomain(tab.url || tab.pendingUrl || '');
    }
  }

  function colorForGroupName(name) {
    // Deterministic pleasant-ish mapping to Chrome group colors.
    const colors = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];
    let h = 0;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) | 0;
    return colors[Math.abs(h) % colors.length];
  }

  const api = {
    TRACKING_PARAMS,
    AGE_BUCKETS,
    TYPE_LABELS,
    DEFAULT_CONFIG,
    defaultConfig,
    TAB_COLORS,
    COLOR_DOTS,
    hexColor,
    normalizeColorRules,
    colorFor,
    parseUrl,
    safeHostname,
    getDomain,
    stripTrackingParams,
    canonicalizeUrl,
    formatAge,
    ageBucket,
    ageBucketLabel,
    classifyTypes,
    tabTypeLabel,
    matchQuery,
    sortTabs,
    computeDuplicateMap,
    pickKeepTab,
    groupKeyForTab,
    colorForGroupName,
    normalizeRule,
    normalizeRules,
    domainMatchesEntry,
    isDomainWhitelisted,
    normalizeDomainEntry,
    normalizeWhitelist,
    ruleError,
    isMeasurableUrl,
    formatBytes,
    matchRule,
    ruleGroupName,
    matchingRuleForTab
  };

  root.TH = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
