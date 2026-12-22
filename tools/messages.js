'use strict';

// Writes _locales/en/messages.json from the manifest strings and menu titles. Translators copy it.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { console, URL };
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ['shared.js', 'core.js', 'insights.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx);

const messages = {
  extName: { message: 'Tab Haven' },
  extDescription: { message: 'Search, group, sleep, archive and dedupe hundreds of tabs.' }
};
for (const item of ctx.TH.menuItems()) messages[ctx.TH.menuMessage(item.id)] = { message: item.title };
fs.writeFileSync(path.join(ROOT, '_locales', 'en', 'messages.json'), JSON.stringify(messages, null, 2) + '\n');
