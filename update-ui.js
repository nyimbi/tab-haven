'use strict';

// "Updates" dialog on the dashboard and Library: compare this copy with GitHub, and reload the extension.
(function () {
  const TH = window.TH;
  const API = 'https://api.github.com/repos/nyimbi/tab-haven/compare/';
  const RAW_MANIFEST = 'https://raw.githubusercontent.com/nyimbi/tab-haven/main/manifest.json';

  // Reads a file from the extension's folder as it is on disk now.
  async function file(path) {
    try {
      const r = await fetch(chrome.runtime.getURL(path), { cache: 'no-store' });
      return r.ok ? await r.text() : null;
    } catch (e) {
      return null;
    }
  }

  async function remoteJson(url) {
    const r = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (r.status === 404) return null;
    if (r.status === 403 || r.status === 429) throw new Error('GitHub is limiting requests. Try again in an hour.');
    if (!r.ok) throw new Error('GitHub answered ' + r.status + '.');
    return r.json();
  }

  async function check() {
    const head = await file('.git/HEAD');
    const ref = TH.headRef(head);
    const disk = TH.commitId(head, ref ? await file('.git/' + ref) : null, ref ? await file('.git/packed-refs') : null);
    const manifest = await file('manifest.json');
    const facts = {
      disk,
      loaded: (await chrome.storage.session.get('thLoadedCommit')).thLoadedCommit || null,
      diskVersion: manifest ? JSON.parse(manifest).version : null,
      runningVersion: chrome.runtime.getManifest().version
    };
    try {
      if (disk) {
        facts.compare = await remoteJson(API + disk + '...main');
      } else {
        const latest = await remoteJson(RAW_MANIFEST);
        facts.remoteVersion = latest && latest.version;
      }
    } catch (e) {
      facts.error = String((e && e.message) || e);
    }
    return TH.updateReport(facts);
  }

  async function reload() {
    // Reloading closes the extension's own pages, so note which one to bring back.
    const page = location.pathname.endsWith('library.html') ? 'library.html#settings' : 'dashboard.html';
    await chrome.storage.local.set({ thReopen: page });
    chrome.runtime.reload();
  }

  const dialog = document.createElement('dialog');
  dialog.id = 'update-dialog';
  dialog.className = 'dialog';
  dialog.setAttribute('aria-labelledby', 'update-title');
  dialog.innerHTML =
    '<h2 id="update-title" class="table-title">Updates</h2>' +
    '<p id="update-status" role="status"></p>' +
    '<ul id="update-changes" class="update-changes"></ul>' +
    '<div class="inline-form">' +
      '<button type="button" id="update-reload" class="btn btn-small btn-primary">Reload Tab Haven</button>' +
      '<button type="button" id="update-check" class="btn btn-small">Check again</button>' +
      '<button type="button" id="update-close" class="btn btn-small">Close</button>' +
    '</div>';
  document.body.appendChild(dialog);
  const $ = (id) => document.getElementById(id);

  async function run() {
    $('update-status').textContent = 'Checking…';
    $('update-changes').replaceChildren();
    $('update-check').disabled = true;
    const report = await check().catch((e) => ({ message: 'The check failed: ' + e.message, changes: [] }));
    $('update-status').textContent = report.message;
    $('update-changes').replaceChildren(...report.changes.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
    $('update-check').disabled = false;
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.open-updates')) return;
    dialog.showModal();
    run();
  });
  $('update-check').addEventListener('click', run);
  $('update-reload').addEventListener('click', reload);
  $('update-close').addEventListener('click', () => dialog.close());
})();
