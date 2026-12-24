"""Browser tests. Needs the Python playwright package and its Chromium (`playwright install chromium`).

Run: python3 tests/e2e.py   (set CHROME_PATH to use a particular Chromium build)

Optional permissions cannot be accepted by automation, so the test copy of the
manifest declares them as required. The address bar and the permission prompts
are therefore not covered.
"""
import asyncio
import base64
import re
import functools
import glob
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import threading
from pathlib import Path
from urllib.parse import unquote

from playwright.async_api import async_playwright

sys.dont_write_bytecode = True

SRC = Path(__file__).resolve().parent.parent


def find_chrome() -> str | None:
	if os.environ.get('CHROME_PATH'):
		return os.environ['CHROME_PATH']
	pattern = os.path.expanduser('~/Library/Caches/ms-playwright/chromium-*/*/*.app/Contents/MacOS/*')
	found = sorted(glob.glob(pattern))
	return found[-1] if found else None


class Quiet(http.server.SimpleHTTPRequestHandler):
	def log_message(self, format, *args) -> None:
		pass


def serve(root: str) -> tuple[http.server.ThreadingHTTPServer, str]:
	server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=root))
	threading.Thread(target=server.serve_forever, daemon=True).start()
	return server, f'http://127.0.0.1:{server.server_port}/'


def build(tmp: str, memory: bool) -> str:
	ext = f'{tmp}/ext-{memory}'
	shutil.copytree(SRC, ext, ignore=shutil.ignore_patterns('.git', 'sources', 'dist', '__pycache__', 'node_modules'))
	path = Path(ext, 'manifest.json')
	manifest = json.loads(path.read_text())
	manifest['permissions'] += manifest.pop('optional_permissions')
	manifest['permissions'] = list(dict.fromkeys(manifest['permissions']))
	manifest['host_permissions'] = manifest.pop('optional_host_permissions')
	path.write_text(json.dumps(manifest))
	if memory:
		subprocess.run(['node', f'{ext}/tools/memory-permission.js', 'on', str(path)], check=True, capture_output=True)
	return ext


class Browser:
	def __init__(self, p, ext: str, profile: str) -> None:
		self.p, self.ext, self.profile = p, ext, profile
		self.errors: list[str] = []
		self.welcomed = False

	async def __aenter__(self) -> 'Browser':
		options = {'headless': False, 'accept_downloads': True, 'ignore_default_args': ['--disable-extensions'],
			'args': ['--headless=new', f'--disable-extensions-except={self.ext}', f'--load-extension={self.ext}']}
		if find_chrome():
			options['executable_path'] = find_chrome()
		self.ctx = await self.p.chromium.launch_persistent_context(self.profile, **options)
		worker = self.ctx.service_workers[0] if self.ctx.service_workers else await self.ctx.wait_for_event('serviceworker')
		self.worker = worker
		self.root = f'chrome-extension://{worker.url.split("/")[2]}/'
		self.home = await self.page('dashboard.html')
		for _ in range(20):
			welcome = [p for p in self.ctx.pages if p.url.endswith('welcome.html')]
			if welcome:
				self.welcomed = True
				await welcome[0].close()
				break
			await self.home.wait_for_timeout(100)
		return self

	async def __aexit__(self, *exc) -> None:
		await self.ctx.close()

	async def page(self, name: str):
		page = await self.ctx.new_page()
		page.on('pageerror', lambda e: self.errors.append(f'{name}: {e}'))
		page.on('console', lambda m: m.type == 'error' and self.errors.append(f'{name}: {m.text}'))
		page.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
		await page.goto(self.root + name)
		return page

	async def send(self, message: dict) -> dict:
		reply = self.home.evaluate('m => chrome.runtime.sendMessage(m)', message)
		return await asyncio.wait_for(reply, 30)

	async def db(self, store: str) -> list[dict]:
		return await self.home.evaluate(
			"""s => new Promise((ok, no) => { const o = indexedDB.open('tab-haven');
			o.onsuccess = () => { const r = o.result.transaction(s).objectStore(s).getAll();
			r.onsuccess = () => { ok(r.result); o.result.close(); }; r.onerror = no; }; })""", store)

	async def tabs(self) -> list[dict]:
		return (await self.send({'type': 'getState'}))['tabs']

	async def open(self, url: str) -> int:
		page = await self.ctx.new_page()
		await page.goto(url)
		await self.home.wait_for_timeout(250)
		return [t['id'] for t in await self.tabs() if t['url'] == url][-1]


async def tool(dash, section: str) -> None:
	if not await dash.locator('#tools[open]').count():
		await dash.click('#tools-open')
	await dash.click(f'#tools {section} summary' if section.startswith('#') else f'#tools summary:has-text("{section}")')


async def more(dash, button: str) -> None:
	await dash.click('#act-more')
	await dash.click(button)


async def check_groups_and_memory(b: Browser, base: str, memory: bool) -> None:
	for q in ('a', 'a'):
		await b.open(f'{base}?{q}')
	dash = b.home
	await dash.bring_to_front()
	await tool(dash, 'Group rules')
	await dash.select_option('#rule-match', 'title_regex')
	await dash.fill('#rule-pattern', '(')
	await dash.click('#rule-form button[type=submit]')
	assert (await b.send({'type': 'getState'}))['config']['groupRules'] == [], 'bad regex saved'
	await dash.select_option('#rule-match', 'title_contains')
	await dash.fill('#rule-pattern', 'jira')
	await dash.fill('#rule-group', 'Work')
	await dash.click('#rule-form button[type=submit]')
	await dash.wait_for_selector('#rule-list li')
	other = await dash.evaluate('async u => (await chrome.windows.create({url:[u+"?w2", u+"?w2b"]})).id', base)
	await dash.wait_for_timeout(800)
	await b.send({'type': 'applyGroupRules'})
	again = await b.send({'type': 'applyGroupRules'})
	state = await b.send({'type': 'getState'})
	web = [t for t in state['tabs'] if t['url'].startswith(base)]
	assert all(t['groupId'] != -1 for t in web), web
	assert len([g for g in state['groups'] if g['title'] == 'Work']) == 2, state['groups']
	assert sum(t['windowId'] == other for t in web) == 2, 'tabs changed window'
	assert again['groupsCreated'] == 0 and again['applied'] == 0, again
	await dash.check('#rule-list [data-rule-flag=auto]')
	await dash.wait_for_timeout(300)
	await b.open(base + '?n1')
	await dash.wait_for_timeout(800)
	assert all(t['groupId'] != -1 for t in await b.tabs() if t['url'].startswith(base)), 'auto rule missed'
	assert (await b.send({'type': 'getState'}))['duplicates']
	await dash.bring_to_front()
	await tool(dash, 'Duplicate whitelist')
	await dash.fill('#white-domain', base)
	await dash.click('#white-form button[type=submit]')
	await dash.wait_for_selector('#white-list li')
	assert not (await b.send({'type': 'getState'}))['duplicates']
	assert (await b.send({'type': 'sleepDuplicates'}))['closed'] == 0
	await b.send({'type': 'setConfig', 'patch': {'heapEnabled': True}})
	ids = [t['id'] for t in await b.tabs() if t['url'].startswith(base)][:2]
	heap = await b.send({'type': 'measureHeap', 'tabIds': ids})
	if memory:
		assert all(heap['results'][str(i)].get('usedSize', 0) > 0 for i in ids), heap
	else:
		assert 'memory:on' in heap['error'], heap
	await b.send({'type': 'setConfig', 'patch': {'groupRules': [], 'dupeWhitelist': []}})


async def check_archive(b: Browser, base: str) -> None:
	one = await b.open(base + '?arch1')
	two = await b.open(base + '?arch2')
	group = await b.home.evaluate('async i => { const g = await chrome.tabs.group({tabIds:[i]}); await chrome.tabGroups.update(g,{title:"Read"}); return g }', one)
	assert group
	window = [t for t in await b.tabs() if t['id'] == one][0]['windowId']
	done = await b.send({'type': 'archiveTabs', 'tabIds': [one, two]})
	assert done['archived'] == 2, done
	rows = {r['url']: r for r in await b.db('archive')}
	saved = rows[base + '?arch1']
	assert saved['title'] == 'Jira board' and saved['groupTitle'] == 'Read' and saved['windowId'] == window and saved['archivedAt']
	assert not [t for t in await b.tabs() if 'arch' in t['url']]

	library = await b.page('library.html#archive')
	await library.fill('#archive-filter', 'arch1')
	await library.click('#archive-list [data-restore]')
	await library.wait_for_selector('#toast:not([hidden])')
	await library.wait_for_timeout(600)
	back = [t for t in await b.tabs() if t['url'] == base + '?arch1']
	assert back and back[0]['windowId'] == window and back[0]['groupId'] != -1, back
	assert len(await b.db('archive')) == 1
	assert (await b.send({'type': 'undoBatch', 'batchId': done['batchId']}))['restored'] == 1
	assert await b.db('archive') == []

	await b.home.bring_to_front()
	await b.home.reload()
	await b.home.wait_for_timeout(500)
	target = [t for t in await b.tabs() if t['url'] == base + '?arch2'][0]['id']
	await b.home.check(f'.row-check[data-id="{target}"]')
	await b.home.click('#act-archive')
	await b.home.wait_for_selector('#toast-undo:not([hidden])')
	await b.home.click('#toast-undo')
	await b.home.wait_for_timeout(600)
	restored = [t for t in await b.tabs() if t['url'] == base + '?arch2']
	assert restored, 'dashboard undo failed'
	# The export lists what the dashboard shows, so wait for it to catch up.
	await b.home.wait_for_selector(f'.row-check[data-id="{restored[0]["id"]}"]', state='attached')
	await tool(b.home, '#export-panel')
	await b.home.select_option('#export-format', 'json')
	async with b.home.expect_download() as info:
		await b.home.click('#export-download')
	exported = json.loads(Path(await (await info.value).path()).read_text())
	assert any(r['url'] == base + '?arch2' for r in exported), (restored, [r['url'][-8:] for r in exported], [(t['url'][-8:], t['status']) for t in await b.tabs()])
	await library.close()


async def check_auto_archive_and_triage(b: Browser, base: str) -> None:
	stale = await b.open(base + '?stale')
	await b.open(base + '?fresh')
	await b.home.bring_to_front()
	# Age one page by editing its stored record, as if last used a month ago.
	library = await b.page('library.html#settings')
	# Let the activation refreshes settle, or one can write the old age back over this edit.
	await library.wait_for_timeout(500)
	old = 'async u => { const old = Date.now() - 30 * TH.DAY; await THDB.put("ages", {key: TH.urlKey(u), firstSeen: old, lastUsed: old, reviewedAt: 0}) }'
	await library.evaluate(old, base + '?stale')
	await b.worker.evaluate('() => chrome.storage.session.set({thSessionStart: Date.now() + 3600000})')
	preview = await b.send({'type': 'autoArchivePreview'})
	assert [t['id'] for t in preview['tabs']] == [stale], preview
	assert (await b.send({'type': 'runAutoArchive'}))['archived'] == 0, 'ran while off'
	state = await b.send({'type': 'getState'})
	assert state['firstSeen'][str(stale)] < state['now'] - 29 * 86400000, 'stored age not used'
	await library.check('[data-setting=autoArchiveEnabled]')
	await library.wait_for_timeout(300)
	assert (await b.send({'type': 'runAutoArchive'}))['archived'] == 1
	await library.click('[data-nav=archive]')
	await library.wait_for_selector('#week-batches [data-undo]')
	assert 'this week: 1' in await library.inner_text('#week-summary')
	await library.click('#week-batches [data-undo]')
	await library.wait_for_timeout(600)
	assert [t for t in await b.tabs() if t['url'] == base + '?stale'], 'auto undo failed'
	await b.send({'type': 'setConfig', 'patch': {'autoArchiveEnabled': False}})

	await library.bring_to_front()
	await library.click('[data-nav=triage]')
	await library.wait_for_selector('#triage-card h2')
	first = (await b.send({'type': 'triage'}))['tabs'][0]['url']
	await library.keyboard.press('k')
	await library.wait_for_timeout(500)
	assert first not in [t['url'] for t in (await b.send({'type': 'triage'}))['tabs']], 'keep did not stick'
	count = len(await b.db('archive'))
	await library.keyboard.press('a')
	await library.wait_for_timeout(700)
	assert len(await b.db('archive')) == count + 1, 'triage archive'
	total = len(await b.tabs())
	await library.keyboard.press('c')
	await library.wait_for_timeout(600)
	assert len(await b.tabs()) == total - 1, 'triage close'
	await library.close()


async def check_notes_snooze_nudge_search(b: Browser, base: str) -> None:
	first = await b.open(base + '?n=1')
	await b.send({'type': 'setNote', 'url': base + '?n=1', 'note': 'quarterly zebra figures'})
	assert (await b.send({'type': 'getState'}))['notes'][str(first)] == 'quarterly zebra figures'
	hits = (await b.send({'type': 'search', 'query': 'zebra'}))['results']
	assert hits and hits[0]['source'] == 'open', hits

	second = await b.open(base + '?n=1')
	assert (await b.send({'type': 'nudge', 'tabId': second}))['other']['id'] == first
	assert await b.home.evaluate('i => chrome.action.getBadgeText({tabId: i})', second) == 'dup'
	assert (await b.send({'type': 'jumpToDuplicate', 'tabId': second}))['ok']
	assert [t['id'] for t in await b.tabs() if t['url'] == base + '?n=1'] == [first]

	assert 'error' in await b.send({'type': 'snoozeTabs', 'tabIds': [first], 'wakeAt': 1})
	soon = await b.home.evaluate('Date.now() + 1500')
	assert (await b.send({'type': 'snoozeTabs', 'tabIds': [first], 'wakeAt': soon}))['snoozed'] == 1
	assert (await b.send({'type': 'search', 'query': 'zebra'}))['results'][0]['source'] == 'snoozed'
	await b.home.wait_for_timeout(1700)
	await b.worker.evaluate('() => wakeSnoozed((s) => s.wakeAt <= Date.now())')
	await b.home.wait_for_timeout(500)
	assert [t for t in await b.tabs() if t['url'] == base + '?n=1'] and await b.db('snoozed') == []

	await b.home.evaluate('u => chrome.bookmarks.create({title: "Walrus manual", url: u})', base + '?bm')
	await b.home.evaluate('u => chrome.history.addUrl({url: u})', base + '?walrus-visit')
	sources = {r['source'] for r in (await b.send({'type': 'search', 'query': 'walrus'}))['results']}
	assert sources == {'bookmark', 'history'}, sources


