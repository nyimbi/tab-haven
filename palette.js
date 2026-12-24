'use strict';

// Command palette: a filterable list of commands and open tabs.
(function () {
  const $ = (id) => document.getElementById(id);
  let source = () => [];
  let all = [];
  let shown = [];
  let at = 0;

  // Recently run commands float to the top, per page, so ⌘K + Enter becomes muscle memory.
  const RECENT_KEY = 'thPaletteRecent';
  const recents = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { return []; } };
  const remember = (command) => {
    if (command.tab) return;
    localStorage.setItem(RECENT_KEY, JSON.stringify([command.name].concat(recents().filter((n) => n !== command.name)).slice(0, 5)));
  };

  function filter() {
    const words = $('palette-input').value.toLowerCase().split(/\s+/).filter(Boolean);
    // Tabs only join in once something has been typed, so the commands are not drowned.
    const rank = new Map(recents().map((name, i) => [name, i]));
    shown = all
      .filter((c) => (words.length || !c.tab) && words.every((w) => (c.name + ' ' + (c.hint || '')).toLowerCase().includes(w)))
      .sort((a, b) => ((a.tab ? 99 : rank.has(a.name) ? rank.get(a.name) : 99)) - ((b.tab ? 99 : rank.has(b.name) ? rank.get(b.name) : 99)))
      .slice(0, 60);
    at = 0;
    const items = shown.map((c, i) => {
      const li = document.createElement('li');
      li.id = 'palette-' + i;
      li.setAttribute('role', 'option');
      li.append(Object.assign(document.createElement('span'), { textContent: c.name }), Object.assign(document.createElement('small'), { textContent: c.hint || '' }));
      return li;
    });
    $('palette-list').replaceChildren(...items);
    mark();
  }

  function mark() {
    Array.from($('palette-list').children).forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    const current = $('palette-list').children[at];
    $('palette-input').setAttribute('aria-activedescendant', current ? current.id : '');
    if (current) current.scrollIntoView({ block: 'nearest' });
  }

  function run(i) {
    const command = shown[i];
    if (!command) return;
    $('palette').close();
    remember(command);
    command.run();
  }

  window.Palette = {
    init(getCommands) {
      source = getCommands;
      $('palette-input').addEventListener('input', filter);
      $('palette-input').addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          at = shown.length ? (at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length : 0;
          mark();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          run(at);
        }
      });
      $('palette-list').addEventListener('click', (e) => {
        const li = e.target.closest('li');
        if (li) run(Array.from($('palette-list').children).indexOf(li));
      });
      $('palette').addEventListener('click', (e) => { if (e.target === $('palette')) $('palette').close(); });
    },
    open(text) {
      if ($('palette').open) return;
      all = source();
      $('palette-input').value = text || '';
      $('palette').showModal();
      $('palette-input').focus();
      filter();
    }
  };
})();
