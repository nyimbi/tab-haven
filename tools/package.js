'use strict';

// Builds the Web Store upload: runtime files only, and never the debugger permission.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { setDebugger } = require('./memory-permission.js');

const ROOT = path.join(__dirname, '..');
const RUNTIME = /^[^.][\w-]*\.(js|html|css)$/;
// Only useful in a git checkout; the Web Store delivers its own updates.
const CHECKOUT_ONLY = new Set(['update-ui.js']);

function stage(outDir) {
  fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });
  const files = fs.readdirSync(ROOT).filter((f) => RUNTIME.test(f) && !CHECKOUT_ONLY.has(f))
    .concat('LICENSE', ['16', '32', '48', '128'].map((n) => 'icons/' + n + '.png'), 'icons/icon.svg');
  for (const f of files) fs.copyFileSync(path.join(ROOT, f), path.join(outDir, f));
  fs.cpSync(path.join(ROOT, '_locales'), path.join(outDir, '_locales'), { recursive: true });
  // The store listing wants artwork with a transparent margin.
  fs.copyFileSync(path.join(ROOT, 'icons', 'store-128.png'), path.join(outDir, 'icons', '128.png'));
  for (const f of files.filter((n) => n.endsWith('.html'))) {
    const file = path.join(outDir, f);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/<!-- update:start -->[\s\S]*?<!-- update:end -->/g, ''));
  }
  const manifest = setDebugger(JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')), false);
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  // Hide the memory section; its elements stay so the dashboard script is unchanged.
  const page = path.join(outDir, 'dashboard.html');
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(/<!-- memory:start -->\s*<details>/, '<details hidden>'));
  return { manifest, files: files.concat('manifest.json', '_locales/en/messages.json') };
}

function build() {
  const dist = path.join(ROOT, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const outDir = fs.mkdtempSync(path.join(dist, 'build-'));
  const { manifest, files } = stage(outDir);
  const zip = path.join(dist, 'tab-haven-' + manifest.version + '.zip');
  fs.rmSync(zip, { force: true });
  execFileSync('zip', ['-q', zip, ...files], { cwd: outDir });
  fs.rmSync(outDir, { recursive: true, force: true });
  return zip;
}

module.exports = { stage, build };
if (require.main === module) console.log(build());