async def check_text_snapshots_bookmarks_backup(b: Browser, base: str) -> None:
	await b.open(base + 'story.html')
	assert (await b.send({'type': 'search', 'query': 'pangolin'}))['results'] == [], 'indexed while off'
	await b.send({'type': 'setConfig', 'patch': {'textIndexEnabled': True, 'textExclude': []}})
	assert (await b.send({'type': 'indexAllTabs'}))['indexed'] > 0
	hit = (await b.send({'type': 'search', 'query': 'pangolin'}))['results']
	assert hit and 'pangolin' in hit[0]['snippet'], hit
	await b.send({'type': 'setConfig', 'patch': {'textExclude': ['127.0.0.1']}})
	assert await b.db('pages') == [], 'excluded domain kept'
	await b.send({'type': 'setConfig', 'patch': {'textIndexEnabled': False}})

	web = len([t for t in await b.tabs() if t['url'].startswith('http')])
	snap = await b.send({'type': 'takeSnapshot'})
	assert snap['saved']
	assert (await b.send({'type': 'restoreSnapshot', 'id': snap['id']}))['opened'] == web
	await b.home.wait_for_timeout(500)
	before = len(await b.db('snapshots'))
	extra = [t['id'] for t in await b.tabs() if t['url'].startswith('http')][-5:]
	await b.send({'type': 'closeTabs', 'tabIds': extra})
	assert len(await b.db('snapshots')) == before + 1, 'no snapshot before bulk close'

	for title, url in (('Dup one', 'dupbm'), ('Dup two', 'dupbm'), ('Gone', 'missing.html')):
		await b.home.evaluate('([t,u]) => chrome.bookmarks.create({title: t, url: u})', [title, base + url])
		await b.home.wait_for_timeout(20)
	library = await b.page('library.html#bookmarks')
	await library.click('#bm-duplicates')
	await library.wait_for_selector('#bm-list li')
	assert await library.locator('#bm-list li').count() == 1
	await library.check('#bm-all')
	await library.click('#bm-archive')
	await library.wait_for_selector('#toast-undo:not([hidden])')
	count = 'async () => (await chrome.bookmarks.search({})).filter(b => b.url && b.url.endsWith("dupbm")).length'
	assert await library.evaluate(count) == 1
	await library.click('#toast-undo')
	await library.wait_for_timeout(500)
	assert await library.evaluate(count) == 2, 'bookmark undo'

	# Link checking skips private addresses, so the test server stands in for a public one.
	await library.evaluate('TH.isPublicHttpUrl = () => true')
	verdicts = await library.evaluate("""async u => { const out = {};
		await checkLinks([{url: u + 'story.html'}, {url: u + 'missing.html'}], new AbortController().signal,
			(i, r) => out[i.url.split('/').pop()] = r.verdict); return out }""", base)
	assert verdicts == {'story.html': 'ok', 'missing.html': 'dead'}, verdicts

	backup = await b.send({'type': 'exportData'})
	backup['config'].update(heapEnabled=False, textIndexEnabled=True, autoArchiveEnabled=True, autoArchiveDays=21)
	result = await b.send({'type': 'importData', 'text': json.dumps(backup)})
	config = (await b.send({'type': 'getState'}))['config']
	assert 'error' not in result and config['autoArchiveDays'] == 21, result
	assert not config['textIndexEnabled'] and not config['autoArchiveEnabled'], 'import granted consent'
	await library.close()


async def check_mirror_and_organizer(b: Browser, base: str) -> None:
	tree = 'async () => await chrome.bookmarks.getTree()'
	shape = '''async () => { const walk = (n) => n.url ? n.title : [n.title, (n.children || []).map(walk)];
		return JSON.stringify(walk((await chrome.bookmarks.getTree())[0])) }'''
	copies = 'async u => (await chrome.bookmarks.search({url: u})).length'
	one = await b.open(base + '?mirror1')
	await b.send({'type': 'archiveTabs', 'tabIds': [one]})
	assert await b.home.evaluate(copies, base + '?mirror1') == 0, 'mirrored while off'
	library = await b.page('library.html#bookmarks')
	await library.check('#mirror-enabled')
	await library.wait_for_selector('#mirror-status:text("On.")')
	assert await b.home.evaluate(copies, base + '?mirror1') == 1, 'backfill'
	two = await b.open(base + '?mirror2')
	done = await b.send({'type': 'archiveTabs', 'tabIds': [two]})
	assert await b.home.evaluate(copies, base + '?mirror2') == 1, 'new archive not mirrored'
	await b.send({'type': 'undoBatch', 'batchId': done['batchId']})
	assert await b.home.evaluate(copies, base + '?mirror2') == 0, 'copy kept after restore'

	await b.home.evaluate('''async u => {
		const bar = (await chrome.bookmarks.getTree())[0].children[0].id;
		const folder = async (parentId, title) => (await chrome.bookmarks.create({parentId, title})).id;
		const a = await folder(bar, 'Recipes'), c = await folder(bar, 'recipes');
		for (const [p, t] of [[a, 'r1'], [a, 'r2'], [c, 'r3'], [c, 'r4'], [c, 'r5'], [bar, 'loose zebu one'], [bar, 'keep me'], [bar, 'loose zebu two']])
			await chrome.bookmarks.create({parentId: p, title: t, url: u + t.replaceAll(' ', '-')});
		await folder(await folder(bar, 'Hollow'), 'Inner');
	}''', base + '?org=')
	await b.send({'type': 'setConfig', 'patch': {'groupRules': [{'match': 'title_contains', 'pattern': 'zebu', 'groupName': 'Animals'}]}})
	await library.reload()
	await library.wait_for_selector('#bm-tree details')

	for button, check in (('#org-file', 'Animals'), ('#org-empty', 'Hollow'), ('#org-merge', 'ecipes')):
		before = await b.home.evaluate(shape)
		await library.click(button)
		await library.wait_for_selector('#org-list li')
		assert check in await library.inner_text('#org-list'), button
		assert await b.home.evaluate(shape) == before, 'preview changed bookmarks'
		await library.click('#org-apply')
		await library.wait_for_selector('#org-status:text("Done")')
		after = await b.home.evaluate(shape)
		assert after != before, button
		if button == '#org-file':
			assert '["Animals",["loose zebu one","loose zebu two"]]' in after, after
		if button == '#org-empty':
			assert 'Hollow' not in after and 'Tab Haven' in after, after
		if button == '#org-merge':
			assert after.lower().count('"recipes"') == 1 and all(f'"r{n}"' in after for n in range(1, 6)), after
		await library.click('#org-undo')
		await library.wait_for_selector('#org-status:text("Undone")')
		assert await b.home.evaluate(shape) == before, f'undo not exact for {button}: {await b.home.evaluate(shape)} != {before}'
	assert not await library.is_visible('#bm-grant') and not await library.is_visible('#bm-stop'), 'hidden buttons shown'
	copied = len(await b.home.evaluate('async () => await chrome.bookmarks.search({})'))
	await b.send({'type': 'importData', 'text': json.dumps(await b.send({'type': 'exportData'}))})
	assert (await b.send({'type': 'mirrorBackfill'}))['added'] == 0, 'import forgot mirrored entries'
	assert len(await b.home.evaluate('async () => await chrome.bookmarks.search({})')) == copied
	await library.fill('#bm-filter', 'zebu')
	assert await library.locator('#bm-tree li').count() == 2
	await library.fill('#bm-filter', '')
	await library.locator('#bm-tree summary', has_text='Bookmarks').first.click()
	await library.wait_for_selector('#bm-tree details[open] li, #bm-tree details[open] details')
	if os.environ.get('SHOTS'):
		await library.set_viewport_size({'width': 1000, 'height': 900})
		await library.click('#org-file')
		await library.wait_for_selector('#org-list li')
		await library.screenshot(path=f"{os.environ['SHOTS']}/organizer.png", full_page=True)
	await b.send({'type': 'setConfig', 'patch': {'bookmarkMirror': False, 'groupRules': []}})
	await library.close()


async def check_links_and_topics(b: Browser, base: str) -> None:
	ids = [await b.open(f'{base}?topic{n}') for n in (1, 2, 3)]
	await b.home.evaluate('async i => { const g = await chrome.tabs.group({tabIds: [i]}); await chrome.tabGroups.update(g, {title: "Solo"}) }', ids[2])
	dash = await b.page('dashboard.html')
	await dash.wait_for_selector(f'.row-check[data-id="{ids[0]}"]')
	await dash.evaluate('() => { window.copied = ""; navigator.clipboard.writeText = async (t) => { window.copied = t } }')
	await tool(dash, '#export-panel')
	await dash.click('#export-copy')
	everything = (await dash.evaluate('window.copied')).split('\n')
	web = {t['url'] for t in await b.tabs() if t['url'].startswith('http')}
	assert set(everything) == web and len(everything) == len(web), everything
	await dash.select_option('#export-scope', 'group:Solo')
	await dash.click('#export-copy')
	assert await dash.evaluate('window.copied') == f'{base}?topic3'
	await dash.click('#tools-close')
	await dash.check(f'.row-check[data-id="{ids[0]}"]')
	await dash.check(f'.row-check[data-id="{ids[1]}"]')
	await more(dash, '#act-export')
	await dash.click('#export-copy')
	assert sorted((await dash.evaluate('window.copied')).split('\n')) == [f'{base}?topic1', f'{base}?topic2']
	async with dash.expect_download() as info:
		await dash.click('#export-download')
	assert (await info.value).suggested_filename == 'tabs.txt'

	await tool(dash, '#topic-panel')
	await dash.evaluate('() => { delete window.LanguageModel; window.LanguageModel = undefined }')
	await dash.click('#topic-suggest')
	assert 'not available' in await dash.inner_text('#topic-status')
	# The model is the one thing faked here.
	await dash.evaluate('''() => { window.LanguageModel = {
		availability: async () => 'available',
		create: async () => ({ prompt: async (text) => { window.asked = text;
			const n = text.split('\\n').filter(l => /^\\d+\\. /.test(l)).map(l => parseInt(l));
			return JSON.stringify({groups: [{name: 'Herons', tabs: n.concat(99)}]}) } }) } }''')
	await dash.click('#topic-suggest')
	await dash.wait_for_selector('#topic-list li')
	assert not [t for t in await b.tabs() if t['id'] in ids[:2] and t['groupId'] != -1], 'preview grouped tabs'
	await dash.click('#topic-apply')
	await dash.wait_for_selector('#topic-undo:not([hidden])')
	state = await b.send({'type': 'getState'})
	herons = [g['id'] for g in state['groups'] if g['title'] == 'Herons']
	assert herons and all(t['groupId'] in herons for t in state['tabs'] if t['id'] in ids[:2]), state['groups']
	assert [t for t in state['tabs'] if t['id'] == ids[2]][0]['groupId'] not in herons
	await dash.click('#topic-undo')
	await dash.wait_for_timeout(600)
	assert all(t['groupId'] == -1 for t in await b.tabs() if t['id'] in ids[:2])
	real = await b.home.evaluate('async () => window.LanguageModel ? await LanguageModel.availability() : "absent"')
	print('   built-in model in this test browser:', real)
	await dash.close()


async def check_group_sorting(b: Browser, base: str) -> None:
	win = await b.home.evaluate('async u => (await chrome.windows.create({url: ["left","delta","alpha","charlie","bravo","right","zulu","yankee"].map(n => u + "sort=" + n)})).id', base)
	await b.home.wait_for_timeout(1200)

	async def strip() -> list[tuple[str, int]]:
		tabs = sorted((t for t in await b.tabs() if t['windowId'] == win), key=lambda t: t['index'])
		return [(t['url'].split('=')[-1], t['groupId']) for t in tabs if 'sort=' in t['url']]

	ids = {t['url'].split('=')[-1]: t['id'] for t in await b.tabs() if t['windowId'] == win}
	make = 'async ([w, i, n]) => { const g = await chrome.tabs.group({tabIds: i, createProperties: {windowId: w}}); await chrome.tabGroups.update(g, {title: n}); return g }'
	first = await b.home.evaluate(make, [win, [ids[n] for n in ('delta', 'alpha', 'charlie', 'bravo')], 'SortMe'])
	second = await b.home.evaluate(make, [win, [ids[n] for n in ('zulu', 'yankee')], 'Other'])
	# Page titles are identical here, so give the tabs distinct ones.
	for page in b.ctx.pages:
		if 'sort=' in page.url:
			await page.evaluate('t => { document.title = t }', page.url.split('=')[-1])
	await b.home.wait_for_timeout(500)
	start = await strip()
	names = lambda s: [n for n, _ in s]

	dash = await b.page('dashboard.html')
	await tool(dash, '#sort-panel')
	await dash.select_option('#sort-group', str(first))
	await dash.select_option('#sort-how', 'title')
	await dash.click('#sort-apply')
	await dash.wait_for_selector('#sort-undo:not([hidden])')
	after = await strip()
	assert names(after) == ['left', 'alpha', 'bravo', 'charlie', 'delta', 'right', 'zulu', 'yankee'], after
	assert [g for _, g in after] == [g for _, g in start], 'group membership changed'
	await dash.click('#sort-undo')
	await dash.wait_for_selector('#sort-status:text("Previous order restored")')
	assert await strip() == start, (await strip(), start)

	result = await b.send({'type': 'sortGroups', 'groupIds': [first, second], 'how': 'title'})
	assert result['sorted'] == 2 and not result['failed'], result
	assert names(await strip()) == ['left', 'alpha', 'bravo', 'charlie', 'delta', 'right', 'yankee', 'zulu']
	assert (await b.send({'type': 'sortGroups', 'groupIds': [first, second], 'how': 'title'}))['sorted'] == 0

	panel = await b.page('sidepanel.html')
	box = panel.locator('details[data-name="SortMe"]')
	assert not await box.evaluate('d => d.open'), 'side panel groups should start folded'
	await box.locator('summary').first.click()
	await box.locator('[data-sort]').select_option('stale')
	await panel.wait_for_timeout(800)
	assert [g for _, g in await strip()] == [g for _, g in start], 'side panel sort broke groups'
	await panel.close()
	await dash.close()
	await b.home.evaluate('w => chrome.windows.remove(w)', win)


