// Groups tracks into artists and albums, and searches them. No DOM, no network.
const PLAIN = { ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', ı: 'i' };
export const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/[øæœłđðþßı]/g, (c) => PLAIN[c]);
const sortKey = (s) => fold(s).replace(/^the /, '').replace(/^[^\p{L}\p{N}]+/u, '');
const letter = (k) => (/^[a-z]/.test(k) ? k[0].toUpperCase() : '#');

export function buildLibrary(tracks) {
  const artists = new Map(), albums = new Map();
  for (const t of tracks) {
    const who = t.top.toLowerCase();
    let a = artists.get(who);
    if (!a) { const key = sortKey(t.top); artists.set(who, a = { id: who, dir: t.adir.split('/')[0], name: t.top, key, letter: letter(key), albums: [], f: fold(t.top) }); }
    let al = albums.get(t.adir);
    if (!al) { al = { id: t.adir, title: t.album || 'Other songs', artist: a.name, a, tracks: [] }; al.f = fold(al.title); al.hay = `${al.f} ${a.f}`; albums.set(t.adir, al); a.albums.push(al); }
    al.tracks.push(t); t.al = al;
    t.f = fold(t.title); t.hay = `${t.f} ${fold(t.artist)} ${al.hay}`;
  }
  const c = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const list = [...artists.values()].sort((x, y) => c.compare(x.key, y.key));
  for (const a of list) a.albums.sort((x, y) => c.compare(x.title, y.title));
  return { tracks, artists: list, albums: list.flatMap((a) => a.albums) };
}

// Every word must appear somewhere; names that start with what was typed come first.
export function find(lib, text) {
  const q = fold(text).trim(), words = q.split(/\s+/);
  if (!q) return null;
  const pick = (list) => {
    const out = [[], [], []];
    for (const x of list) {
      const hay = x.hay ?? x.f; if (!words.every((w) => hay.includes(w))) continue;
      const i = x.f.indexOf(q); out[i === 0 || (i > 0 && x.f[i - 1] === ' ') ? 0 : i > 0 ? 1 : 2].push(x);
    }
    return out.flat();
  };
  return { artists: pick(lib.artists), albums: pick(lib.albums), tracks: pick(lib.tracks) };
}
// Every song by title, ignoring "The" and punctuation at the front.
export function byTitle(tracks) {
  return tracks.map((t) => { const k = sortKey(t.title); return { t, k, L: letter(k) }; }).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
}
export function mixed(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
