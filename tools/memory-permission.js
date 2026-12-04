'use strict';

// Chrome does not allow "debugger" in optional_permissions, so opting in means
// editing the manifest. Editing in place keeps the extension ID and saved settings.
const fs = require('fs');
const path = require('path');

function setDebugger(manifest, on) {
  const rest = manifest.permissions.filter((p) => p !== 'debugger');
  return { ...manifest, permissions: on ? rest.concat('debugger') : rest };
}

function main(argv) {
  const mode = argv[0];
  const file = argv[1] || path.join(__dirname, '..', 'manifest.json');
  if (!['on', 'off', 'status'].includes(mode)) {
    console.error('usage: node tools/memory-permission.js on|off|status [manifest.json]');
    process.exit(2);
  }
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (mode === 'status') {
    console.log(manifest.permissions.includes('debugger') ? 'on' : 'off');
    return;
  }
  fs.writeFileSync(file, JSON.stringify(setDebugger(manifest, mode === 'on'), null, 2) + '\n');
  console.log('debugger permission ' + mode + '. Reload the extension in chrome://extensions.');
}

module.exports = { setDebugger };
if (require.main === module) main(process.argv.slice(2));