async def check_menus(b: Browser, base: str) -> None:
	# Native menus cannot be clicked by automation, so the click handler is called with what Chrome passes it.
	missing = await b.worker.evaluate('''async () => { const out = [];
		for (const m of TH.menuItems()) await chrome.contextMenus.update(m.id, {}).catch(() => out.push(m.id)); return out }''')
	assert missing == [], f'menus not registered: {missing}'
	run = 'async ([id, tabId, link]) => runMenu({menuItemId: id, linkUrl: link}, await chrome.tabs.get(tabId))'
	badge = 'i => chrome.action.getBadgeText({tabId: i})'

	async def click(item: str, tab: int, link: str | None = None) -> None:
		await b.worker.evaluate(run, [item, tab, link])

	one = await b.open(base + '?menu1')
	two = await b.open(base + '?menu2')
	await click('sort:title', one)
	assert await b.home.evaluate(badge, one) == 'no', 'sorting an ungrouped tab should say no'
	await b.home.evaluate('async i => { await chrome.tabs.group({tabIds: i}) }', [two, one])
	await click('sort:stale', one)
	assert await b.home.evaluate(badge, one) == 'ok'

	page = [p for p in b.ctx.pages if p.url.endswith('?menu1')][0]
	await b.ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base.rstrip('/'))
	await page.bring_to_front()
	await click('copy-group', one)
	copied = await page.evaluate('navigator.clipboard.readText()')
	assert sorted(copied.split('\n')) == [base + '?menu1', base + '?menu2'], copied

	other = await b.home.evaluate('async u => { const w = await chrome.windows.create({url: u}); const g = await chrome.tabs.group({tabIds: w.tabs.map(t => t.id), createProperties: {windowId: w.id}}); return w.id }',
		[base + '?far1', base + '?far2'])
	collapsed = 'async () => (await chrome.tabGroups.query({})).map(g => g.collapsed)'
	for item, want in [('collapse-groups', True), ('expand-groups', False), ('collapse-groups:toolbar', True), ('expand-groups:toolbar', False)]:
		await click(item, one)
		states = await b.home.evaluate(collapsed)
		assert len(states) >= 2 and all(s is want for s in states), (item, states)
	assert await b.home.evaluate(badge, one) == 'ok'
	await b.home.evaluate('w => chrome.windows.remove(w)', other)

	await click('whitelist', one)
	await click('no-archive', one)
	config = (await b.send({'type': 'getState'}))['config']
	assert '127.0.0.1' in config['dupeWhitelist'] and '127.0.0.1' in config['archiveExclude'], config
	await b.send({'type': 'setConfig', 'patch': {'dupeWhitelist': [], 'archiveExclude': []}})

	await click('save-link', one, base + '?linked')
	await click('save-link', one, base + '?linked')
	await click('save-link', one, 'javascript:alert(1)')
	saved = [r for r in await b.db('archive') if r['reason'] == 'link']
	assert [r['url'] for r in saved] == [base + '?linked'], saved

	await click('snooze:tomorrow', two)
	assert [s['url'] for s in await b.db('snoozed')] == [base + '?menu2']
	await click('archive', one)
	assert base + '?menu1' in [r['url'] for r in await b.db('archive')]
	assert not [t for t in await b.tabs() if t['id'] in (one, two)]
	await b.send({'type': 'wakeSnoozed', 'ids': [s['id'] for s in await b.db('snoozed')]})

	keep = await b.open(base + '?twin')
	await b.open(base + '?twin')
	await b.open(base + '?front')
	snaps = len(await b.db('snapshots'))
	front = [t['id'] for t in await b.tabs() if t['url'] == base + '?front'][0]
	assert keep != front
	await click('close-dupes', front)
	assert len([t for t in await b.tabs() if t['url'] == base + '?twin']) == 1
	assert len(await b.db('snapshots')) == snaps + 1 or len(await b.db('snapshots')) == 30, 'no snapshot before menu close'


async def check_page_markdown(b: Browser, base: str) -> None:
	tab = await b.open(base + 'article.html')
	out = await b.send({'type': 'pageMarkdown', 'tabId': tab})
	assert 'error' not in out, out
	md = out['markdown']
	assert out['filename'] == 'Otters-A-Field-Guide.md', out['filename']
	assert md.startswith('# Otters: A Field Guide\n\nSource: <' + base + 'article.html>\n'), md[:200]
	assert md.count('# Otters: A Field Guide') == 1, 'title repeated'
	for want in ('## Habits', 'They are **very** playful and *quick*.', f'[a river]({base}river.html)', '- swim\n- dive\n  - deeply',
			'1. first\n2. second', '> Hold hands while sleeping.', '```python\nif  x:\n    print("`hi`")\n```', 'Use `ls -l` here.',
			'1. install\n   ```\n   def f():\n       return 1\n\n   f()\n   ```', '> ```\n>   indented\n> ```',
			'| Species | Size |\n| --- | --- |\n| Sea \\| river | big |', '![An otter][img-', '\\# not a heading', '1\\. not a list', 'a\\*b\\_c \\<tag>'):
		assert want in md, f'missing {want!r} in:\n{md}'
	for unwanted in ('SITE MENU', 'FOOTER TEXT', 'SECRET', 'alert(', 'javascript:', 'Subscribe'):
		assert unwanted not in md, f'{unwanted} leaked:\n{md}'

	page = [p for p in b.ctx.pages if p.url.endswith('article.html')][0]
	async with page.expect_download() as info:
		await b.worker.evaluate('async i => runMenu({menuItemId: "save-markdown"}, await chrome.tabs.get(i))', tab)
	saved = await info.value
	assert saved.suggested_filename == out['filename'] and Path(await saved.path()).read_text() == md

	dash = await b.page('dashboard.html')
	await dash.wait_for_selector(f'.row-check[data-id="{tab}"]')
	other = await b.open(base + 'story.html')
	await dash.reload()
	await dash.wait_for_selector(f'.row-check[data-id="{other}"]')
	await dash.check(f'.row-check[data-id="{tab}"]')
	await dash.check(f'.row-check[data-id="{other}"]')
	async with dash.expect_download() as info:
		await more(dash, '#act-pages')
	both = Path(await (await info.value).path()).read_text()
	assert '## Habits' in both and 'pangolin' in both and '\n---\n' in both
	internal = [t['id'] for t in await b.tabs() if t['url'].startswith('chrome-extension')][0]
	assert 'error' in await b.send({'type': 'pageMarkdown', 'tabId': internal})
	await dash.close()


async def check_page_pictures(b: Browser, base: str) -> None:
	tab = await b.open(base + 'pictures.html')
	await b.home.wait_for_timeout(800)
	out = await b.send({'type': 'pageMarkdown', 'tabId': tab})
	assert 'error' not in out, out
	md = out['markdown']
	body = md.split('\n[img-')[0]
	data = dict(re.findall(r'^\[(img-[^\]]+)\]: (\S+)$', md, re.M))
	used = {alt: data[label] for alt, label in re.findall(r'!\[([^\]]*)\]\[(img-[^\]]+)\]', body)}
	await b.home.wait_for_timeout(1500)
	saved_files = await b.worker.evaluate('async () => (await chrome.downloads.search({})).map(d => ({url: d.url, path: d.filename, state: d.state}))')
	assert set(used) == {'An otter', '', 'Far away', 'Gone', 'Flow chart', 'diagram'}, used.keys()
	for alt in ('An otter', '', 'Far away', 'diagram'):
		assert re.fullmatch(r'Pictures-images/[0-9a-f]{16}\.png', used[alt]), (alt, used[alt][:60])
	assert used['Gone'] == base + 'gone.png', used['Gone']
	assert re.fullmatch(r'Pictures-images/[0-9a-f]{16}\.svg', used['Flow chart']), used['Flow chart']
	wrote = [d for d in saved_files if d['url'].startswith('data:image/svg')]
	assert wrote and all(d['state'] == 'complete' for d in saved_files), saved_files
	svg = base64.b64decode(wrote[0]['url'].split('base64,')[1]).decode()
	assert 'start here' in svg and 'rgb(1, 2, 3)' in svg and 'xmlns="http://www.w3.org/2000/svg"' in svg, svg
	assert 'pixel' not in md
	page = [p for p in b.ctx.pages if p.url.endswith('pictures.html')][0]
	async with page.expect_download() as info:
		await b.worker.evaluate('async i => runMenu({menuItemId: "save-markdown"}, await chrome.tabs.get(i))', tab)
	assert Path(await (await info.value).path()).read_text() == md
	# Without the downloads permission the pictures travel inside the file.
	await b.worker.evaluate('() => { globalThis.kept = chrome.downloads; chrome.downloads = undefined }')
	inline = (await b.send({'type': 'pageMarkdown', 'tabId': tab}))['markdown']
	await b.worker.evaluate('() => { chrome.downloads = globalThis.kept }')
	assert inline.count(']: data:image/') == 5, inline[-600:]
	await page.close()


async def check_hostile_pictures(b: Browser, base: str) -> None:
	# Saved drawings are files the reader may open in a browser, so nothing in them may run.
	tab = await b.open(base + 'story.html')
	page = [p for p in b.ctx.pages if p.url.endswith('story.html')][-1]
	await page.evaluate('''() => {
		const bad = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xhtml" width="90" height="90" onload="alert(1)"><x:script>alert(2)</x:script><script>alert(3)</script><a href=" java&#9;script:alert(4)"><text y="20">linked</text></a><foreignObject><x:iframe src="https://e.invalid"/></foreignObject><text y="60">kept words</text></svg>';
		document.body.innerHTML = '<p>words</p><img alt="file" width="90" height="90" src="data:image/svg+xml,' + encodeURIComponent(bad) + '">'
			+ '<svg width="90" height="90" aria-label="inline" onclick="alert(5)"><script>alert(6)</script><text y="20">inline words</text></svg>'
			+ Array.from({length: 150}, (_, i) => '<canvas width="60" height="60" aria-label="c' + i + '"></canvas>').join('');
		document.querySelectorAll('canvas').forEach((c, i) => c.getContext('2d').fillText(String(i), 5, 20));
	}''')
	await b.worker.evaluate('() => { globalThis.kept = chrome.downloads; chrome.downloads = undefined }')
	md = (await b.send({'type': 'pageMarkdown', 'tabId': tab}))['markdown']
	await b.worker.evaluate('() => { chrome.downloads = globalThis.kept }')
	svgs = [base64.b64decode(d).decode() for d in re.findall(r'data:image/svg\+xml;base64,(\S+)', md)]
	assert len(svgs) == 2, md[-400:]
	for svg in svgs:
		assert not re.search(r'script|onload|onclick|alert|iframe', svg, re.I), svg
	assert 'kept words' in svgs[0] and 'inline words' in svgs[1], svgs
	# Only so many pictures are saved; the rest are counted, not silently lost.
	assert md.count(']: data:') == 100, md.count(']: data:')
	assert '52 more pictures' in md, md[-300:]
	await page.close()


async def check_add_to_group(b: Browser, base: str) -> None:
	make = 'async u => (await chrome.windows.create({url: u})).id'
	first = await b.home.evaluate(make, [f'{base}?gh={n}' for n in ('a', 'b', 'c', 'd', 'e')])
	second = await b.home.evaluate(make, [f'{base}?gh={n}' for n in ('x', 'y')])
	await b.home.wait_for_timeout(1500)
	ids = {t['url'].split('gh=')[-1]: t['id'] for t in await b.tabs() if 'gh=' in t['url']}
	old = await b.home.evaluate('async ([w, i]) => { const g = await chrome.tabs.group({tabIds: i, createProperties: {windowId: w}}); await chrome.tabGroups.update(g, {title: "Old", color: "red"}); return g }',
		[first, [ids['b'], ids['c'], ids['d']]])

	async def layout() -> list[tuple]:
		state = await b.send({'type': 'getState'})
		titles = {g['id']: g['title'] for g in state['groups']}
		tabs = sorted((t for t in state['tabs'] if 'gh=' in t['url']), key=lambda t: (t['windowId'] != first, t['windowId'], t['index']))
		return [(t['url'].split('gh=')[-1], t['windowId'] == first, titles.get(t['groupId'], '')) for t in tabs]

	start = await layout()
	dash = await b.page('dashboard.html')

	async def select(*names: str) -> None:
		await dash.bring_to_front()
		await dash.reload()
		await dash.wait_for_selector(f'.row-check[data-id="{ids["x"]}"]')
		await dash.wait_for_timeout(300)
		for n in names:
			await dash.check(f'.row-check[data-id="{ids[n]}"]')

	async def undo(label: str) -> None:
		await dash.click('#toast-undo')
		await dash.wait_for_timeout(1500)
		assert await layout() == start, f'undo after {label}: {await layout()} != {start}'

	# Search, select what is shown, and make one group gathered in one window.
	await select()
	await dash.fill('#search', 'gh=')
	await dash.wait_for_timeout(500)
	await dash.check('#check-master')
	await dash.wait_for_timeout(300)
	await dash.select_option('#act-group', 'new')
	await dash.fill('#group-name', 'GitHub')
	await dash.select_option('#group-color', 'cyan')
	await dash.select_option('#group-window', str(first))
	await dash.click('#group-dialog button[value=create]')
	await dash.wait_for_selector('#toast-undo:not([hidden])')
	now = await layout()
	assert len(now) == 7 and all(w and g == 'GitHub' for _, w, g in now), now
	assert [g['color'] for g in (await b.send({'type': 'getState'}))['groups'] if g['title'] == 'GitHub'] == ['cyan']
	# That emptied the second window; undo has to rebuild it.
	await dash.click('#toast-undo')
	await dash.wait_for_timeout(2000)
	rebuilt = await layout()
	assert rebuilt == start, f'{rebuilt} != {start}'
	state = await b.send({'type': 'getState'})
	second = [t['windowId'] for t in state['tabs'] if t['id'] == ids['x']][0]
	old = [g['id'] for g in state['groups'] if g['title'] == 'Old'][0]

	# A single tab, and part of a group, into an existing group from another window.
	await select('x')
	await dash.select_option('#act-group', str(old))
	await dash.wait_for_selector('#toast-undo:not([hidden])')
	assert ('x', True, 'Old') in await layout()
	await undo('add to existing')

	await select('a', 'c', 'd')
	await dash.select_option('#act-group', 'new')
	await dash.fill('#group-name', 'Part')
	await dash.click('#group-dialog button[value=create]')
	await dash.wait_for_selector('#toast-undo:not([hidden])')
	assert sorted(n for n, _, g in await layout() if g == 'Part') == ['a', 'c', 'd']
	await undo('regroup')

	await select('b', 'x')
	await dash.select_option('#act-group', 'new')
	await dash.fill('#group-name', 'Each')
	await dash.select_option('#group-window', 'each')
	await dash.click('#group-dialog button[value=create]')
	await dash.wait_for_selector('#toast-undo:not([hidden])')
	assert sorted((n, w) for n, w, g in await layout() if g == 'Each') == [('b', True), ('x', False)]
	await undo('one per window')

	assert 'error' in await b.send({'type': 'addToGroup', 'tabIds': [ids['a']], 'name': ' '})
	await dash.close()
	for w in (first, second):
		await b.home.evaluate('w => chrome.windows.remove(w).catch(() => {})', w)


