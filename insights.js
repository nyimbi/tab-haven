'use strict';

// Pure logic behind the tidy-up, review and report features.
(function (root) {
  const TH = root.TH;
  const DAY = TH.DAY;

  const plain = (s) => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const titleKey = (title) => {
    let t = String(title || '').toLowerCase();
    const cut = t.replace(/\s+[-|–—·:]\s+[^-|–—·:]+$/, '');
    if (cut.length >= 15) t = cut;
    return plain(t);
  };

  function shingles(text) {
    const words = String(text || '').slice(0, 8000).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const out = new Set();
    for (let i = 0; i + 5 <= words.length; i += 1) out.add(words.slice(i, i + 5).join(' '));
    return out;
  }

  // Clusters of ids that look like the same thing at different addresses.
  function nearDuplicates(items) {
    const parent = items.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const join = (a, b) => { parent[find(a)] = find(b); };
    const byTitle = new Map();
    items.forEach((item, i) => {
      const key = titleKey(item.title);
      if (key.length < 15 || key.split(' ').length < 3) return;
      // On one site the ending is often what tells pages apart, so there the whole title must match.
      const mine = { i, host: TH.safeHostname(item.url), full: plain(String(item.title).toLowerCase()) };
      const seen = byTitle.get(key) || [];
      for (const other of seen) if (other.host !== mine.host || other.full === mine.full) join(i, other.i);
      byTitle.set(key, seen.concat(mine));
    });
    const texts = items.map((item, i) => ({ i, set: shingles(item.text) })).filter((t) => t.set.size >= 50);
    for (let a = 0; a < texts.length; a += 1) {
      for (let b = a + 1; b < texts.length; b += 1) {
        const [small, big] = texts[a].set.size < texts[b].set.size ? [texts[a].set, texts[b].set] : [texts[b].set, texts[a].set];
        if (small.size < big.size * 0.8) continue;
        let shared = 0;
        for (const s of small) if (big.has(s)) shared += 1;
        if (shared / (small.size + big.size - shared) >= 0.8) join(texts[a].i, texts[b].i);
      }
    }
    const clusters = new Map();
    items.forEach((item, i) => clusters.set(find(i), (clusters.get(find(i)) || []).concat(item)));
    return Array.from(clusters.values()).filter((c) => new Set(c.map((x) => TH.urlKey(x.url))).size > 1).map((c) => c.map((x) => x.id));
  }

  // What a tab was for, when that is probably over.
  function finishedKind(tab) {
    let u;
    try { u = new URL(tab.url); } catch (e) { return ''; }
    if (!/^https?:$/.test(u.protocol)) return '';
    const host = u.hostname.replace(/^www\./, '');
    if ((/^google\.[a-z.]+$/.test(host) && u.pathname === '/search') || (host === 'bing.com' && u.pathname === '/search') || (host === 'duckduckgo.com' && u.searchParams.has('q'))) return 'search results';
    if ((/(^|\.)zoom\.us$/.test(host) && /^\/(j|w|s)\//.test(u.pathname)) || (host === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(u.pathname)) || host === 'teams.microsoft.com' && u.pathname.includes('meetup-join')) return 'meeting link';
    if (/\/(log[-_]?in|sign[-_]?in|signin|sso|oauth2?|authorize)(\/|$)/i.test(u.pathname)) return 'sign-in page';
    if (/order (confirmation|confirmed|received)|thank(s| you) for (your )?(order|purchase|payment)|payment (successful|received)|your receipt/i.test(tab.title || '')) return 'receipt';
    return '';
  }

  function dateBucket(at, now) {
    if (new Date(at).toDateString() === new Date(now).toDateString()) return 'Today';
    return now - at < 7 * DAY ? 'This week' : 'Older';
  }

  // The stalest tabs over each window's budget.
  function excessTabs(tabs, budget) {
    const windows = new Map();
    for (const t of tabs) if (!t.incognito) windows.set(t.windowId, (windows.get(t.windowId) || []).concat(t));
    return Array.from(windows.values()).flatMap((list) => list
      .filter((t) => !t.active && !t.pinned && !t.audible && TH.isArchivable(TH.tabUrl(t)))
      .sort((a, b) => (a.lastAccessed || 0) - (b.lastAccessed || 0))
      .slice(0, Math.max(0, list.length - budget)));
  }

  // Open tabs that came from one another. cameFrom maps a page's key to the key that opened it.
  function trails(tabs, cameFrom) {
    const open = new Map(tabs.map((t) => [TH.urlKey(TH.tabUrl(t)), t]));
    const groups = new Map();
    for (const t of tabs) {
      let key = TH.urlKey(TH.tabUrl(t));
      let top = key;
      const seen = new Set([key]);
      while (cameFrom[key] && !seen.has(cameFrom[key])) {
        key = cameFrom[key];
        seen.add(key);
        if (open.has(key)) top = key;
      }
      // Pages that opened each other in a ring still need one head.
      if (cameFrom[key]) top = Array.from(seen).filter((k) => open.has(k)).sort()[0];
      groups.set(top, (groups.get(top) || []).concat(t));
    }
    return Array.from(groups, ([top, list]) => ({ title: open.get(top).title, tabs: list })).filter((g) => g.tabs.length > 1);
  }

  // Sites grouped by hand three times or more, with no rule yet.
  function suggestRules(habits, rules) {
    return Object.entries(habits || {}).flatMap(([domain, groups]) => {
      if ((rules || []).some((r) => r.match === 'domain' && TH.normalizeDomainEntry(r.pattern) === domain)) return [];
      const [name, count] = Object.entries(groups).sort((a, b) => b[1] - a[1])[0];
      return count >= 3 ? [{ domain, group: name, count }] : [];
    });
  }

  function digest(data, now) {
    const since = now - 7 * DAY;
    const opened = Object.entries(data.opened || {}).filter(([day]) => Date.parse(day) >= since - DAY).reduce((n, [, c]) => n + c, 0);
    const untouched = data.tabs.filter((t) => {
      const age = data.ages[TH.urlKey(TH.tabUrl(t))];
      return !t.active && age && age.firstSeen < since && age.lastUsed <= age.firstSeen + 60000;
    });
    return { opened, archived: data.archive.filter((e) => e.archivedAt >= since).length, open: data.tabs.length, untouched };
  }

  function siteReport(tabs, heap) {
    const sites = new Map();
    for (const t of tabs) {
      const site = TH.getDomain(TH.tabUrl(t));
      const row = sites.get(site) || { site, awake: 0, asleep: 0, bytes: 0 };
      row[t.discarded ? 'asleep' : 'awake'] += 1;
      row.bytes += (heap && heap[t.id]) || 0;
      sites.set(site, row);
    }
    return Array.from(sites.values()).sort((a, b) => b.bytes - a.bytes || b.awake - a.awake);
  }

  const html = (s) => String(s || '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

  function shareHtml(title, tabs) {
    const rows = tabs.filter((t) => /^https?:/i.test(t.url)).map((t) => '<li><a href="' + html(t.url) + '" rel="noreferrer">' + html(t.title || t.url) + '</a></li>');
    return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + html(title) +
      '</title>\n<style>body{font:16px/1.6 system-ui;max-width:40rem;margin:2rem auto;padding:0 1rem;overflow-wrap:anywhere}</style>\n</head>\n<body>\n<h1>' + html(title) + '</h1>\n<ul>\n' + rows.join('\n') + '\n</ul>\n</body>\n</html>\n';
  }

  // Words from the model's reply, to search for alongside what was typed.
  const relatedTerms = (reply) => Array.from(new Set(String(reply || '').toLowerCase().split(/[,\n;]+/)
    .map((w) => w.replace(/^[\s\d.)*-]+|[\s."'*]+$/g, '')).filter((w) => w.length > 2 && w.length < 30))).slice(0, 8);

  // The model's reply to "which of these are relevant" is numbers; they become positions.
  const parseRanking = (reply, count) => Array.from(new Set((String(reply || '').match(/\d+/g) || [])
    .map((n) => Number(n) - 1).filter((n) => n >= 0 && n < count)));

  // Pages the model ranked first, in its order, then everything else as it was found.
  function reorder(hits, order) {
    const seen = new Set(order);
    return [...order.map((i) => hits[i]).filter(Boolean), ...hits.filter((h, i) => !seen.has(i))];
  }

  // Results of several searches, best first; a page found by more of them ranks higher.
  function mergeResults(lists, limit) {
    const byKey = new Map();
    lists.forEach((list, i) => {
      for (const r of list) {
        const key = TH.urlKey(r.url);
        const hit = byKey.get(key) || { ...r, total: 0 };
        hit.total += r.score * (i === 0 ? 2 : 1);
        byKey.set(key, hit);
      }
    });
    return Array.from(byKey.values()).sort((a, b) => b.total - a.total).slice(0, limit || 60);
  }

  // What was open (from the day's last snapshot) and what was archived on a day.
  function timeline(day, snapshots, archive) {
    const on = (at) => new Date(at).toDateString() === new Date(day).toDateString();
    const last = snapshots.filter((s) => on(s.at)).sort((a, b) => b.at - a.at)[0];
    return { open: last ? last.windows.flatMap((w) => w.tabs) : [], archived: archive.filter((e) => on(e.archivedAt)) };
  }

  // Message names allow only letters, digits and underscores.
  const menuMessage = (id) => 'menu_' + String(id).replace(/[^a-z0-9]/gi, (c) => '_' + c.charCodeAt(0).toString(16));

  // Addresses in a saved list: one per line, or a Markdown or JSON export of ours.
  function parseLinkList(text) {
    let found = [];
    try {
      const rows = JSON.parse(text);
      if (Array.isArray(rows)) found = rows.map((r) => String((r && r.url) || r));
    } catch (e) {
      for (const line of String(text).split(/\r?\n/)) {
        const markdown = line.match(/\]\((https?:\/\/[^)\s]+)\)/);
        const bare = line.match(/https?:\/\/[^\s"<>]+/);
        if (markdown || bare) found.push(markdown ? markdown[1] : bare[0]);
      }
    }
    return Array.from(new Set(found.filter((u) => /^https?:\/\//i.test(u) && TH.isArchivable(u))));
  }

  // Two machines' notes and deletions. The newest change to a page wins; a tie keeps ours.
  function mergeNotes(mine, mineGone, theirs, theirsGone) {
    const best = new Map();
    const take = (key, at, note) => {
      if (!best.has(key) || at > best.get(key).at) best.set(key, { at, note });
    };
    for (const list of [mine, theirs]) for (const n of list) take(n.key, n.at || 0, n);
    for (const gone of [mineGone, theirsGone]) for (const [key, at] of Object.entries(gone || {})) take(key, at, null);
    const all = Array.from(best);
    return {
      notes: all.filter(([, v]) => v.note).map(([, v]) => v.note),
      // Old deletions are forgotten so the list stays within what sync can carry.
      gone: Object.fromEntries(all.filter(([, v]) => !v.note).sort((a, b) => b[1].at - a[1].at).slice(0, 200).map(([k, v]) => [k, v.at]))
    };
  }

  Object.assign(TH, { mergeNotes, parseLinkList, menuMessage, titleKey, nearDuplicates, finishedKind, dateBucket, excessTabs, trails, suggestRules, digest, siteReport, shareHtml, relatedTerms, mergeResults, parseRanking, reorder, timeline });
})(typeof globalThis !== 'undefined' ? globalThis : this);
