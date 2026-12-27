// What is kept on this device: things that can be fetched again (the music list, covers, the queue, saved songs),
// and, separately, the listener's own favorites and playlists, which cannot.
let db = null;
const STORES = ['list', 'covers', 'lists', 'saved'];
const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function open() {
  db ??= new Promise((ok, no) => {
    const r = indexedDB.open('vinyl', 3);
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
// Saved songs: a failure here is passed on, because running out of room has to be shown.
export async function put(kind, key, value) { await ask((await open()).transaction(kind, 'readwrite').objectStore(kind).put(value, key)); }
export async function keys(kind) { try { return await ask((await open()).transaction(kind).objectStore(kind).getAllKeys()); } catch { return []; } }
export async function drop(kind, key) { try { await ask((await open()).transaction(kind, 'readwrite').objectStore(kind).delete(key)); } catch { /* already gone */ } }
// Favorites and playlists are never cleared here.
export async function wipe() { try { const d = await open(); for (const k of ['list', 'covers', 'saved']) await ask(d.transaction(k, 'readwrite').objectStore(k).clear()); } catch { /* nothing kept */ } }

// The listener's own lists: failures are passed on, so they can be shown.
async function change(f) {
  const t = (await open()).transaction('lists', 'readwrite'); f(t.objectStore('lists'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error); });
}
export const keptLists = async () => ask((await open()).transaction('lists').objectStore('lists').getAll());
export const keepList = (p) => change((s) => s.put(p, p.id));
export const dropList = (id) => change((s) => s.delete(id));