async def check_updates(b: Browser, base: str) -> None:
	import json as j
	old, new = 'a' * 40, 'b' * 40
	git = Path(b.ext, '.git', 'refs', 'heads')
	git.mkdir(parents=True, exist_ok=True)
	Path(b.ext, '.git', 'HEAD').write_text('ref: refs/heads/main\n')
	(git / 'main').write_text(old + '\n')
	Path(b.ext, '.git', 'packed-refs').write_text('# pack-refs\n')
	answers = {'status': 200, 'body': {'ahead_by': 1, 'behind_by': 0, 'commits': [{'commit': {'message': 'Shiny <b>new</b> thing'}}]}}
	asked: list[str] = []

	async def github(route) -> None:
		asked.append(route.request.url)
		await route.fulfill(status=answers['status'], body=j.dumps(answers['body']), content_type='application/json', headers={'access-control-allow-origin': '*'})

	await b.ctx.route('https://api.github.com/**', github)
	dev = await b.ctx.new_page()
	await dev.goto('chrome://extensions')
	await dev.evaluate('() => chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode: true})')
	await dev.close()
	# Load once from the new folder state so the loaded commit is recorded.
	await b.home.evaluate('c => chrome.storage.session.set({thLoadedCommit: c})', old)
	dash = await b.page('dashboard.html')
	assert asked == [], 'GitHub contacted without being asked'
	await dash.click('.open-updates')
	await dash.wait_for_selector(':text("1 newer change(s) on GitHub")')
	assert asked == [f'https://api.github.com/repos/nyimbi/tab-haven/compare/{old}...main'], asked
	assert await dash.locator('#update-changes li').all_inner_texts() == ['Shiny <b>new</b> thing']

	assert all('ERR_FILE_NOT_FOUND' not in e for e in b.errors), b.errors
	(git / 'main').write_text(new + '\n')
	answers['body'] = {'ahead_by': 0, 'behind_by': 0, 'commits': []}
	await dash.click('#update-check')
	await dash.wait_for_selector(':text("changed since Tab Haven loaded")')
	answers['status'] = 403
	await dash.click('#update-check')
	await dash.wait_for_selector(':text("limiting requests")')
	b.errors[:] = [e for e in b.errors if '403' not in e]

	await dash.click('#update-reload')
	back = []
	for _ in range(40):
		await asyncio.sleep(0.5)
		back = [p for p in b.ctx.pages if p.url.endswith('/dashboard.html') and not p.is_closed()]
		if back:
			break
	assert back, f'dashboard did not come back: {[p.url for p in b.ctx.pages]}'
	page = back[-1]
	assert await page.evaluate('async () => (await chrome.storage.session.get("thLoadedCommit")).thLoadedCommit') == new
	assert not await page.evaluate('async () => (await chrome.storage.local.get("thReopen")).thReopen')
	missing = await page.evaluate('''async () => { const out = []; await new Promise(r => setTimeout(r, 1000));
		for (const id of ['archive', 'collapse-groups', 'open-dashboard']) await chrome.contextMenus.update(id, {}).catch(() => out.push(id)); return out }''')
	assert missing == [], f'menus gone after reload: {missing}'


async def check_layout(b: Browser, base: str) -> None:
	win = await b.home.evaluate('async u => (await chrome.windows.create({url: u})).id', [f'{base}?ux={n}' for n in ('a', 'b', 'c', 'd', 'twin', 'twin')])
	await b.home.wait_for_timeout(1500)
	tabs = [t for t in await b.tabs() if '?ux=' in t['url']]
	ids = {t['url'].split('ux=')[-1]: t['id'] for t in tabs}
	make = 'async ([w, i, n, c]) => { const g = await chrome.tabs.group({tabIds: i, createProperties: {windowId: w}}); await chrome.tabGroups.update(g, {title: n, color: c}); return g }'
	left = await b.home.evaluate(make, [win, [ids['a'], ids['b']], 'Left', 'blue'])
	right = await b.home.evaluate(make, [win, [ids['c']], 'Right', 'orange'])
	await b.home.evaluate('() => chrome.storage.local.remove("thWelcomeDone")')
	dash = await b.page('dashboard.html')
	await dash.set_viewport_size({'width': 1440, 'height': 900})
	await dash.evaluate('() => localStorage.clear()')
	await dash.reload()
	await dash.wait_for_selector(f'.group-row[data-section="{left}"]')
	await dash.wait_for_selector('#welcome:not([hidden])')
	await dash.click('#welcome-dismiss')
	row = lambda n: f'.tab-row[data-tab-id="{ids[n]}"]'
	section = lambda n: dash.get_attribute(row(n), 'data-section')
	group_of = lambda n: b.home.evaluate('async i => (await chrome.tabs.get(i)).groupId', ids[n])

	top = await dash.evaluate('document.querySelector("#tab-body tr").getBoundingClientRect().top')
	assert top < 200, f'list starts at {top}'
	assert await dash.evaluate('getComputedStyle(document.querySelector(".table-panel")).overflowY') == 'visible'
	assert await dash.locator('#selection-bar').is_hidden()
	assert 'chrome-extension://' not in await dash.inner_text('#tab-body'), 'own pages shown'
	state = await b.send({'type': 'getState'})
	assert not [i for d in state['duplicates'] for i in d['tabIds'] if [t for t in state['tabs'] if t['id'] == i][0]['url'].startswith('chrome-extension')]
	await dash.click('button[popovertarget=view-menu]')
	await dash.check('#show-own')
	await dash.wait_for_selector('#tab-body :text("chrome-extension://")')
	await dash.uncheck('#show-own')
	await dash.keyboard.press('Escape')

	await dash.set_viewport_size({'width': 700, 'height': 800})
	await dash.wait_for_timeout(500)
	wide = await dash.evaluate('[document.querySelector(".tab-table td.col-title").offsetWidth, document.documentElement.scrollWidth]')
	assert wide[0] > 400 and wide[1] <= 700, f'narrow layout squashed: {wide}'
	await dash.set_viewport_size({'width': 1440, 'height': 900})
	await dash.wait_for_timeout(500)

	# Fold, unfold, and drag between groups.
	await dash.click(f'[data-fold="{left}"]')
	await dash.wait_for_selector(row('a'), state='detached')
	await dash.click(f'[data-fold="{left}"]')
	await dash.wait_for_selector(row('a'))
	await dash.drag_and_drop(row('d'), f'.group-row[data-section="{right}"]')
	await dash.wait_for_selector(f'{row("d")}[data-section="{right}"]')
	assert await group_of('d') == right
	await dash.click('#toast-undo')
	await dash.wait_for_selector(f'{row("d")}[data-section="-1"]')
	assert await group_of('d') == -1
	await dash.drag_and_drop(row('a'), '.group-row[data-section="-1"]')
	await dash.wait_for_selector(f'{row("a")}[data-section="-1"]')
	await dash.click('#toast-undo')
	await dash.wait_for_selector(f'{row("a")}[data-section="{left}"]')

	# Counts filter, and the duplicate controls appear with their filter.
	assert await dash.locator('#dupe-bar').is_hidden()
	await dash.click('[data-filter-pill=duplicate]')
	await dash.wait_for_selector('#dupe-bar:not([hidden])')
	await dash.wait_for_timeout(300)
	counted, listed = int(await dash.inner_text('#count-duplicate')), await dash.locator('.tab-row').count()
	assert counted == listed >= 2, (counted, listed)
	await dash.click('[data-filter-pill=all]')
	await dash.wait_for_selector(row('a'))

	# Keyboard.
	await dash.fill('#search', 'ux=')
	await dash.wait_for_timeout(500)
	await dash.focus('#search')
	await dash.keyboard.press('ArrowDown')
	first = await dash.get_attribute('tr.cursor', 'data-tab-id')
	await dash.keyboard.press('ArrowDown')
	assert await dash.get_attribute('tr.cursor', 'data-tab-id') != first
	await dash.keyboard.press('ArrowUp')
	await dash.keyboard.press('x')
	assert await dash.inner_text('#selection-info') == '1 selected'
	assert await dash.locator('#selection-bar').is_visible()
	await dash.keyboard.press('Escape')
	await dash.wait_for_selector('#selection-bar', state='hidden')
	await dash.keyboard.press('g')
	await dash.wait_for_selector('#palette[open]')
	await dash.keyboard.type('Right')
	await dash.keyboard.press('Enter')
	await dash.wait_for_selector('#toast-undo:not([hidden])')
	assert await group_of_id(b, int(first)) == right
	await dash.click('#toast-undo')
	await dash.wait_for_timeout(1200)
	await dash.evaluate('() => document.activeElement.blur()')
	await dash.keyboard.press('Escape')
	await dash.wait_for_timeout(300)
	await dash.keyboard.press('ArrowDown')
	gone = int(await dash.get_attribute('tr.cursor', 'data-tab-id'))
	await dash.keyboard.press('e')
	await dash.wait_for_selector(f'.tab-row[data-tab-id="{gone}"]', state='detached')
	await dash.click('#toast-undo')
	await dash.wait_for_timeout(1200)
	await dash.keyboard.press('Meta+k')
	await dash.wait_for_selector('#palette[open]')
	await dash.keyboard.type('layout plain')
	await dash.keyboard.press('Enter')
	await dash.wait_for_selector('.group-row', state='detached')
	await dash.click('[data-view-mode=groups]')

	# Dark mode follows the system.
	paint = 'getComputedStyle(document.body).backgroundColor'
	await dash.emulate_media(color_scheme='light')
	light = await dash.evaluate(paint)
	await dash.emulate_media(color_scheme='dark')
	assert await dash.evaluate(paint) != light
	if os.environ.get('SHOTS'):
		await dash.fill('#search', '')
		await dash.wait_for_timeout(500)
		await dash.screenshot(path=f"{os.environ['SHOTS']}/dash-dark.png")
		await dash.emulate_media(color_scheme='light')
		await dash.locator('.row-check').first.check()
		await dash.screenshot(path=f"{os.environ['SHOTS']}/dash-light.png")
		await dash.keyboard.press('Meta+k')
		await dash.screenshot(path=f"{os.environ['SHOTS']}/palette.png")
		await dash.keyboard.press('Escape')
		await dash.click('#tools-open')
		await dash.screenshot(path=f"{os.environ['SHOTS']}/tools.png")
		await dash.click('#tools-close')
		await dash.click('#act-more')
		await dash.screenshot(path=f"{os.environ['SHOTS']}/more.png")

	# The welcome summary can be asked for again and acts.
	await dash.bring_to_front()
	await dash.reload()
	await dash.wait_for_selector('.group-row')
	assert await dash.locator('#welcome').is_hidden(), 'dismissed welcome came back'
	await dash.click('#palette-open')
	await dash.keyboard.type('where do I stand')
	await dash.keyboard.press('Enter')
	await dash.wait_for_selector('#welcome-dupes:not([hidden])')
	snaps = len(await b.db('snapshots'))
	await dash.click('#welcome-dupes')
	await dash.wait_for_selector('#welcome-dupes', state='hidden')
	assert len([t for t in await b.tabs() if t['url'].endswith('ux=twin')]) == 1
	assert len(await b.db('snapshots')) > snaps or snaps >= 30

	popup = await b.page('popup.html')
	assert await popup.locator('#close-dupes').is_hidden()
	await popup.click('#more')
	assert await popup.locator('#close-dupes').is_visible()
	if os.environ.get('SHOTS'):
		await popup.set_viewport_size({'width': 420, 'height': 560})
		await popup.screenshot(path=f"{os.environ['SHOTS']}/popup-menu.png")
	await popup.close()

	library = await b.page('library.html#settings')
	await library.wait_for_timeout(500)
	await library.fill('[data-setting=autoSleepMinutes]', '45')
	await library.press('[data-setting=autoSleepMinutes]', 'Tab')
	await library.check('[data-setting=autoSleepEnabled]')
	await library.wait_for_timeout(600)
	config = (await b.send({'type': 'getState'}))['config']
	alarm = await b.home.evaluate('async () => (await chrome.alarms.getAll()).map(a => a.name)')
	assert config['autoSleepEnabled'] and int(config['autoSleepMinutes']) == 45 and 'th-auto-sleep' in alarm, (config, alarm)
	await b.send({'type': 'setConfig', 'patch': {'autoSleepEnabled': False}})

	# Triage shows context, saves the note and undoes.
	await b.worker.evaluate('() => chrome.storage.session.set({thSessionStart: Date.now() + 3600000})')
	await library.click('[data-nav=triage]')
	await library.wait_for_selector('#triage-card h2')
	assert await library.locator('#triage-card .triage-meta').count() == 1
	title_url = await library.inner_text('#triage-card p.muted')
	await library.fill('#triage-note', 'because otters')
	before = len(await b.tabs())
	await library.click('[data-triage=close]')
	await library.wait_for_selector('#triage-undo:not([disabled])')
	await library.wait_for_timeout(400)
	assert len(await b.tabs()) == before - 1 and 'because otters' in [n['note'] for n in await b.db('notes')]
	await library.click('#triage-undo')
	await library.wait_for_timeout(1500)
	assert len(await b.tabs()) == before and await library.inner_text('#triage-card p.muted') == title_url
	assert await library.input_value('#triage-note') == 'because otters'
	await library.click('[data-triage=archive]')
	await library.wait_for_timeout(800)
	await library.click('#triage-undo')
	await library.wait_for_timeout(1500)
	assert len(await b.tabs()) == before
	await library.close()
	await dash.close()
	await b.home.evaluate('w => chrome.windows.remove(w).catch(() => {})', win)


async def group_of_id(b: Browser, tab_id: int) -> int:
	return await b.home.evaluate('async i => (await chrome.tabs.get(i)).groupId', tab_id)


