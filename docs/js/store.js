// Keeps the music list and covers on this device, so the app opens straight to them.
let db = null;
const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function open() {
  db ??= new Promise((ok, no) => {
    const r = indexedDB.open('vinyl', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('list'); r.result.createObjectStore('covers'); };
    r.onsuccess = () => { r.result.onclose = () => { db = null; }; ok(r.result); };
    r.onerror = () => { db = null; no(r.error); };
  });
  return db;
}
// Everything here can be fetched again, so a storage failure only costs time.
export async function load(kind, key) { try { return await ask((await open()).transaction(kind).objectStore(kind).get(key)); } catch { return undefined; } }
export async function save(kind, key, value) { try { await ask((await open()).transaction(kind, 'readwrite').objectStore(kind).put(value, key)); return true; } catch { return false; } }
export async function wipe() { try { const d = await open(); for (const k of ['list', 'covers']) await ask(d.transaction(k, 'readwrite').objectStore(k).clear()); } catch { /* nothing kept */ } }
