'use strict';

// Builds the Web Store upload: runtime files only, and never the debugger permission.
// The build verifies itself: every file a shipped HTML references must exist in the
// staging dir, no debugger permission, no leftover build markers.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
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
  const shipped = files.concat('manifest.json', '_locales/en/messages.json');
  verify(outDir, files);
  return { manifest, files: shipped };
}

// A packaged page that points at a missing file works in a git checkout and breaks
// in the zip, which is the worst time to find out. Fail the build instead.
function verify(outDir, files) {
  const problems = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  if (JSON.stringify(manifest.permissions || []).includes('debugger') || JSON.stringify(manifest.optional_permissions || []).includes('debugger')) {
    problems.push('manifest still carries the debugger permission');
  }
  for (const f of files.filter((n) => n.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(outDir, f), 'utf8');
    if (html.includes('update:start') || html.includes('update:end') || html.includes('memory:start')) {
      problems.push(f + ' still carries build markers');
    }
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const ref = m[1].split(/[?#]/)[0];
      if (!ref || /^(https?:|chrome:|data:|mailto:)/.test(ref)) continue;
      if (!fs.existsSync(path.join(outDir, ref))) problems.push(f + ' references missing file ' + ref);
    }
  }
  for (const icon of Object.values(manifest.icons || {})) {
    if (!fs.existsSync(path.join(outDir, icon))) problems.push('manifest icon missing: ' + icon);
  }
  if (problems.length) throw new Error('Package verification failed:\n- ' + problems.join('\n- '));
}

function build() {
  const dist = path.join(ROOT, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  // Clear staging dirs left behind by an interrupted build.
  for (const d of fs.readdirSync(dist).filter((n) => n.startsWith('build-'))) {
    fs.rmSync(path.join(dist, d), { recursive: true, force: true });
  }
  const outDir = fs.mkdtempSync(path.join(dist, 'build-'));
  const { manifest, files } = stage(outDir);
  const zip = path.join(dist, 'tab-haven-' + manifest.version + '.zip');
  fs.rmSync(zip, { force: true });
  execFileSync('zip', ['-q', zip, ...files], { cwd: outDir });
  fs.rmSync(outDir, { recursive: true, force: true });
  // Sideloading users can confirm their download.
  const sha = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  fs.writeFileSync(zip + '.sha256', sha + '  ' + path.basename(zip) + '\n');
  return zip;
}

module.exports = { stage, build, verify };
if (require.main === module) console.log(build());