async def check_group_placing(b: Browser, base: str) -> None:
	win = await b.home.evaluate('async u => (await chrome.windows.create({url: u})).id', [f'{base}?pl={n}' for n in ('pin', 'u1', 'a', 'b', 'u2', 'c', 'u3', 'd', 'e', 'u4')])
	await b.home.wait_for_timeout(1500)
	ids = {t['url'].split('pl=')[-1]: t['id'] for t in await b.tabs() if '?pl=' in t['url']}
	make = 'async ([w, i, n]) => { const g = await chrome.tabs.group({tabIds: i, createProperties: {windowId: w}}); await chrome.tabGroups.update(g, {title: n}) }'
	await b.home.evaluate('i => chrome.tabs.update(i, {pinned: true})', ids['pin'])
	for name, members in (('One', ['a', 'b']), ('Two', ['c']), ('Three', ['d', 'e'])):
		await b.home.evaluate(make, [win, [ids[m] for m in members], name])

	async def strip() -> list[str]:
		return [t['url'].split('pl=')[-1] for t in sorted((t for t in await b.tabs() if t['windowId'] == win and '?pl=' in t['url']), key=lambda t: t['index'])]

	start = await strip()
	assert start == ['pin', 'u1', 'a', 'b', 'u2', 'c', 'u3', 'd', 'e', 'u4'], start
	for where, want in (('first', ['pin', 'a', 'b', 'c', 'd', 'e', 'u1', 'u2', 'u3', 'u4']), ('last', ['pin', 'u1', 'u2', 'u3', 'u4', 'a', 'b', 'c', 'd', 'e'])):
		done = await b.send({'type': 'placeGroups', 'where': where})
		assert await strip() == want and not done['failed'], (where, await strip(), done)
		again = await b.send({'type': 'placeGroups', 'where': where})
		assert again['moved'] == 0, (where, again)
		await b.send({'type': 'restoreGroups', 'previous': done['previous']})
		assert await strip() == start, (where, 'undo', await strip())

	dash = await b.page('dashboard.html')
	await dash.evaluate('() => localStorage.clear()')
	await dash.reload()
	await dash.wait_for_selector('.group-row')
	await dash.fill('#search', 'pl=')
	await dash.wait_for_timeout(500)
	grouped = 'els => els.map(r => r.querySelector(".url-text").textContent.split("pl=")[1])'
	names = lambda: dash.eval_on_selector_all('.tab-row', grouped)
	loose = {'pin', 'u1', 'u2', 'u3', 'u4'}
	assert set((await names())[:5]) == {'a', 'b', 'c', 'd', 'e'}
	await dash.select_option('#group-place', 'last')
	await dash.wait_for_timeout(300)
	assert set((await names())[:5]) == loose, await names()
	await dash.click('[data-view-mode=list]')
	await dash.wait_for_timeout(300)
	assert await dash.input_value('#group-place') == 'mixed' and await dash.locator('#strip-apply').is_hidden()
	for value, head in (('first', {'a', 'b', 'c', 'd', 'e'}), ('last', loose)):
		await dash.select_option('#group-place', value)
		await dash.wait_for_timeout(300)
		assert set((await names())[:5]) == head, (value, await names())
	await dash.reload()
	await dash.wait_for_selector('.tab-row')
	assert await dash.input_value('#group-place') == 'last', 'choice forgotten'
	await dash.click('#strip-apply')
	await dash.wait_for_selector('#toast-undo:not([hidden])')
	assert (await strip())[-5:] == ['a', 'b', 'c', 'd', 'e'], await strip()
	await dash.click('#toast-undo')
	await dash.wait_for_timeout(1200)
	assert await strip() == start, await strip()
	await dash.evaluate('() => localStorage.clear()')
	await dash.close()
	await b.home.evaluate('w => chrome.windows.remove(w)', win)


async def check_merge_groups(b: Browser, base: str) -> None:
	make = 'async u => (await chrome.windows.create({url: u})).id'
	first = await b.home.evaluate(make, [f'{base}?mg={n}' for n in 'abcd'])
	second = await b.home.evaluate(make, [f'{base}?mg={n}' for n in 'xy'])
	await b.home.wait_for_timeout(1500)
	ids = {t['url'].split('mg=')[-1]: t['id'] for t in await b.tabs() if '?mg=' in t['url']}
	group = 'async ([w, i, title, color]) => { const g = await chrome.tabs.group({tabIds: i, createProperties: {windowId: w}}); await chrome.tabGroups.update(g, {title, color}); return g }'
	big = await b.home.evaluate(group, [first, [ids['a'], ids['b']], 'Big', 'red'])
	await b.home.evaluate(group, [first, [ids['c']], 'Small', 'green'])
	await b.home.evaluate(group, [second, [ids['x']], 'Away', 'blue'])

	async def layout() -> dict:
		state = await b.send({'type': 'getState'})
		groups = {g['id']: (g['title'], g['color']) for g in state['groups']}
		return {t['url'].split('mg=')[-1]: (t['windowId'] == first, groups.get(t['groupId'])) for t in state['tabs'] if '?mg=' in t['url']}

	start = await layout()
	dash = await b.page('dashboard.html')
	await dash.wait_for_selector(f'.row-check[data-id="{ids["x"]}"]')
	await dash.check(f'.row-check[data-id="{ids["a"]}"]')
	assert await dash.locator('#act-merge').is_hidden()
	await dash.check(f'.row-check[data-id="{ids["c"]}"]')
	await dash.check(f'.row-check[data-id="{ids["x"]}"]')
	await dash.click('#act-merge')
	assert await dash.eval_on_selector('#merge-into', 's => s.value') == str(big)
	await dash.click('#merge-dialog button[value="cancel"]')
	assert await layout() == start
	await dash.click('#act-merge')
	await dash.click('#merge-dialog button[value="merge"]')
	await dash.wait_for_timeout(1500)
	now = await layout()
	# b was not ticked and stays; c and x join it, across windows.
	assert all(now[n] == (True, ('Big', 'red')) for n in 'abcx') and now['d'][1] is None and now['y'][1] is None, now
	await dash.click('#toast-undo')
	await dash.wait_for_timeout(2000)
	assert await layout() == start, f'{await layout()} != {start}'

	before = len(await b.db('snapshots'))
	await b.worker.evaluate('async t => runMenu({menuItemId: "tab-merge-here"}, await chrome.tabs.get(t))', ids['c'])
	now = await layout()
	assert all(now[n] == (True, ('Small', 'green')) for n in 'abc') and now['x'] == start['x'], now
	assert len(await b.db('snapshots')) == before + 1
	await dash.close()
	for w in (first, second):
		await b.home.evaluate('w => chrome.windows.remove(w)', w)


async def check_archive_shortcut(b: Browser, base: str) -> None:
	# The key press itself cannot be automated; the command's handler is called directly.
	commands = await b.home.evaluate('chrome.commands.getAll()')
	names = {c['name'] for c in commands}
	assert 'archive-and-next' in names, names
	# Chrome allows only four suggested shortcuts; they belong to the color favorites.
	# (macOS reports them as glyphs, e.g. ⌥⇧1, so assert presence, not spelling.)
	shortcuts = {c['name']: c['shortcut'] for c in commands}
	assert shortcuts.get('color-favorite-1') and shortcuts.get('color-favorite-4'), shortcuts
	assert not shortcuts.get('archive-and-next'), shortcuts
	win = await b.home.evaluate('async u => (await chrome.windows.create({url: u, focused: true})).id', [f'{base}?sk={n}' for n in 'abcde'])
	await b.home.wait_for_timeout(1500)
	ids = {t['url'].split('sk=')[-1]: t['id'] for t in await b.tabs() if '?sk=' in t['url']}
	# Without createProperties the tab would be moved into the calling page's window.
	await b.home.evaluate('async ([w, i]) => { const g = await chrome.tabs.group({tabIds: i, createProperties: {windowId: w}}); await chrome.tabGroups.update(g, {collapsed: true}) }', [win, [ids['c']]])

	async def front() -> str:
		return await b.home.evaluate('async w => { const [t] = await chrome.tabs.query({windowId: w, active: true}); return t.url || t.pendingUrl }', win)

	async def focus(name: str) -> None:
		await b.home.evaluate('async ([w, t]) => { await chrome.windows.update(w, {focused: true}); await chrome.tabs.update(t, {active: true}) }', [win, ids[name]])

	await focus('b')
	await b.worker.evaluate('() => archiveAndNext()')
	assert (await front()).endswith('sk=d'), await front()  # skips the folded group
	await b.worker.evaluate('() => Promise.all([archiveAndNext(), archiveAndNext()])')
	assert (await front()).endswith('sk=a'), await front()  # nothing left on the right, so go left
	left = {t['url'].split('sk=')[-1] for t in await b.tabs() if '?sk=' in t['url']}
	assert left == {'a', 'c'}, left
	saved = {e['url'].split('sk=')[-1] for e in await b.db('archive') if '?sk=' in e['url']}
	assert {'b', 'd', 'e'} <= saved, saved
	await b.home.evaluate('t => chrome.tabs.remove(t)', ids['c'])
	await b.worker.evaluate('() => archiveAndNext()')
	remaining = await b.home.evaluate('async w => (await chrome.tabs.query({windowId: w})).map(t => t.url || t.pendingUrl)', win)
	assert len(remaining) == 1 and 'sk=' not in remaining[0], remaining  # the window survives with a new tab
	await b.home.evaluate('w => chrome.windows.remove(w)', win)


async def check_tab_menu(b: Browser, base: str) -> None:
	# Native menus cannot be clicked by automation, so the handler is called as Chrome would call it.
	win = await b.home.evaluate('async u => (await chrome.windows.create({url: u})).id', [f'{base}?tm={n}' for n in ('keep', 'a', 'b', 'c', 'd')])
	await b.home.wait_for_timeout(1500)
	ids = {t['url'].split('tm=')[-1]: t['id'] for t in await b.tabs() if '?tm=' in t['url']}
	run = 'async ([id, tabId]) => runMenu({menuItemId: id}, await chrome.tabs.get(tabId))'
	strip = await b.worker.evaluate('async () => { const out = []; for (const m of TH.menuItems().filter(x => x.contexts.includes("tab"))) await chrome.contextMenus.update(m.id, {}).catch(() => out.push(m.id)); return [TH.menuItems().filter(x => x.contexts.includes("tab")).length, out] }')
	assert strip[0] >= 15 and strip[1] == [], strip

	async def live() -> dict:
		return {t['url'].split('tm=')[-1]: t for t in await b.tabs() if '?tm=' in t['url']}

	await b.worker.evaluate(run, ['tab-group-site', ids['b']])
	now = await live()
	assert len({t['groupId'] for t in now.values()}) == 1 and now['b']['groupId'] != -1, now
	await b.worker.evaluate(run, ['tab-sort:title', ids['b']])
	await b.worker.evaluate(run, ['tab-collapse-groups', ids['b']])
	assert all(g['collapsed'] for g in (await b.send({'type': 'getState'}))['groups'])
	await b.worker.evaluate(run, ['tab-expand-groups', ids['b']])
	await b.worker.evaluate(run, ['tab-place:last', ids['b']])

	# Two highlighted tabs are archived together; an unhighlighted one is taken alone.
	await b.home.evaluate('async ([w, i]) => { const at = async id => (await chrome.tabs.get(id)).index; await chrome.tabs.highlight({windowId: w, tabs: [await at(i[0]), await at(i[1])]}) }', [win, [ids['a'], ids['c']]])
	await b.worker.evaluate(run, ['tab-archive', ids['c']])
	assert set(await live()) == {'keep', 'b', 'd'}, set(await live())
	await b.worker.evaluate(run, ['tab-snooze:week', ids['d']])
	assert set(await live()) == {'keep', 'b'}, set(await live())
	snoozed = [s for s in await b.db('snoozed') if '?tm=' in s['url']]
	assert [s['url'].split('tm=')[-1] for s in snoozed] == ['d']
	await b.send({'type': 'wakeSnoozed', 'ids': [s['id'] for s in snoozed]})
	await b.home.evaluate('w => chrome.windows.remove(w).catch(() => {})', win)


async def check_no_page_lost(b: Browser, base: str) -> None:
	# Pages that differ only in their fragment are each archived, and survive later archiving.
	urls = [f'{base}?lose#{f}' for f in ('inbox/AAA', 'inbox/BBB', 'top', 'end')]
	ids = [await b.open(u) for u in urls]
	assert (await b.send({'type': 'archiveTabs', 'tabIds': ids[:3]}))['archived'] == 3
	assert (await b.send({'type': 'archiveTabs', 'tabIds': ids[3:]}))['archived'] == 1
	assert sorted(r['url'] for r in await b.db('archive') if '?lose' in r['url']) == sorted(urls)

	# Snoozing keeps the pin and the group.
	pinned = await b.open(base + '?snz-pin')
	member = await b.open(base + '?snz-group')
	await b.home.evaluate('async ([p, g]) => { await chrome.tabs.update(p, {pinned: true}); await chrome.tabGroups.update(await chrome.tabs.group({tabIds: [g]}), {title: "Later", color: "pink"}) }', [pinned, member])
	await b.send({'type': 'snoozeTabs', 'tabIds': [pinned, member], 'wakeAt': 4102444800000})
	rows = [r for r in await b.db('snoozed') if '?snz-' in r['url']]
	await b.send({'type': 'wakeSnoozed', 'ids': [r['id'] for r in rows]})
	await b.home.wait_for_timeout(800)
	back = {t['url'].split('?')[-1]: t for t in await b.tabs() if '?snz-' in t['url']}
	group = await b.home.evaluate('g => chrome.tabGroups.get(g)', back['snz-group']['groupId'])
	assert back['snz-pin']['pinned'] and group['title'] == 'Later' and group['color'] == 'pink', (back, group)
	await b.home.evaluate('i => chrome.tabs.remove(i)', [t['id'] for t in back.values()])


