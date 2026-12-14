// =====================================================================
//  db.js — Verilerin telefonda saklandığı yer (IndexedDB)
//  Veriler hiçbir sunucuya gitmez; sadece bu cihazda, bu uygulamada durur.
// =====================================================================
'use strict';

const DB_NAME = 'cuzdan';
const DB_VERSION = 3; // 2: 'persons' (kişiler), 3: 'photos' (fiş fotoğrafları)
const STORES = ['transactions', 'categories', 'payments', 'persons', 'photos', 'meta'];
let _db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

// Tek bir işlem (transaction) içinde store üzerinde iş yapar.
function _run(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = _db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const DB = {
  all: (store) => _run(store, 'readonly', s => s.getAll()),
  get: (store, id) => _run(store, 'readonly', s => s.get(id)),
  keys: (store) => _run(store, 'readonly', s => s.getAllKeys()),
  put: (store, obj) => _run(store, 'readwrite', s => { s.put(obj); }),
  del: (store, id) => _run(store, 'readwrite', s => { s.delete(id); }),
  putMany: (store, list) => _run(store, 'readwrite', s => { list.forEach(o => s.put(o)); }),
  // Store'u tamamen boşaltıp verilen listeyi yazar (yedekten geri yüklemede kullanılır)
  replaceAll: (store, list) => _run(store, 'readwrite', s => { s.clear(); list.forEach(o => s.put(o)); }),
};
