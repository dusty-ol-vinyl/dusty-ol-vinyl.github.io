// Finds the listener's own copy of a song named in a playlist, and reads playlist files. No DOM, no network.
import { fold } from './library.js';
import { parseName } from './names.js';

// Programs write names differently, and file names can't hold some characters, so only letters and digits count.
export const key = (s) => fold(String(s ?? '')).replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^the /, '');
const EXTRA = /\s*[([][^)\]]*\b(feat|ft|featuring|with|remaster(ed)?|explicit|album version|single version|bonus track|mono|stereo)\b[^)\]]*[)\]]|\s+-\s+[^-]*\bremaster(ed)?\b.*$|\s+(feat|ft)\.\s.*$/gi;
const plain = (s) => key(String(s ?? '').replace(EXTRA, ''));
const lead = (s) => key(String(s ?? '').split(/\s*(?:,|;|\/|&|\bfeat\.|\bft\.|\bfeaturing\b|\bwith\b)\s*/i)[0]);
const tail = (path, n) => { const p = String(path).normalize('NFC').toLowerCase().replace(/\.[^./]+$/, '').split(/[/\\]/).filter(Boolean); return p.length >= n ? p.slice(-n).join('/') : null; };

export class Matcher {
  constructor(tracks) {
    this.id = new Map(tracks.map((t) => [t.id, t])); this.tracks = tracks; this.deep = null;
  }
  #build() {
    const d = this.deep = { path: new Map(), three: new Map(), full: new Map(), two: new Map(), plain: new Map(), by: new Map(), title: new Map() };
    const put = (m, k, t) => { const old = m.get(k); if (!old || (old.protected && !t.protected)) m.set(k, t); };
    for (const t of this.tracks) {
      const ti = key(t.title), al = key(t.album), pl = plain(t.title); d.path.set(t.path, t); put(d.three, tail(t.path, 3), t);
      d.title.set(ti, d.title.has(ti) ? null : t); // only a title that appears once can stand alone
      for (const a of new Set([key(t.artist), key(t.top)])) {
        put(d.full, `${a}|${al}|${ti}`, t); put(d.two, `${a}|${ti}`, t); put(d.plain, `${a}|${pl}`, t);
        if (!d.by.has(a)) d.by.set(a, []); d.by.get(a).push([ti, t]);
      }
    }
  }
  // strict: only the same song on the same album. Otherwise another copy of the song will do.
  find(s, strict = false) {
    const known = s.id && this.id.get(s.id); if (known) return known;
    if (!this.deep) this.#build();
    const d = this.deep, a = key(s.artist), ti = key(s.title), exact = (s.path && (d.path.get(s.path) || d.three.get(tail(s.path, 3)))) || (ti && d.full.get(`${a}|${key(s.album)}|${ti}`));
    if (exact || strict) return exact || null;
    if (!ti) return null; if (!a) return d.title.get(ti) || null;
    const who = [...new Set([a, lead(s.artist)])].filter(Boolean), bare = plain(s.title);
    for (const w of who) { const t = d.two.get(`${w}|${ti}`) || (bare && d.plain.get(`${w}|${bare}`)); if (t) return t; }
    // Older programs cut long file names short.
    for (const w of who) { const cut = d.by.get(w)?.find(([k]) => k.length >= 20 && ti.startsWith(k)); if (cut) return cut[1]; }
    return null;
  }
}

// ---- reading playlist files ----
const MOST = 20000, str = (v) => (typeof v === 'string' ? v.slice(0, 500) : '');
const song = (s) => { const o = { path: str(s?.path).toLowerCase(), artist: str(s?.artist), album: str(s?.album), title: str(s?.title) }; if (s?.id) o.id = str(s.id); return o.title ? o : null; };
const songs = (list) => (Array.isArray(list) ? list.slice(0, MOST).map(song).filter(Boolean) : []);

