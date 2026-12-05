"""Regenerates the Web Store artwork: padded icon, promo tile and screenshots of invented tabs.

Run from the repository root: python3 store/make-assets.py
"""
import asyncio
import base64
import os
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'store'
sys.path.insert(0, str(ROOT / 'tests'))
import e2e  # noqa: E402
from playwright.async_api import async_playwright  # noqa: E402

# Invented sites, so no real company or person appears in a listing.
PAGES = [
	('tracker', '🐞', 'Fix the flaky sign-in test'), ('tracker', '🐞', 'Release checklist for March'), ('code', '🔧', 'Review: faster tab search'),
	('docs', '📘', 'Window functions, explained'), ('docs', '📘', 'Writing an incident report'),
	('reading', '📰', 'The quiet life of sea otters'), ('reading', '📰', 'Why we sleep badly'), ('reading', '📰', 'A short history of the index card'),
	('travel', '✈️', 'Flights to Lisbon in May'), ('travel', '✈️', 'Where to stay near the old town'),
	('recipes', '🍲', 'Weeknight lentil soup'), ('recipes', '🍲', 'Flatbread with only three things'),
	('shop', '🛒', 'Standing desks compared'), ('video', '🎬', 'How a lighthouse lens works'), ('mail', '✉️', 'Draft: quarterly update'),
	('reading', '📰', 'The quiet life of sea otters'), ('recipes', '🍲', 'Weeknight lentil soup'),
]
GROUPS = [('Work', 'blue', range(0, 5)), ('Reading', 'green', range(5, 8)), ('Lisbon trip', 'orange', range(8, 10))]


def data_icon(emoji: str) -> str:
	return 'data:image/svg+xml,' + quote(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><text y="26" font-size="26">{emoji}</text></svg>')


async def artwork(p) -> None:
	exe = e2e.find_chrome()
	browser = await p.chromium.launch(**({'executable_path': exe} if exe else {}))
	svg = (ROOT / 'icons' / 'icon.svg').read_text()
	art = lambda size: svg.replace('<svg ', f'<svg style="display:block" width="{size}" height="{size}" ', 1)
	# Tiny viewports tile badly in headless Chrome, so draw in a larger one and clip.
	page = await browser.new_page(viewport={'width': 600, 'height': 400})
	await page.set_content(f'<body style="margin:0;padding:16px">{art(96)}')
	await page.screenshot(path=str(OUT / 'icon-128.png'), omit_background=True, clip={'x': 0, 'y': 0, 'width': 128, 'height': 128})
	await page.set_viewport_size({'width': 440, 'height': 280})
	await page.set_content(f'''<body style="margin:0;width:440px;height:280px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
		background:linear-gradient(135deg,#2b1a5e,#7a1d6e);color:#fff;font-family:-apple-system,sans-serif">{art(104)}
		<div style="font-size:38px;font-weight:700">Tab <i style="font-family:Georgia,serif;color:#ffb3d9">Haven</i></div>
		<div style="font-size:16px;opacity:.9">Keep every tab. Lose the clutter.</div>''')
	await page.screenshot(path=str(OUT / 'promo-440x280.png'))
	await browser.close()


async def main() -> None:
	with tempfile.TemporaryDirectory() as tmp:
		site = Path(tmp, 'site')
		site.mkdir()
		for i, (_, emoji, title) in enumerate(PAGES):
			body = f'<!doctype html><meta charset="utf-8"><link rel="icon" href="{data_icon(emoji)}"><title>{title}</title><p>{title}</p>'
			(site / f'p{i}.html').write_text(body, encoding='utf-8')
		server, base = e2e.serve(str(site))
		port = base.rstrip('/').rsplit(':', 1)[1]
		urls = [f'http://{host}.example/p{i if i < 15 else (5 if i == 15 else 10)}.html' for i, (host, _, _) in enumerate(PAGES)]
		async with async_playwright() as p:
			await artwork(p)
			ext = e2e.build(tmp, False)
			options = {'headless': False, 'ignore_default_args': ['--disable-extensions'], 'args': ['--headless=new', f'--disable-extensions-except={ext}',
				f'--load-extension={ext}', f'--host-resolver-rules=MAP *.example 127.0.0.1:{port}']}
			if e2e.find_chrome():
				options['executable_path'] = e2e.find_chrome()
			ctx = await p.chromium.launch_persistent_context(f'{tmp}/profile', **options)
			worker = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
			root = f'chrome-extension://{worker.url.split("/")[2]}/'
			home = await ctx.new_page()
			await home.goto(root + 'library.html')
			ids = await home.evaluate('''async urls => { const ids = []; for (const url of urls) ids.push((await chrome.tabs.create({url, active: false})).id);
				await new Promise(r => setTimeout(r, 4000)); return ids }''', urls)
			for name, color, members in GROUPS:
				await home.evaluate('async ([i, n, c]) => { const g = await chrome.tabs.group({tabIds: i}); await chrome.tabGroups.update(g, {title: n, color: c}) }', [[ids[m] for m in members], name, color])
			# Give the pages a believable age.
			await home.evaluate('''async urls => { const day = 86400000; for (const [i, u] of urls.entries()) { const at = Date.now() - ((i * 3) % 23 + 1) * day;
				await THDB.put("ages", {key: TH.urlKey(u), firstSeen: at - 9 * day, lastUsed: at, reviewedAt: 0}) }
				await chrome.runtime.sendMessage({type: "setNote", url: urls[8], note: "Compare prices before Friday"});
				await chrome.storage.session.set({thSessionStart: Date.now() + 3600000}) }''', urls)
			await home.evaluate('u => chrome.runtime.sendMessage({type: "setNote", url: u, note: "Send this to the book club"})', urls[5])
			await home.evaluate('i => chrome.runtime.sendMessage({type: "archiveTabs", tabIds: i})', [ids[7], ids[9], ids[12], ids[13]])
			await home.evaluate('() => chrome.storage.local.set({thWelcomeDone: true})')
			await home.evaluate('async () => { for (const t of await chrome.tabs.query({})) if ((t.url || t.pendingUrl) === "about:blank") await chrome.tabs.remove(t.id) }')

			async def shot(number: int, name: str, path: str, scheme: str = 'light', act=None) -> None:
				page = await ctx.new_page()
				await page.set_viewport_size({'width': 1280, 'height': 800})
				await page.emulate_media(color_scheme=scheme)
				await page.goto(root + path)
				await page.wait_for_timeout(1500)
				# The published build has no update button.
				await page.evaluate('() => document.querySelectorAll(".open-updates").forEach(b => b.remove())')
				if act:
					await act(page)
					await page.wait_for_timeout(600)
				await page.screenshot(path=str(OUT / 'screenshots' / f'{number}-{name}.png'))
				await page.close()

			async def select(page) -> None:
				for m in (10, 11):
					await page.check(f'.row-check[data-id="{ids[m]}"]')

			async def commands(page) -> None:
				await page.click('#palette-open')
				await page.keyboard.type('group')

			await home.close()
			home = await ctx.new_page()
			await home.goto(root + 'sidepanel.html')
			await shot(1, 'dashboard', 'dashboard.html')
			await shot(2, 'selection', 'dashboard.html', 'light', select)
			await shot(3, 'commands', 'dashboard.html', 'dark', commands)
			await shot(4, 'triage', 'library.html#triage')
			await shot(5, 'archive', 'library.html#archive', 'dark')
			await ctx.close()
		server.shutdown()
	print('wrote', ', '.join(sorted(os.listdir(OUT / 'screenshots'))))


if __name__ == '__main__':
	asyncio.run(main())
