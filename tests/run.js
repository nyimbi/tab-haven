'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const files = ['suite.js', 'core.js', 'publish.js', 'agent.js'];
let failed = 0;

for (const file of files) {
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], {
    encoding: 'utf8'
  });
  process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) failed++;
}

if (failed > 0) {
  console.error(failed + ' suite(s) failed');
  process.exit(1);
}