async def check_agent(b: Browser, base: str) -> None:
	# Every listener is loaded here, so this is what an agent call really gets back.
	trusted = base.rstrip('/').rsplit('/', 1)[0] if base.endswith('.html') else '/'.join(base.split('/')[:3])
	ask = 'async ([op, params]) => chrome.runtime.sendMessage({type: "TH_AGENT_CALL", op, params})'
	assert (await b.home.evaluate(ask, ['status', {}]))['ok']
	assert (await b.home.evaluate(ask, ['set_origins', {'origins': [trusted]}]))['ok']

	page = await b.ctx.new_page()
	await page.goto(base + '?agent')
	relay = '''op => new Promise(ok => { const id = 'i' + Math.random();
		addEventListener('message', e => { if (e.data.id === id && e.data.direction === 'response') ok(e.data) });
		postMessage({channel: 'thuon-extension', id, direction: 'request', op, params: {}}, location.origin) })'''
	await page.wait_for_timeout(700)
	answer = await asyncio.wait_for(page.evaluate(relay, 'status'), 10)
	assert answer['ok'] and answer['data']['origin'] == trusted, answer
	refused = await asyncio.wait_for(page.evaluate(relay, 'get_log'), 10)
	assert not refused['ok'] and 'Tab Haven' in refused['error'], refused

	# The Agent page offers the web tab used last, not itself.
	await page.bring_to_front()
	agent = await b.page('agent.html')
	await agent.wait_for_timeout(700)
	assert await agent.text_content('#origin') == trusted

	# Rich text editors can be filled.
	await page.evaluate("document.body.innerHTML = '<div contenteditable=true aria-label=body>old</div><div onclick=\"1\">plain</div>'")
	tab = await agent.evaluate('async u => (await chrome.tabs.query({})).find(t => t.url === u).id', base + '?agent')
	out = await agent.evaluate('''async id => { await chrome.scripting.executeScript({target: {tabId: id}, files: ['agent-content.js']});
		const origin = new URL((await chrome.tabs.get(id)).url).origin;
		const to = m => chrome.tabs.sendMessage(id, {channel: 'thuon-agent', origin, ...m});
		const els = (await to({op: 'snapshot'})).snapshot.elements;
		return [await to({op: 'act', ref: els[0].ref, action: 'fill', value: 'new words'}), await to({op: 'act', ref: els[1].ref, action: 'fill', value: 'x'})] }''', tab)
	assert out[0]['ok'] and not out[1]['ok'] and 'not a text field' in out[1]['error'], out
	assert await page.inner_text('[contenteditable]') == 'new words'
	await agent.close()
	await page.close()


