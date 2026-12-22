'use strict';

// The custom color picker (opened with ?tabs=1,2) and the rules that color tabs by address.
(async () => {
  const TH = window.TH;
  const $ = (id) => document.getElementById(id);
  const send = (message) => chrome.runtime.sendMessage(message);
  const say = (text) => { $('status').textContent = text; };
  // Marking a site's icon, and keeping it marked, needs access to the site. Must be asked first in a click.
  const access = () => chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] }).catch(() => false);
  const tabIds = (new URLSearchParams(location.search).get('tabs') || '').split(',').map(Number).filter(Boolean);

  async function apply(color) {
    if (color !== 'none') await access();
    const r = await send({ type: 'setTabColor', tabIds, color });
    say(r.error || (r.failed ? 'Some tabs cannot be colored: Chrome’s own pages, sleeping tabs, or sites without access.' : 'Done.'));
  }

  $('pick').hidden = !tabIds.length;
  if (tabIds.length > 1) $('pick-title').textContent = 'Color ' + tabIds.length + ' tabs';
  for (const [name, hex] of Object.entries(TH.TAB_COLORS)) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.style.background = hex;
    chip.title = name;
    chip.setAttribute('aria-label', name);
    chip.dataset.color = hex;
    $('swatches').append(chip);
  }
  $('pick').addEventListener('click', (e) => { if (e.target.dataset.color) apply(e.target.dataset.color); });
  $('custom').addEventListener('submit', (e) => { e.preventDefault(); apply($('custom-color').value); });

  function addRule(rule) {
    const row = $('rule').content.firstElementChild.cloneNode(true);
    if (rule) for (const name of ['match', 'pattern', 'color']) row.querySelector('[name=' + name + ']').value = rule[name];
    row.querySelector('[data-remove]').addEventListener('click', () => row.remove());
    $('rules').append(row);
  }

  const { config } = await send({ type: 'getState' });
  config.colorRules.forEach(addRule);
  $('wash').checked = config.colorWash;
  $('add-rule').addEventListener('click', () => addRule());
  $('rules-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rules = Array.from($('rules').children, (row) => Object.fromEntries(Array.from(row.querySelectorAll('[name]'), (f) => [f.name, f.value])));
    const bad = rules.find((r) => r.match === 'regex' && TH.ruleError({ match: 'url_regex', pattern: r.pattern }));
    if (bad) return say('Not a valid pattern: ' + bad.pattern);
    await access();
    await send({ type: 'setConfig', patch: { colorRules: rules, colorWash: $('wash').checked } });
    say('Saved.');
  });
})();
