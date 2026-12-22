"""Hundreds of tabs: every address must be open or stored after every operation.

	python3 tests/stress.py            # 400 tabs
	TABS=1000 python3 tests/stress.py
"""

import asyncio
import collections
import json
import os
import sys
import tempfile
import time
from pathlib import Path

from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).parent))
import e2e

TABS = int(os.environ.get('TABS', 400))


async def ask(b: e2e.Browser, message: dict) -> dict:
	return await asyncio.wait_for(b.home.evaluate('m => chrome.runtime.sendMessage(m)', message), 600)


async def open_urls(b: e2e.Browser, base: str) -> collections.Counter:
	found = await b.home.evaluate('async base => (await chrome.tabs.query({})).map(t => t.url || t.pendingUrl).filter(u => u.startsWith(base))', base)
	return collections.Counter(found)


async def ids(b: e2e.Browser, base: str) -> list[int]:
	return await b.home.evaluate('async base => (await chrome.tabs.query({})).filter(t => (t.url || t.pendingUrl).startsWith(base)).map(t => t.id)', base)


async def settle(b: e2e.Browser, base: str, want: int) -> collections.Counter:
	for _ in range(240):
		found = await open_urls(b, base)
		loading = await b.home.evaluate('async () => (await chrome.tabs.query({status: "loading"})).length')
		if sum(found.values()) == want and not loading:
			return found
		await b.home.wait_for_timeout(500)
	raise AssertionError(f'wanted {want} tabs, have {sum((await open_urls(b, base)).values())}')


def done(what: str, since: float) -> None:
	print(f'ok {what} ({time.time() - since:.1f}s)', flush=True)


async def run(b: e2e.Browser, base: str) -> None:
	# Hash routes, query strings and exact copies, spread over three windows.
	urls = [f'{base}?n={i}' if i % 3 else f'{base}#/item/{i}' for i in range(TABS - 20)] + [f'{base}?n=1'] * 20
	want = collections.Counter(urls)
	start = time.time()
	await b.home.evaluate('''async urls => { const third = Math.ceil(urls.length / 3);
		for (let w = 0; w < 3; w++) { const part = urls.slice(w * third, (w + 1) * third);
			const win = await chrome.windows.create({url: part[0], focused: false});
			for (const url of part.slice(1)) await chrome.tabs.create({windowId: win.id, url, active: false}); } }''', urls)
	assert await settle(b, base, TABS) == want
	done(f'opened {TABS} tabs', start)

	start = time.time()
	state = await ask(b, {'type': 'getState'})
	assert len(state['tabs']) >= TABS
	everything = await ids(b, base)
	assert not (await ask(b, {'type': 'addToGroup', 'tabIds': everything[:TABS // 2], 'name': 'Half', 'windowId': state['tabs'][0]['windowId']})).get('error')
	assert not (await ask(b, {'type': 'sortGroups', 'how': 'title'})).get('error')
	assert await open_urls(b, base) == want
	done('list, group and sort', start)

	start = time.time()
	archived = await ask(b, {'type': 'archiveTabs', 'tabIds': await ids(b, base)})
	await settle(b, base, 0)
	rows = await b.db('archive')
	assert set(want) <= {r['url'] for r in rows}, set(want) - {r['url'] for r in rows}
	done(f'archived all ({archived["archived"]} reported, {len(rows)} entries)', start)

	start = time.time()
	await ask(b, {'type': 'restoreArchive', 'ids': [r['id'] for r in rows]})
	back = await settle(b, base, len(rows))
	assert set(back) == set(want) and await b.db('archive') == [], (len(back), len(await b.db('archive')))
	done('restored all', start)

	start = time.time()
	count = sum(back.values())
	await ask(b, {'type': 'snoozeTabs', 'tabIds': await ids(b, base), 'wakeAt': int(time.time() * 1000) + 3600_000})
	await settle(b, base, 0)
	sleeping = await b.db('snoozed')
	assert collections.Counter(r['url'] for r in sleeping) == back, len(sleeping)
	await ask(b, {'type': 'wakeSnoozed', 'ids': [r['id'] for r in sleeping]})
	assert await settle(b, base, count) == back and await b.db('snoozed') == []
	done('snoozed and woke all', start)

	start = time.time()
	both = await ids(b, base)
	await b.home.evaluate('ids => Promise.all([1, 2, 3].map(() => chrome.runtime.sendMessage({type: "archiveTabs", tabIds: ids})))', both)
	await settle(b, base, 0)
	rows = await b.db('archive')
	assert set(want) <= {r['url'] for r in rows} and len({r['url'] for r in rows}) == len(rows), len(rows)
	done('three archive requests at once', start)

	start = time.time()
	backup = await ask(b, {'type': 'exportData'})
	text = json.dumps(backup)
	await ask(b, {'type': 'deleteArchive', 'ids': [r['id'] for r in rows]})
	assert await b.db('archive') == []
	imported = await ask(b, {'type': 'importData', 'text': text})
	assert not imported.get('error'), imported
	assert {r['url'] for r in await b.db('archive')} == {r['url'] for r in rows}
	done('backup and import', start)

	# Stop the service worker in the middle of an archive; nothing may be lost.
	rows = await b.db('archive')
	await ask(b, {'type': 'restoreArchive', 'ids': [r['id'] for r in rows]})
	await settle(b, base, len(rows))
	cdp = await b.ctx.new_cdp_session(b.home)
	await cdp.send('ServiceWorker.enable')
	for pause in (20, 150, 600):
		start = time.time()
		await b.home.evaluate('ids => { chrome.runtime.sendMessage({type: "archiveTabs", tabIds: ids}).catch(() => {}) }', await ids(b, base))
		await b.home.wait_for_timeout(pause)
		await cdp.send('ServiceWorker.stopAllWorkers')
		await b.home.wait_for_timeout(2000)
		await ask(b, {'type': 'getState'})
		open_now = await open_urls(b, base)
		stored = {r['url'] for r in await b.db('archive')}
		lost = set(want) - set(open_now) - stored
		assert not lost, f'{len(lost)} addresses lost, e.g. {sorted(lost)[:3]}'
		done(f'worker stopped {pause}ms into archiving: {sum(open_now.values())} still open, {len(stored)} stored', start)
		rows = await b.db('archive')
		if rows:
			await ask(b, {'type': 'restoreArchive', 'ids': [r['id'] for r in rows]})
		await b.home.wait_for_timeout(3000)
	assert b.errors == [], b.errors[:5]


async def main() -> None:
	with tempfile.TemporaryDirectory() as tmp:
		site = f'{tmp}/site'
		os.mkdir(site)
		Path(site, 'p.html').write_text('<title>Page</title><p>words</p>')
		server, base = e2e.serve(site)
		async with async_playwright() as p:
			async with e2e.Browser(p, e2e.build(tmp, False), f'{tmp}/profile') as b:
				await run(b, base + 'p.html')
		server.shutdown()


if __name__ == '__main__':
	asyncio.run(main())
