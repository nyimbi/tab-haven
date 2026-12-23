'use strict';

// Small IndexedDB wrapper shared by the service worker and extension pages.
(function (root) {
  const STORES = { archive: 'id', notes: 'key', pages: 'key', ages: 'key', snapshots: 'id', snoozed: 'id', projects: 'id', highlights: 'id', videos: 'key' };
  let opening = null;

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const req = indexedDB.open('tab-haven', 3);
        let gone = false;
        req.onupgradeneeded = () => {
          for (const [name, keyPath] of Object.entries(STORES)) {
            if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath });
          }
        };
        // Another context holds an older version open. Without this the request waits forever.
        req.onblocked = () => {
          gone = true;
          opening = null;
          reject(new Error('The Tab Haven database is open in another tab. Reload that tab and try again.'));
        };
        req.onsuccess = () => {
          const db = req.result;
          if (gone) { db.close(); return; } // A late success after the refusal above.
          // A newer build wants to upgrade: let it, and reopen on the next call.
          db.onversionchange = () => { db.close(); opening = null; };
          resolve(db);
        };
        req.onerror = () => { opening = null; reject(req.error); };
      });
    }
    return opening;
  }

  async function run(store, mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      let req;
      try {
        req = work(tx.objectStore(store));
      } catch (e) {
        // A throw after some requests were queued would otherwise commit half the work.
        try { tx.abort(); } catch (_) { /* already done */ }
        reject(e);
        return;
      }
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  root.THDB = {
    get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
    all: (store) => run(store, 'readonly', (s) => s.getAll()),
    put: (store, value) => run(store, 'readwrite', (s) => { s.put(value); }),
    putMany: (store, values) => run(store, 'readwrite', (s) => { values.forEach((v) => s.put(v)); }),
    delMany: (store, keys) => run(store, 'readwrite', (s) => { keys.forEach((k) => s.delete(k)); }),
    // Removes and writes in one transaction, so nothing is lost if the worker stops.
    replace: (store, keys, values) => run(store, 'readwrite', (s) => { keys.forEach((k) => s.delete(k)); values.forEach((v) => s.put(v)); }),
    clear: (store) => run(store, 'readwrite', (s) => { s.clear(); })
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
