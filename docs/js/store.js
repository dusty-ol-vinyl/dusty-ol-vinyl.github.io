// What is kept on this device: things that can be fetched again (the music list, covers, the queue),
// and, separately, the listener's own favorites and playlists, which cannot.
let db = null;
const STORES = ['list', 'covers', 'lists'];
const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function open() {
  db ??= new Promise((ok, no) => {
    const r = indexedDB.open('vinyl', 2);
    r.onupgradeneeded = () => { for (const k of STORES) if (!r.result.objectStoreNames.contains(k)) r.result.createObjectStore(k); };
    r.onsuccess = () => { const d = r.result; d.onclose = () => { db = null; }; d.onversionchange = () => { d.close(); db = null; }; ok(d); };
    r.onerror = () => { db = null; no(r.error); };
    r.onblocked = () => { db = null; no(new Error('open in another tab')); };
  });
  return db;
}
// A failure here only costs time.
export async function load(kind, key) { try { return await ask((await open()).transaction(kind).objectStore(kind).get(key)); } catch { return undefined; } }
export async function save(kind, key, value) { try { await ask((await open()).transaction(kind, 'readwrite').objectStore(kind).put(value, key)); return true; } catch { return false; } }
// Favorites and playlists are never cleared here.
export async function wipe() { try { const d = await open(); for (const k of ['list', 'covers']) await ask(d.transaction(k, 'readwrite').objectStore(k).clear()); } catch { /* nothing kept */ } }

// The listener's own lists: failures are passed on, so they can be shown.
async function change(f) {
  const t = (await open()).transaction('lists', 'readwrite'); f(t.objectStore('lists'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error); });
}
export const keptLists = async () => ask((await open()).transaction('lists').objectStore('lists').getAll());
export const keepList = (p) => change((s) => s.put(p, p.id));
export const dropList = (id) => change((s) => s.delete(id));