export function decode(bytes) {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
function cells(text, by) { // comma- or tab-separated, with quotes
  const rows = [[]]; let c = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const x = text[i];
    if (q) { if (x !== '"') c += x; else if (text[i + 1] === '"') { c += '"'; i++; } else q = false; } else if (x === '"' && !c) q = true;
    else if (x === by) { rows.at(-1).push(c); c = ''; } else if (x === '\n' || x === '\r') { rows.at(-1).push(c); c = ''; if (x === '\r' && text[i + 1] === '\n') i++; rows.push([]); } else c += x;
  }
  rows.at(-1).push(c); return rows.filter((r) => r.some((v) => v.trim()));
}
function m3u(text) {
  const out = []; let name = '', info = null;
  for (const raw of text.split(/\r\n?|\n/)) {
    const l = raw.trim(); if (!l) continue;
    if (/^#PLAYLIST:/i.test(l)) name = l.slice(10).trim();
    else if (/^#EXTINF:/i.test(l)) { const m = l.slice(l.indexOf(',') + 1), cut = m.indexOf(' - '); info = cut > 0 ? { artist: m.slice(0, cut).trim(), title: m.slice(cut + 3).trim() } : { title: m.trim() }; } else if (l[0] !== '#') {
      let p = l; try { p = decodeURIComponent(l.replace(/^file:\/\/(localhost)?/i, '')); } catch { /* a plain % in a name */ }
      const d = p.split(/[/\\]/).filter(Boolean), f = parseName(d.at(-1) || '');
      out.push({ path: p, artist: info?.artist || f.artist || d.at(-3) || '', album: d.at(-2) || '', title: info?.title || f.title }); info = null;
    }
  }
  return { name, songs: out };
}
function table(text) {
  const by = text.slice(0, text.search(/[\r\n]|$/)).includes('\t') ? '\t' : ',', rows = cells(text, by), head = (rows[0] || []).map((h) => key(h));
  const at = (...n) => head.findIndex((h) => n.includes(h)), ti = at('title', 'track name', 'name', 'song', 'track'), ar = at('artist', 'artist name', 'artist name s', 'artists'), al = at('album', 'album name', 'album title'), pa = at('location', 'path', 'file');
  if (ti < 0 || ar < 0) return null;
  return rows.slice(1).map((r) => ({ title: r[ti]?.trim(), artist: r[ar]?.trim(), album: r[al]?.trim(), path: r[pa]?.replaceAll(':', '/') }));
}
const lines = (text) => text.split(/\r\n?|\n/).map((l) => l.trim().replace(/^\d+[.)]\s+/, '')).filter(Boolean).map((l) => { const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(l); return m ? { artist: m[1], title: m[2] } : { title: l }; });

// Returns { favorites, playlists: [{ name, songs }] }, or throws with words for the listener.
export function readFile(text, file) {
  const name = file.replace(/\.[^.]+$/, '').trim() || 'Imported', t = text.replace(/^\ufeff/, ''), one = (n, list) => ({ favorites: [], playlists: [{ name: n || name, songs: songs(list) }] });
  let r;
  if (/^\s*[{[]/.test(t)) {
    let j; try { j = JSON.parse(t); } catch { throw new Error('That file is damaged or is not a playlist.'); }
    r = { favorites: songs(j.favorites), playlists: (Array.isArray(j.playlists) ? j.playlists : []).slice(0, 2000).map((p) => ({ name: str(p?.name).trim() || name, songs: songs(p?.songs) })) };
  } else if (/^\s*#EXT/i.test(t) || /\.m3u8?$/i.test(file)) { const m = m3u(t); r = one(m.name, m.songs); } else if (/^\s*</.test(t)) throw new Error('That kind of file can’t be read. In Music on a Mac, export the playlist as M3U or plain text.');
  else r = one('', table(t) || lines(t));
  r.playlists = r.playlists.filter((p) => p.songs.length);
  if (!r.playlists.length && !r.favorites.length) throw new Error('No songs were found in that file.');
  return r;
}
