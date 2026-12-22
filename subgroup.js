'use strict';

// Asks for a subgroup's name, for the tabs given in ?tabs=1,2.
(() => {
  const tabIds = (new URLSearchParams(location.search).get('tabs') || '').split(',').map(Number).filter(Boolean);
  document.getElementById('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await chrome.runtime.sendMessage({ type: 'newSubgroup', tabIds, name: e.target.elements.name.value });
    if (r.error) document.getElementById('status').textContent = r.error;
    else window.close();
  });
})();