async def check_review_fixes(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	# A write that throws midway must not leave half of it committed.
	atomic = await ev('''async () => {
		await THDB.put('notes', {key: 'atomic-test', url: 'https://atomic.example/', note: 'keep'});
		let threw = false;
		try { await THDB.replace('notes', ['atomic-test'], null); } catch (e) { threw = true; }
		const kept = await THDB.get('notes', 'atomic-test');
		await THDB.delMany('notes', ['atomic-test']);
		return { threw, kept: !!kept };
	}''')
	assert atomic['threw'] and atomic['kept'], atomic
	tab = await b.open(base + 'story.html?fixes')
	page = [p for p in b.ctx.pages if p.url.endswith('story.html?fixes')][0]
	agent = await b.page('agent.html')
	await page.set_content('''<input type=password aria-label=pw value=hunter2><input name=cardnumber value="4111 1111 1111 1111">
		<input name=cvc value=123><input id=other value="4111111111111111"><div contenteditable=true id=box><input type=password value=inner></div>''')
	out = await agent.evaluate('''async id => { await chrome.scripting.executeScript({target: {tabId: id}, files: ['agent-content.js']});
		const to = m => chrome.tabs.sendMessage(id, {channel: 'thuon-agent', ...m});
		const origin = new URL((await chrome.tabs.get(id)).url).origin;
		const els = (await to({op: 'snapshot', origin})).snapshot.elements;
		const read = [];
		for (const e of els) read.push(await to({op: 'act', ref: e.ref, action: 'read', origin}));
		return {els, read, moved: await to({op: 'snapshot', origin: 'https://elsewhere.example'})} }''', tab)
	leaked = json.dumps([out['els'], out['read']])
	assert not any(x in leaked for x in ('hunter2', '4111', '"123"', 'inner')), leaked
	assert not out['moved']['ok'], out['moved']
	await agent.close()

	# Untitled groups come back together.
	ids = [await b.open(f'{base}story.html?u{n}') for n in (1, 2)]
	await ev('async i => { const g = await chrome.tabs.group({tabIds: i}); await chrome.tabGroups.update(g, {color: "red"}) }', ids)
	done = await b.send({'type': 'archiveTabs', 'tabIds': ids})
	await b.send({'type': 'undoBatch', 'batchId': done['batchId']})
	await b.home.wait_for_timeout(700)
	back = [t for t in await b.tabs() if '?u' in t['url']]
	assert len(back) == 2 and back[0]['groupId'] == back[1]['groupId'] != -1, back

	# Hand-made groups survive Group by website.
	mine = [await b.open(f'{base}story.html?mine{n}') for n in (1, 2)]
	group = await ev('async i => { const g = await chrome.tabs.group({tabIds: i}); await chrome.tabGroups.update(g, {title: "Mine"}); return g }', mine)
	await b.send({'type': 'groupTabs', 'mode': 'domain'})
	assert all(t['groupId'] == group for t in await b.tabs() if '?mine' in t['url'])

	# Nested lists are not dropped.
	await page.set_content('<ul><li>outer</li><ul><li>nested</li></ul></ul>')
	md = (await b.send({'type': 'pageMarkdown', 'tabId': tab}))['markdown']
	assert '- outer\n  - nested' in md, md

	# Many tabs opened together all get a first-seen time, and duplicate badges keep up.
	before = time.time()
	await b.home.evaluate('async u => Promise.all(Array.from({length: 120}, (_, i) => chrome.tabs.create({url: u + (i % 60), active: false})))', base + 'story.html?burst')
	await b.home.wait_for_function('async () => (await chrome.tabs.query({status: "loading"})).length === 0')
	await ev('() => updateBadges()')
	await ev('() => seenQueue(() => 0)')
	assert time.time() - before < 25, f'{time.time() - before:.0f}s'
	# onCreated events can lag the opens on a fast machine; wait for firstSeen to catch up.
	state = {}
	for _ in range(50):
		state = await b.send({'type': 'getState'})
		burst = [t for t in state['tabs'] if '?burst' in t['url']]
		if len(burst) == 120 and all(str(t['id']) in state['firstSeen'] for t in burst):
			break
		await b.home.wait_for_timeout(200)
	burst = [t for t in state['tabs'] if '?burst' in t['url']]
	assert len(burst) == 120 and all(str(t['id']) in state['firstSeen'] for t in burst)
	stored = await ev('async () => Object.keys(await readFirstSeen()).length')
	assert stored >= 120, stored
	await ev('async i => chrome.tabs.remove(i)', [t['id'] for t in burst])

	# A side panel note half typed survives looking at another tab.
	panel = await b.page('sidepanel.html')
	await ev('async i => chrome.tabs.update(i, {active: true})', tab)
	await panel.wait_for_function('() => document.querySelector("#cur-title").textContent.length > 0')
	await panel.wait_for_timeout(600)
	await panel.fill('#cur-note', 'half typed')
	await ev('async i => chrome.tabs.update(i, {active: true})', mine[0])
	await panel.wait_for_timeout(900)
	await ev('async i => chrome.tabs.update(i, {active: true})', tab)
	await panel.wait_for_timeout(900)
	assert await panel.input_value('#cur-note') == 'half typed'
	await panel.close()

	# Importing an old backup keeps newer notes, and overdue snoozed tabs are filed, not opened.
	await b.send({'type': 'setNote', 'url': base + 'story.html?n', 'note': 'newer'})
	old = json.dumps({'app': 'tab-haven', 'version': 1, 'notes': [{'url': base + 'story.html?n', 'note': 'older'}],
		'snoozed': [{'id': 'due', 'url': base + 'story.html?due', 'wakeAt': 1000}]})
	await b.send({'type': 'importData', 'text': old})
	assert [n['note'] for n in await b.db('notes') if n['url'].endswith('?n')] == ['newer']
	assert any(e['url'].endswith('?due') for e in await b.db('archive')) and not any(e['url'].endswith('?due') for e in await b.db('snoozed'))
	await page.close()


async def check_tab_color(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	# The pixel where the dot goes, read from the icon Chrome shows for the tab.
	pixel = '''async ([id, x]) => { const url = (await chrome.tabs.get(id)).favIconUrl || '';
		if (!url.startsWith('data:image/png')) return url;
		const img = await createImageBitmap(await (await fetch(url)).blob());
		const g = new OffscreenCanvas(32, 32).getContext('2d'); g.drawImage(img, 0, 0);
		return '#' + [...g.getImageData(x, x, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('') }'''

	async def shows(tab: int, color: str, x: int = 22) -> None:
		got = ''
		for _ in range(40):
			got = await ev(pixel, [tab, x])
			if got == color or (color == '' and got not in ('#ab12cd', '#1a73e8', '#188038', '#9334e6')):
				return
			await b.home.wait_for_timeout(150)
		raise AssertionError(f'tab {tab} shows {got[:80]}, wanted {color or "its own icon"}')

	one = await b.open(base + 'story.html?c1')
	two = await b.open(base + 'story.html?c2')
	assert (await b.send({'type': 'setTabColor', 'tabIds': [one], 'color': '#AB12CD'}))['done'] == 1
	await shows(one, '#ab12cd')
	await ev('async i => chrome.tabs.reload(i)', one)
	await b.home.wait_for_timeout(500)
	await shows(one, '#ab12cd')
	page = [p for p in b.ctx.pages if p.url.endswith('?c1')][0]
	await page.evaluate("() => { const l = document.createElement('link'); l.rel = 'icon'; l.href = 'otter.png'; document.head.append(l) }")
	await b.home.wait_for_timeout(600)
	await shows(one, '#ab12cd')
	await b.send({'type': 'setTabColor', 'tabIds': [one], 'color': 'none'})
	await shows(one, '')
	assert await page.evaluate("() => [...document.querySelectorAll('link[rel~=icon]')].every(l => !l.dataset.thColor) && !!document.querySelector('link[rel=icon]:not([data-th-color])')")

	await b.send({'type': 'setConfig', 'patch': {'colorRules': [{'match': 'text', 'pattern': 'story.html?c', 'color': '#188038'}]}})
	await shows(two, '#188038')
	await b.send({'type': 'setTabColor', 'tabIds': [two], 'color': '#1a73e8'})
	await shows(two, '#1a73e8')
	await b.send({'type': 'setTabColor', 'tabIds': [two], 'color': 'none'})
	await shows(two, '')

	# The picker window saves rules.
	picker = await b.page(f'color.html?tabs={two}')
	await picker.click('#swatches [aria-label=Purple]')
	await shows(two, '#9334e6')
	await picker.click('[data-remove]')
	await picker.click('#rules-form button:not([type])')
	await picker.wait_for_function('() => document.querySelector("#status").textContent === "Saved."')
	assert (await b.send({'type': 'getState'}))['config']['colorRules'] == []
	await picker.close()

	# Favorite colors paint the active tab, and jumping lands on the next tab of that color.
	three = await b.open(base + 'story.html?c3')
	focus = 'async i => { const t = await chrome.tabs.get(i); await chrome.windows.update(t.windowId, {focused: true}); await chrome.tabs.update(i, {active: true}) }'
	await ev(focus, three)
	await ev('() => colorActiveTab("#d93025")')
	await shows(three, '#d93025')
	four = await b.open(base + 'story.html?c4')
	await ev(focus, four)
	assert (await ev('() => jumpToColor("#d93025")'))['found'] == 1
	front = await ev('async () => (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0].url')
	assert front.endswith('?c3'), front  # the red tab, even though the uncolored tab was in front
	await ev(focus, three)
	await ev('() => colorActiveTab("#d93025")')
	four_of_them = await b.open(base + 'story.html?c5')
	await ev(focus, four_of_them)
	await ev('() => colorActiveTab("#d93025")')
	assert (await ev('() => jumpToColor("#d93025")'))['found'] == 2
	front = await ev('async () => (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0].url')
	assert front.endswith('?c3'), front  # wraps to the first red tab
	await b.home.evaluate('t => chrome.tabs.remove(t)', [three, four, four_of_them])
	await page.close()


async def check_subgroups(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	ids = [await b.open(f'{base}story.html?s{n}') for n in range(5)]
	parent = await ev('async i => { const g = await chrome.tabs.group({tabIds: i}); await chrome.tabGroups.update(g, {title: "Proj", color: "green"}); return g }', ids[:4])
	# Other checks leave groups of their own in other windows.
	window = await ev('async i => (await chrome.tabs.get(i)).windowId', ids[0])
	groups = 'async w => (await chrome.tabGroups.query({windowId: w})).filter(g => g.title.startsWith("Proj") || g.title.startsWith("Job"))'
	order = 'async i => (await Promise.all(i.map(id => chrome.tabs.get(id)))).sort((a, b) => a.index - b.index).map(t => i.indexOf(t.id))'

	async def family() -> dict:
		return {g['title']: g for g in await ev(groups, window)}

	async def settle(check, what: str) -> None:
		for _ in range(30):
			now = await family()
			if check(now):
				return
			await b.home.wait_for_timeout(200)
		raise AssertionError(f'{what}: {await family()}')

	assert (await b.send({'type': 'newSubgroup', 'tabIds': ids[:4], 'name': 'All'}))['error']
	assert (await b.send({'type': 'newSubgroup', 'tabIds': ids[3:], 'name': 'Mixed'}))['error']
	twin = await b.open(base + 'story.html?twin')
	await ev('async i => { const g = await chrome.tabs.group({tabIds: [i]}); await chrome.tabGroups.update(g, {title: "Proj"}); return g }', twin)
	assert 'Two groups' in (await b.send({'type': 'newSubgroup', 'tabIds': [ids[1]], 'name': 'API'}))['error']
	await ev('async i => chrome.tabs.remove(i)', twin)
	await b.send({'type': 'newSubgroup', 'tabIds': [ids[1]], 'name': 'API'})
	await b.send({'type': 'newSubgroup', 'tabIds': [ids[0]], 'name': 'Docs'})
	now = await family()
	assert set(now) == {'Proj', 'Proj / API', 'Proj / Docs'} and {g['color'] for g in now.values()} == {'green'}, now
	assert await ev(order, ids) == [2, 3, 1, 0, 4], await ev(order, ids)

	await ev('async i => chrome.tabs.update(i, {active: true})', ids[4])
	await ev('async g => chrome.tabGroups.update(g, {collapsed: true})', parent)
	await settle(lambda f: all(g['collapsed'] for g in f.values()), 'collapse')
	await ev('async g => chrome.tabGroups.update(g, {collapsed: false})', parent)
	await settle(lambda f: not any(g['collapsed'] for g in f.values()), 'expand')
	await ev('async g => chrome.tabGroups.update(g, {color: "red"})', parent)
	await settle(lambda f: {g['color'] for g in f.values()} == {'red'}, 'recolor')
	# As typed, a letter at a time.
	for name in ('Wor', '', 'J', 'Jo', 'Job'):
		await ev('async a => chrome.tabGroups.update(a[0], {title: a[1]})', [parent, name])
	await settle(lambda f: set(f) == {'Job', 'Job / API', 'Job / Docs'}, 'rename')

	# Placing groups brings a scattered family back together.
	await ev('async () => { const g = (await chrome.tabGroups.query({title: "Job / API"}))[0]; await chrome.tabGroups.move(g.id, {index: -1}) }')
	await b.send({'type': 'placeGroups', 'where': 'last'})
	got = await ev(order, ids)
	assert got == [4, 2, 3, 0, 1], got

	await ev('async i => chrome.tabs.ungroup(i)', ids[2:4])
	assert set(await family()) == {'Job / API', 'Job / Docs'}
	await ev('async i => chrome.tabs.remove(i)', ids)


async def check_group_ungrouped(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	await ev('u => chrome.windows.create({url: [u + "?g0", u + "?g1", u + "?g2", u + "?g3"]})', base + 'story.html')
	await b.home.wait_for_timeout(800)
	ids = [t['id'] for t in sorted(await b.tabs(), key=lambda t: t['index']) if '?g' in t['url']]
	mine = await ev('async i => { const g = await chrome.tabs.group({tabIds: [i]}); await chrome.tabGroups.update(g, {title: "Mine"}); return g }', ids[0])
	run = 'async a => runMenu({menuItemId: a[0]}, await chrome.tabs.get(a[1]))'
	groups = 'async i => Promise.all(i.map(async id => { const g = (await chrome.tabs.get(id)).groupId; return g === -1 ? "" : (await chrome.tabGroups.get(g)).title }))'
	await ev(run, ['tab-ungrouped:site', ids[1]])
	assert await ev(groups, ids) == ['Mine', '127.0.0.1', '127.0.0.1', '127.0.0.1'], await ev(groups, ids)
	await ev('async i => chrome.tabs.ungroup(i)', ids[2:])
	await ev(run, ['ungrouped:one', ids[1]])
	assert await ev(groups, ids) == ['Mine', '127.0.0.1', 'Other', 'Other'], await ev(groups, ids)
	assert await ev('async i => (await chrome.tabs.get(i)).groupId', ids[0]) == mine
	await ev('async i => chrome.tabs.remove(i)', ids)


async def check_tidy(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	await ev('u => chrome.windows.create({url: [u + "story.html?t0", u + "login?t1", u + "story.html?t2"]})', base)
	await b.home.wait_for_timeout(1000)
	ids = [t['id'] for t in sorted(await b.tabs(), key=lambda t: t['index']) if '?t' in t['url']]
	await ev('async i => chrome.tabs.update(i, {active: true})', ids[0])
	# A tab opened from a page joins its trail.
	child = await ev('async a => (await chrome.tabs.create({url: a[0] + "story.html?child", openerTabId: a[1], active: false, windowId: (await chrome.tabs.get(a[1])).windowId})).id', [base, ids[0]])
	await b.home.wait_for_timeout(1000)
	report = await b.send({'type': 'tidy'})
	assert any(t['id'] == ids[1] and t['kind'] == 'sign-in page' for t in report['finished']), report['finished']
	assert any({ids[0], child} <= {t['id'] for t in g['tabs']} for g in report['trails']), report['trails']
	assert report['near'] == [], report['near']  # pages titled alike but briefly are not copies

	await b.send({'type': 'setConfig', 'patch': {'tabBudgetEnabled': True, 'tabBudget': 1}})
	excess = (await b.send({'type': 'budget'}))['excess']
	await b.home.wait_for_timeout(300)
	assert excess >= 3 and await ev('() => chrome.action.getBadgeText({})') == f'+{excess}', excess
	await b.send({'type': 'setConfig', 'patch': {'tabBudgetEnabled': False}})

	await ev('async i => { await chrome.tabs.update(i[0], {active: true}); await new Promise(r => setTimeout(r, 300)); await chrome.tabs.update(i[1], {active: true}) }', [ids[2], ids[0]])
	await b.home.wait_for_timeout(300)
	await b.send({'type': 'jumpBack'})
	assert await ev('async i => (await chrome.tabs.get(i)).active', ids[2])

	lib = await b.page('library.html#tidy')
	await lib.wait_for_selector('#tidy [data-action="archive"]')
	await lib.close()
	for t in await b.tabs():
		if '?t' in t['url'] or '?child' in t['url']:
			await ev('async i => chrome.tabs.remove(i)', t['id'])


async def check_organise(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	await ev('u => chrome.windows.create({url: [u + "story.html?o0", u + "story.html?o1", u + "story.html?o2", u + "story.html?o3"]})', base)
	await b.home.wait_for_timeout(1000)
	tabs = sorted([t for t in await b.tabs() if '?o' in t['url']], key=lambda t: t['index'])
	ids, window = [t['id'] for t in tabs], tabs[0]['windowId']
	titles = 'async i => Promise.all(i.map(async id => { const g = (await chrome.tabs.get(id)).groupId; return g === -1 ? "" : (await chrome.tabGroups.get(g)).title }))'
	await ev('async a => runMenu({menuItemId: "tab-ungrouped:date"}, await chrome.tabs.get(a))', ids[1])
	assert set(await ev(titles, ids)) == {'Today'}, await ev(titles, ids)

	# Undo from the history list puts the grouping back.
	latest = (await b.send({'type': 'history'}))['items'][0]
	assert latest['label'] == 'Grouped 4 tabs' and (await b.send({'type': 'undoAction', 'id': latest['id']}))['ok']
	assert set(await ev(titles, ids)) == {''}

	# Groupings made by earlier checks would outvote this one.
	await ev('() => chrome.storage.local.remove("thHabits")')
	await b.send({'type': 'addToGroup', 'tabIds': ids[:3], 'name': 'Deep', 'windowId': window})
	await b.home.wait_for_timeout(5000)
	tidy = await b.send({'type': 'tidy'})
	assert any(s['group'] == 'Deep' for s in tidy['suggestions']), tidy['suggestions']

	saved = await b.send({'type': 'saveProject', 'name': 'Otters', 'windowId': window, 'putAway': False})
	assert saved['saved'] == 4, saved
	group = (await ev('async i => (await chrome.tabs.get(i)).groupId', ids[0]))
	await b.send({'type': 'setConfig', 'patch': {'sleepCollapsedEnabled': True, 'sleepCollapsedMinutes': 1}})
	await ev('async g => chrome.tabGroups.update(g, {collapsed: true})', group)
	await b.home.wait_for_timeout(500)
	# A browser restart clears session storage; a folded group must still start its clock.
	await ev('() => chrome.storage.session.remove("thCollapsed")')
	assert (await b.send({'type': 'sleepCollapsed'}))['discarded'] == 0
	slept = await b.send({'type': 'sleepCollapsed', 'now': int(time.time() * 1000) + 120000})
	assert slept['discarded'] >= 2, slept
	await b.send({'type': 'setConfig', 'patch': {'sleepCollapsedEnabled': False}})

	# A group named after its tabs joined it still teaches the habit.
	await ev('() => chrome.storage.local.remove("thHabits")')
	late = [await b.open(f'{base}story.html?named{n}') for n in range(3)]
	lateGroup = await ev('async i => chrome.tabs.group({tabIds: i})', late)
	await b.home.wait_for_timeout(5000)
	await ev('async g => chrome.tabGroups.update(g, {title: "Late"})', lateGroup)
	await b.home.wait_for_timeout(1500)
	tidy = await b.send({'type': 'tidy'})
	assert any(s['group'] == 'Late' for s in tidy['suggestions']), tidy['suggestions']

	await b.send({'type': 'closeTabs', 'tabIds': [t['id'] for t in await b.tabs() if '?o' in t['url']]})
	latest = (await b.send({'type': 'history'}))['items'][0]
	assert latest['label'].startswith('Closed') and (await b.send({'type': 'undoAction', 'id': latest['id']}))['ok']
	opened = await b.send({'type': 'openProject', 'id': saved['id']})
	assert opened['opened'] == 4, opened
	for view in ('projects', 'history', 'tidy'):
		page = await b.page(f'library.html#{view}')
		await page.wait_for_selector(f'[data-view="{view}"] li')
		await page.close()
	await b.send({'type': 'closeTabs', 'tabIds': [t['id'] for t in await b.tabs() if '?o' in t['url']]})


async def check_keeping(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	tab = await b.open(base + 'story.html?k0')
	assert await ev('async i => saveHighlight((await chrome.tabs.get(i)).url, "Story", "otters price by the fish")', tab)
	hits = (await b.send({'type': 'search', 'query': 'otters fish'}))['results']
	assert hits and hits[0]['source'] == 'highlight', hits

	# An earlier check excludes this site from saved text.
	await b.send({'type': 'setConfig', 'patch': {'offlineCopyEnabled': True, 'textExclude': []}})
	await ev('async i => chrome.tabs.group({tabIds: [i]})', tab)
	assert (await b.send({'type': 'archiveTabs', 'tabIds': [tab]}))['archived'] == 1
	kept = [p for p in await b.db('pages') if p['url'].endswith('?k0')]
	assert kept and kept[0]['keep'] and kept[0]['text'], kept
	await b.send({'type': 'setConfig', 'patch': {'offlineCopyEnabled': False}})

	assert (await b.send({'type': 'backupNow'}))['ok']
	exported = await b.send({'type': 'exportData'})
	assert exported['highlights'], exported.keys()
	exported['config'] |= {'syncEnabled': True, 'autoBackupEnabled': True, 'offlineCopyEnabled': True}
	await b.send({'type': 'importData', 'text': json.dumps(exported)})
	config = (await b.send({'type': 'getState'}))['config']
	assert not (config['syncEnabled'] or config['autoBackupEnabled'] or config['offlineCopyEnabled']), 'an imported file gave consent'

	later = await b.open(base + 'story.html?k1')
	sent = await b.send({'type': 'readLater', 'tabIds': [later]})
	assert sent.get('added') == 1, sent

	await b.send({'type': 'setNote', 'url': base + 'story.html?k2', 'note': 'n' * 1500})
	await b.send({'type': 'setConfig', 'patch': {'syncEnabled': True}})
	await b.home.wait_for_timeout(1500)
	stored = await ev('() => chrome.storage.sync.get(null)')
	body = json.loads(''.join(stored[f'thSync{i}'] for i in range(len(stored))))
	assert any(n['url'].endswith('?k2') for n in body['notes']) and 'syncEnabled' not in body['config'], body['config']
	# What another machine wrote is taken in; consents are not.
	body['notes'].append({'url': 'https://elsewhere.example/', 'note': 'from the laptop'})
	body['config']['textIndexEnabled'] = True
	text = json.dumps(body)
	await ev('async t => { const c = {}; for (let i = 0; i * 1300 < t.length; i++) c["thSync" + i] = t.slice(i * 1300, (i + 1) * 1300); await chrome.storage.sync.set(c) }', text)
	await b.home.wait_for_timeout(1500)
	assert any(n['note'] == 'from the laptop' for n in await b.db('notes'))
	assert not (await b.send({'type': 'getState'}))['config']['textIndexEnabled']
	await b.send({'type': 'setConfig', 'patch': {'syncEnabled': False}})

	for view in ('timeline', 'highlights', 'archive'):
		page = await b.page(f'library.html#{view}')
		await page.wait_for_selector(f'[data-view="{view}"] li')
		if view == 'archive':
			await page.click('[data-read]')
			await page.wait_for_selector('.saved-text')
		await page.close()


async def check_insights(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	assert b.welcomed, 'the welcome page did not open on install'
	assert await ev('() => chrome.i18n.getMessage("menu_archive")') == 'Archive this tab'
	assert await ev('() => chrome.runtime.getManifest().name') == 'Tab Haven'
	await b.open(base + 'story.html?i0')
	report = await b.send({'type': 'insights'})
	assert report['opened'] >= 1 and report['open'] >= 2 and any(s['site'] == '127.0.0.1' for s in report['sites']), report
	for name, wanted in (('library.html#insights', 'table.sites tbody tr'), ('library.html#settings', '#dupe-allow'), ('welcome.html', 'a.btn-primary')):
		page = await b.page(name)
		await page.wait_for_selector(wanted)
		if 'library' in name:
			assert await page.get_attribute('[data-nav].active', 'aria-current') == 'page'
		await page.close()


async def check_open_list(b: Browser, base: str) -> None:
	page = await b.page('dashboard.html')
	text = f'{base}story.html?l1\n{base}story.html?l2\nnot an address\n'
	await page.set_input_files('#open-list', files=[{'name': 'reading.txt', 'mimeType': 'text/plain', 'buffer': text.encode()}])
	# The page's policy forbids wait_for_function, and the panel is folded away.
	await page.wait_for_selector('#open-status:has-text("Opened 2 tabs.")', state='attached')
	await b.home.wait_for_timeout(500)
	groups = await b.worker.evaluate('async () => Promise.all((await chrome.tabs.query({})).filter(t => (t.url || t.pendingUrl).includes("?l")).map(async t => (await chrome.tabGroups.get(t.groupId)).title))')
	assert groups == ['reading', 'reading'], groups
	await page.close()


async def check_habits_and_sync(b: Browser, base: str) -> None:
	ev = b.worker.evaluate
	# The budget count survives a page loading in the tab.
	await b.send({'type': 'setConfig', 'patch': {'tabBudgetEnabled': True, 'tabBudget': 1}})
	for n in range(3):
		await b.open(f'{base}story.html?badge={n}')
	tab = await b.open(base + 'story.html?badge=last')
	await b.home.wait_for_timeout(1500)
	badge = await ev('async i => chrome.action.getBadgeText({tabId: i})', tab)
	assert badge.startswith('+'), repr(badge)
	await b.send({'type': 'setConfig', 'patch': {'tabBudgetEnabled': False}})

	# Snooze from Triage.
	before = len(await b.db('snoozed'))
	page = await b.page('library.html#triage')
	await page.wait_for_selector('#triage-card h2')
	await page.keyboard.press('s')
	await b.home.wait_for_timeout(1500)
	assert len(await b.db('snoozed')) == before + 1, 'triage snooze'
	await page.close()

	# Grouping the extension does itself teaches no rule.
	await ev('() => chrome.storage.local.remove("thHabits")')
	ids = [await b.open(f'{base}story.html?h{n}') for n in range(3)]
	await b.send({'type': 'addToGroup', 'tabIds': ids, 'name': 'Machine', 'auto': True})
	await b.home.wait_for_timeout(5000)
	assert not await ev('async () => (await chrome.storage.local.get("thHabits")).thHabits'), 'own grouping was learned'

	# A grouping from an earlier browser session cannot be undone by its old ids.
	assert any(h['label'] == 'Grouped 3 tabs' for h in (await b.send({'type': 'history'}))['items'])
	await ev('() => chrome.storage.session.set({thSessionStart: Date.now() + 7200000})')
	assert not any(h['label'].startswith('Grouped') for h in (await b.send({'type': 'history'}))['items'])

	# A deleted note stays deleted through sync, and a newer edit from elsewhere arrives.
	url = base + 'story.html?r9'
	await b.send({'type': 'setNote', 'url': url, 'note': 'first'})
	await b.send({'type': 'setConfig', 'patch': {'syncEnabled': True}})
	await b.home.wait_for_timeout(1500)
	read = 'async () => { const s = await chrome.storage.sync.get(null); let t = ""; for (let i = 0; s["thSync" + i] !== undefined; i++) t += s["thSync" + i]; return t }'
	write = 'async t => { const c = {}; for (let i = 0; i * 1300 < t.length; i++) c["thSync" + i] = t.slice(i * 1300, (i + 1) * 1300); await chrome.storage.sync.set(c) }'
	old = json.loads(await ev(read))
	await b.send({'type': 'setNote', 'url': url, 'note': ''})
	await b.home.wait_for_timeout(4500)
	old['config']['triageSize'] = 11  # anything that makes the body differ
	await ev(write, json.dumps(old))
	await b.home.wait_for_timeout(2000)
	assert not any(n['url'] == url for n in await b.db('notes')), 'a deleted note came back'
	assert not any(n['url'] == url for n in json.loads(await ev(read))['notes']), 'the deletion was not sent back'
	newer = json.loads(await ev(read))
	note = next(n for n in old['notes'] if n['url'] == url)
	newer['notes'].append(note | {'note': 'edited elsewhere', 'at': note['at'] + 10 ** 7})
	await ev(write, json.dumps(newer))
	await b.home.wait_for_timeout(2000)
	assert any(n['url'] == url and n['note'] == 'edited elsewhere' for n in await b.db('notes')), 'newer edit not taken'
	await b.send({'type': 'setConfig', 'patch': {'syncEnabled': False}})


async def check_explain_video(b: Browser, base: str) -> None:
	page = await b.page('library.html#settings')
	# A secret is typed into a password field, and stays hidden until asked for.
	assert await page.get_attribute('#video-key', 'type') == 'password'
	assert await page.get_attribute('#video-keys-link', 'href') == 'https://aistudio.google.com/apikey'
	await page.wait_for_selector('#video-status:has-text("No key saved.")')
	await page.evaluate("""async () => {
		await chrome.storage.local.remove(['thGeminiKey', 'thGeminiModel', 'thGithubToken']);
		await chrome.storage.local.set({thGeminiKey: 'e2e-secret-key'});
	}""")
	await page.reload()
	await page.wait_for_selector('#video-status:has-text("Key saved")')
	assert 'Key saved' in (await page.get_attribute('#video-key', 'placeholder')), 'a saved key is not announced'
	await page.click('#video-reveal')
	assert await page.get_attribute('#video-key', 'type') == 'text' and await page.input_value('#video-key') == 'e2e-secret-key', 'the saved key cannot be seen'
	await page.click('#video-reveal')
	assert await page.get_attribute('#video-key', 'type') == 'password' and await page.input_value('#video-key') == ''
	await page.evaluate("""async () => {
		await chrome.storage.local.remove(['thGeminiKey', 'thGeminiModel']);
		await chrome.storage.local.set({thVideoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', thVideoTitle: 'AI news for the week'});
	}""")
	# A new tab lands on the video view, the way the popup opens it.
	video = await b.page('library.html#video')
	await video.wait_for_selector('#video-list li')
	assert 'Add a Gemini API key in Settings first.' in await video.inner_text('#video-list'), await video.inner_text('#video-list')
	assert 'AI news for the week' in await video.inner_text('#video-title')
	# Nothing was asked of Google, and nothing was cached.
	assert not await video.evaluate("() => THDB.all('videos')"), 'a video was cached without a key'
	# The way to fix it is one click away.
	await video.click('#video-list button[data-action="settings"]')
	assert await video.evaluate("() => document.querySelector('[data-view=video]').hidden && !document.querySelector('[data-view=settings]').hidden")
	# A page that is not a video is refused before any request too.
	await page.evaluate("() => chrome.storage.local.set({thVideoUrl: 'https://example.com/article'})")
	await video.goto(b.root + 'library.html#video')
	await video.wait_for_selector('#video-list li')
	assert 'This works on YouTube videos.' in await video.inner_text('#video-list'), await video.inner_text('#video-list')
	await video.close()
	await page.close()


def decode_download(entry: dict) -> str:
	return unquote(entry['url'].split(',', 1)[1]) if entry.get('url', '').startswith('data:') else ''


async def check_save_to_files(b: Browser, base: str) -> None:
	one = await b.open(base + 'article.html')
	two = await b.open(base + 'story.html')
	out = await b.send({'type': 'savePages', 'tabIds': [one, two]})
	assert out.get('saved') == 2 and not out.get('failed'), out
	root = out['folder']
	assert re.fullmatch(r'tab-haven/saved/\d{4}-\d\d-\d\d-\d{4}', root), root
	await b.home.wait_for_timeout(1500)
	# Playwright captures downloads, so the requested path is lost; the files are identified by content.
	files = await b.worker.evaluate('async () => (await chrome.downloads.search({})).map(d => ({url: d.url, state: d.state}))')
	markdowns = [decode_download(f) for f in files if f['url'].startswith('data:text/markdown')]
	index_text = [m for m in markdowns if m.startswith('# Saved pages')][0]
	assert 'Otters' in index_text and 'Story' in index_text, index_text
	assert re.search(r'\(01-[^)]*Otters[^)]*\.md\)', index_text), index_text
	body = [m for m in markdowns if m.startswith('# Otters') and 'Website: ' in m][0]
	# The clipping says where it came from, when, and how much text it holds.
	assert re.search(r'(?m)^Website: (127\.0\.0\.1|localhost)$', body) and re.search(r'Saved: \d{4}-\d\d-\d\d \d\d:\d\d', body) and 'Words: ' in body, body[:300]
	# Pictures and the screenshot are addressed relative to the file, so the folder can move.
	assert re.search(r'^\[img-[^\]]+\]: Otters-A-Field-Guide-images/[0-9a-f]{16}\.', body, re.M), body[-500:]
	assert not re.search(r'\]: tab-haven/', body), body[-400:]
	if '![Screenshot of the page][shot]' in body:
		assert re.search(r'^\[shot\]: Otters-A-Field-Guide-images/[0-9a-f]{16}\.png', body, re.M), body[-300:]

	# A page that is not a video cannot have its transcript saved.
	refused = await b.send({'type': 'videoSave', 'tabId': one})
	assert refused.get('error') == 'not-video', refused

	# The agent may save text it supplies, but cannot choose where by naming a path.
	r = await b.home.evaluate("() => chrome.runtime.sendMessage({type: 'TH_AGENT_CALL', op: 'save_text', params: {name: '../../etc/notes', text: 'hello from thuon'}})")
	assert r.get('ok') and r['file'] == 'tab-haven/from-thuon/etc-notes.md', r
	await b.home.wait_for_timeout(800)
	saved = await b.worker.evaluate('async () => (await chrome.downloads.search({})).map(d => d.url)')
	assert any('hello%20from%20thuon' in u or 'hello from thuon' in decode_download({'url': u}) for u in saved if u.startswith('data:text/markdown'))


async def check_store_build(b: Browser, base: str) -> None:
	import zipfile
	out = subprocess.run(['node', 'tools/package.js'], cwd=SRC, check=True, capture_output=True, text=True).stdout.strip()
	with tempfile.TemporaryDirectory() as tmp:
		with zipfile.ZipFile(out) as z:
			names = z.namelist()
			z.extractall(f'{tmp}/ext')
		assert 'update-ui.js' not in names and not [n for n in names if n.startswith(('store/', 'tests/', '.'))], names
		manifest = json.loads(Path(tmp, 'ext', 'manifest.json').read_text())
		assert 'debugger' not in json.dumps(manifest) and len(manifest['description']) <= 132
		assert Path(tmp, 'ext', 'icons', '128.png').read_bytes() == Path(SRC, 'icons', 'store-128.png').read_bytes()
		for page in Path(tmp, 'ext').glob('*.html'):
			assert 'open-updates' not in page.read_text() and 'update-ui' not in page.read_text(), page.name
		async with Browser(b.p, f'{tmp}/ext', f'{tmp}/profile') as store:
			for name in ('popup.html', 'sidepanel.html', 'library.html#settings'):
				await store.page(name)
			dash = store.home
			await dash.bring_to_front()
			await dash.click('#palette-open')
			await dash.keyboard.type('updates')
			assert await dash.locator('#palette-list li').count() == 0
			await dash.wait_for_timeout(500)
			assert store.errors == [], store.errors


async def check_pages(b: Browser, base: str) -> None:
	for name in ('popup.html', 'sidepanel.html', 'library.html', 'library.html?q=story#search'):
		page = await b.page(name)
		await page.wait_for_timeout(600)
		if name == 'sidepanel.html':
			await page.fill('#q', 'story')
			await page.wait_for_selector('#hits .hit')
			assert await page.locator('#groups details').count() > 0
			await page.locator('#groups details.group > summary').first.click()
			await page.locator('#groups .export-menu > summary').first.click()
			async with page.expect_download():
				await page.locator('#groups [data-export=md]').first.click()
		if name == 'popup.html':
			await page.fill('#q', 'story')
			await page.wait_for_selector('#results .hit')
			assert 'chrome-extension://' not in await page.inner_text('#results'), 'own pages listed'
		if os.environ.get('SHOTS'):
			await page.set_viewport_size({'width': 420 if name != 'library.html' else 1000, 'height': 760})
			await page.screenshot(path=f"{os.environ['SHOTS']}/{name.split('.')[0]}.png")
		await page.close()


async def check_restart(p, ext: str, profile: str, base: str) -> None:
	url = base + '?survivor'
	async with Browser(p, ext, profile) as b:
		await b.open(url)
		await b.home.wait_for_timeout(500)
		library = await b.page('library.html')
		old = 'async u => { const old = Date.now() - 40 * TH.DAY; await THDB.put("ages", {key: TH.urlKey(u), firstSeen: old, lastUsed: old, reviewedAt: 0}) }'
		await library.evaluate(old, url)
	async with Browser(p, ext, profile) as b:
		await b.open(url)
		state = await b.send({'type': 'getState'})
		tab = [t for t in state['tabs'] if t['url'] == url][-1]
		assert state['firstSeen'][str(tab['id'])] < state['now'] - 39 * 86400000, 'age lost on restart'


async def main() -> None:
	with tempfile.TemporaryDirectory() as tmp:
		site = f'{tmp}/site'
		os.mkdir(site)
		Path(site, 'index.html').write_text('<title>Jira board</title><script>window.x = new Array(1e6).fill(1)</script>')
		Path(site, 'article.html').write_text('''<title>Otters: A Field Guide</title><nav>SITE MENU</nav><article><h1>Otters: A Field Guide</h1>
			<h2>Habits</h2><p>They are <strong>very</strong> playful and <em>quick</em>. See <a href="river.html">a river</a>.<a href="javascript:alert(1)"></a></p>
			<ul><li>swim</li><li>dive<ul><li>deeply</li></ul></li></ul><ol><li>first</li><li>second</li></ol>
			<blockquote><p>Hold hands while sleeping.</p></blockquote><pre><code class="language-python">if  x:\n    print("`hi`")\n</code></pre><p>Use <code>ls -l</code> here.</p><ol><li>install<pre>def f():\n    return 1\n\nf()</pre></li></ol><blockquote><pre>  indented</pre></blockquote>
			<table><tr><th>Species</th><th>Size</th></tr><tr><td>Sea | river</td><td>big</td></tr></table><img src="otter.png" alt="An otter" width="100" height="100">
			<p># not a heading</p><p>1. not a list</p><p>a*b_c &lt;tag&gt;</p><div style="display:none">SECRET</div><button>Subscribe</button>
			<script>alert(0)</script></article><footer>FOOTER TEXT</footer>''')
		png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==')
		for name in ('otter.png', 'far.png', 'plain.png'):
			Path(site, name).write_bytes(png)
		Path(site, 'pictures.html').write_text('''<title>Pictures</title><style>.box { fill: rgb(1, 2, 3) }</style><article><p>''' + 'Words about otters. ' * 40 + '''</p>
			<img src="otter.png" alt="An otter" width="200" height="100"><img src="plain.png" width="200" height="100"><img id="far" alt="Far away" width="200" height="100">
			<img src="otter.png?pixel" alt="pixel" width="1" height="1"><img src="gone.png" alt="Gone" width="200" height="100">
			<svg width="200" height="100" aria-label="Flow chart"><rect class="box" width="100" height="50"/><text x="5" y="70">start here</text></svg>
			<svg width="16" height="16"><circle r="8"/></svg><canvas width="120" height="90"></canvas>
			<script>document.getElementById('far').src = 'http://localhost:' + location.port + '/far.png';
			document.querySelector('canvas').getContext('2d').fillRect(0, 0, 60, 45);</script></article>''')
		Path(site, 'story.html').write_text('<title>Story</title><p>A pangolin walked past.</p>')
		server, base = serve(site)
		async with async_playwright() as p:
			for memory in (False, True):
				async with Browser(p, build(tmp, memory), f'{tmp}/profile-{memory}') as b:
					checks = [functools.partial(check_groups_and_memory, memory=memory)]
					if not memory:
						checks += [check_archive, check_auto_archive_and_triage, check_notes_snooze_nudge_search,
							check_text_snapshots_bookmarks_backup, check_mirror_and_organizer, check_links_and_topics, check_group_sorting, check_menus, check_page_markdown, check_page_pictures, check_hostile_pictures, check_add_to_group, check_layout, check_group_placing, check_merge_groups, check_archive_shortcut, check_tab_menu, check_no_page_lost, check_agent, check_review_fixes, check_tab_color, check_subgroups, check_group_ungrouped, check_tidy, check_organise, check_keeping, check_insights, check_open_list, check_habits_and_sync, check_explain_video, check_save_to_files, check_store_build, check_pages, check_updates]
					for check in checks:
						await check(b, base)
						print('ok', getattr(check, '__name__', 'groups_and_memory'), 'memory' if memory else '')
					unexpected = [e for e in b.errors if 'missing.html' not in e and '404' not in e]
					assert not unexpected, unexpected
			await check_restart(p, f'{tmp}/ext-False', f'{tmp}/profile-restart', base)
			print('ok restart')
		server.shutdown()


if __name__ == '__main__':
	asyncio.run(main())
