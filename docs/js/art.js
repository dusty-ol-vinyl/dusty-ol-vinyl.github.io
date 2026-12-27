// Finds each track's cover: a picture in the album folder, then one inside the song file, then a made one.
// Reads only the few parts of a song that say where its picture is, and never logs a name.
import { log } from './log.js';
import { NetworkError } from './auth.js';
import { readRange, readWhole, thumbnail } from './dropbox.js';
import { standIn } from './standin.js';
import { load, save } from './store.js';

const WINDOW = 65536, MAX_PICTURE = 4e6, KEEP = 24;
const GLANCE = 16384, LOOKS = 3; // while browsing: smaller pieces, and at most this many songs of an album
const MIXED = /^(compilations|various artists|unknown artist)$/i;
// Songs of one album share a cover, except in folders that mix many albums.
export const coverKey = (t) => (!t.album || /^unknown album$/i.test(t.album) || MIXED.test(t.top) ? t.id : `album ${t.adir}`);

// ---- reading a remote file a piece at a time ----
export class Pieces {
  constructor(size, read, least = WINDOW) { this.size = size; this.read = read; this.least = least; this.at = 0; this.buf = new Uint8Array(0); }
  async bytes(at, len) {
    len = Math.min(len, this.size - at);
    if (at < 0 || len <= 0) return new Uint8Array(0);
    if (at < this.at || at + len > this.at + this.buf.length) {
      this.buf = await this.read(at, Math.min(Math.max(len, this.least), this.size - at)); this.at = at;
    }
    return this.buf.subarray(at - this.at, at - this.at + len);
  }
}
const inMemory = (all) => new Pieces(all.length, async (at, len) => all.subarray(at, at + len));

const text = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u24 = (b, at) => (b[at] << 16) | (b[at + 1] << 8) | b[at + 2];
const sync32 = (b, at) => ((b[at] & 127) << 21) | ((b[at + 1] & 127) << 14) | ((b[at + 2] & 127) << 7) | (b[at + 3] & 127);

function kindOf(b, at = 0) {
  if (b[at] === 0xff && b[at + 1] === 0xd8 && b[at + 2] === 0xff) return 'image/jpeg';
  if (u32(b, at) === 0x89504e47) return 'image/png';
  return null;
}
// Labels before the picture vary between programs, so look for the picture itself.
function pictureIn(b) {
  for (let i = 0; i < Math.min(b.length - 4, 1024); i++) { const type = kindOf(b, i); if (type) return { type, bytes: b.slice(i) }; }
  return null;
}
function resync(b) { // undoes ID3 "unsynchronisation": every FF 00 stands for FF
  const out = new Uint8Array(b.length); let n = 0;
  for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0) i++; }
  return out.subarray(0, n);
}

// ---- MP3 ----
async function id3(src) {
  const h = await src.bytes(0, 10), v = h[3], end = 10 + sync32(h, 6), whole = (h[5] & 0x80) !== 0;
  if (v < 2 || v > 4) return { end };
  let at = 10, stop = end;
  if (whole && v < 4) { if (end > MAX_PICTURE) return { end }; src = inMemory(resync(await src.bytes(10, end - 10))); at = 0; stop = src.size; }
  if (v > 2 && h[5] & 0x40) { const x = await src.bytes(at, 4); at += v === 4 ? sync32(x, 0) : 4 + u32(x, 0); }
  const head = v === 2 ? 6 : 10; let first = null;
  for (let n = 0; n < 500 && at + head < stop; n++) {
    const f = (await src.bytes(at, head)).slice(), id = text(f, 0, v === 2 ? 3 : 4);
    if (!/^[A-Z0-9 ]+$/.test(id)) break;
    let size = v === 2 ? u24(f, 3) : v === 3 ? u32(f, 4) : sync32(f, 4);
    if (v === 4 && u32(f, 4) !== size) { // some programs write plain sizes here by mistake
      const next = await src.bytes(at + head + size, 4);
      if (at + head + size < stop && next[0] !== 0 && !/^[A-Z0-9]{4}$/.test(text(next, 0, 4))) size = u32(f, 4);
    }
    if (size <= 0 || at + head + size > stop) break;
    if ((id === 'APIC' || id === 'PIC') && size <= MAX_PICTURE) {
      let b = await src.bytes(at + head, size);
      if (v === 4 && (whole || f[9] & 2)) b = resync(b);
      const pic = pictureIn(b);
      if (pic) {
        const skip = v === 4 && f[9] & 1 ? 5 : 1; let k = v === 2 ? 4 : skip; // the byte after the picture's format is its role; 3 is the front cover
        if (v > 2) { while (k < 64 && b[k]) k++; k++; }
        if (b[k] === 3) return { end, pic };
        first ||= pic;
      }
    }
    at += head + size;
  }
  return { end, pic: first };
}

// ---- M4A ----
async function atom(src, at, stop, name) {
  for (let n = 0; n < 500 && at + 8 <= stop; n++) {
    const h = (await src.bytes(at, 16)).slice(); if (h.length < 8) return null;
    let size = u32(h, 0), head = 8;
    if (size === 1) { size = u32(h, 8) * 2 ** 32 + u32(h, 12); head = 16; } else if (size === 0) size = stop - at;
    if (size < head) return null;
    if (text(h, 4, 4) === name) return [at + head, Math.min(at + size, stop)];
    at += size;
  }
  return null;
}
async function mp4(src) {
  let r = [0, src.size];
  for (const name of ['moov', 'udta', 'meta', 'ilst', 'covr', 'data']) {
    r = await atom(src, r[0], r[1], name); if (!r) return null;
    if (name === 'meta' && text(await src.bytes(r[0], 8), 4, 4) !== 'hdlr') r[0] += 4; // usually has a version number first
  }
  if (r[1] - r[0] > MAX_PICTURE) return null;
  return pictureIn(await src.bytes(r[0], r[1] - r[0]));
}

// ---- FLAC ----
async function flac(src, at) {
  let first = null; at += 4;
  for (let n = 0; n < 200; n++) {
    const h = (await src.bytes(at, 8)).slice(); if (h.length < 8) break;
    const size = u24(h, 1);
    if ((h[0] & 127) === 6 && size <= MAX_PICTURE) {
      const pic = pictureIn(await src.bytes(at + 4, size));
      if (pic && u32(h, 4) === 3) return pic;
      first ||= pic;
    }
    if (h[0] & 128) break;
    at += 4 + size;
  }
  return first;
}

// Goes by what the file is, not by its name.
export async function pictureInside(src) {
  let b = await src.bytes(0, 12), at = 0;
  if (text(b, 0, 3) === 'ID3') { const r = await id3(src); if (r.pic) return r.pic; at = r.end; b = await src.bytes(at, 12); }
  if (text(b, 0, 4) === 'fLaC') return flac(src, at);
  if (text(b, 4, 4) === 'ftyp') return mp4(src);
  return null;
}

// ---- turning bytes into something the lock screen accepts ----
const dataUrl = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
async function finish(raw, most = 640, plain = 4e5) {
  // Dropbox labels pictures as plain files, so the label is set from the picture itself.
  const type = kindOf(new Uint8Array(await raw.slice(0, 8).arrayBuffer())); if (!type) throw new TypeError('not a picture');
  const blob = new Blob([raw], { type });
  // Drawing may not work while the phone is locked, so then the picture is passed on as it is.
  if (document.hidden) return dataUrl(blob);
  const img = await createImageBitmap(blob); // also proves that it is a picture
  try {
    const k = most / Math.max(img.width, img.height);
    if (k >= 1 && blob.size < plain) return await dataUrl(blob);
    const c = document.createElement('canvas'), m = Math.min(k, 1);
    c.width = Math.max(1, Math.round(img.width * m)); c.height = Math.max(1, Math.round(img.height * m));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88);
  } finally { img.close(); }
}

export class Art {
  constructor() { this.folders = new Map(); this.done = new Map(); this.busy = new Map(); this.made = new Map(); this.small = new Map(); this.line = []; this.running = 0; this.onCover = null; this.kept = null; } // kept: finds the cover saved with a song
  setFolders(folders) { this.folders = folders; this.done.clear(); this.small.clear(); }

  #folder(t) {
    return this.folders.get(t.dir) ?? this.folders.get(t.adir) ?? null; // "Album/Disc 2" can use the album's picture
  }
  #key(t) { return coverKey(t); }

  // What is known right now, without waiting.
  ready(t) { return this.done.get(this.#key(t)) || this.done.get(t.id) || null; }

  get(t) {
    const now = this.ready(t); if (now) return Promise.resolve(now);
    if (!this.busy.has(t.id)) this.busy.set(t.id, this.#find(t).finally(() => this.busy.delete(t.id)));
    return this.busy.get(t.id);
  }

  async #find(t) {
    let lost = false;
    const saved = async () => { const url = await this.kept?.(this.#key(t)); return url ? this.#keep(this.#key(t), { kind: 'saved', url }) : null; };
    if (!navigator.onLine) { const a = await saved(); if (a) return a; }
    const attempt = async (kind, f) => {
      try { const blob = await f(); return blob && { kind, url: await finish(blob) }; } catch (e) {
        if (e instanceof NetworkError) lost = true;
        log(`cover: ${kind} failed (${e.name === 'Error' ? e.constructor.name : e.name})`); return null;
      }
    };
    const pic = this.#folder(t);
    const art = (pic && await attempt('folder', () => this.#copy(pic)))
      || await attempt('inside', async () => {
        const p = await pictureInside(new Pieces(t.size, (at, len) => readRange(t.id, at, len)));
        return p && new Blob([p.bytes], { type: p.type });
      });
    if (art) {
      if (art.kind === 'inside' && this.#key(t) !== t.id) this.#found(t.adir, '', art.url);
      return this.#keep(this.#key(t), art);
    }
    if (lost) { const a = await saved(); if (a) return a; }
    const made = { kind: 'made', url: this.stand(t) };
    // After a lost connection the real cover may still exist, so look again next time.
    return lost ? made : this.#keep(t.id, made);
  }
  // Dropbox's own 640-pixel copy: some folder pictures are several megabytes.
  async #copy(pic) {
    try { return await thumbnail(pic.id); } catch (e) { if (e instanceof NetworkError || pic.size > MAX_PICTURE) throw e; return readWhole(pic.id); }
  }
  #keep(key, art) {
    this.done.delete(key); this.done.set(key, art);
    if (this.done.size > KEEP) this.done.delete(this.done.keys().next().value);
    return art;
  }

  // ---- covers for browsing ----
  // A picture in the album folder, or else one inside its songs. Either is remembered on this device,
  // and so is "none", so each album is only looked at once.
  #found(id, pic, url) { this.#remember(id, url); save('covers', id, { pic, url }); this.onCover?.(id, url); }
  #remember(id, url) { this.small.delete(id); this.small.set(id, url); if (this.small.size > 240) this.small.delete(this.small.keys().next().value); }
  hasPicture(al) { return Boolean(this.small.get(al.id) || this.#folder(al.tracks[0])); }
  // Folders of loose songs have no cover of their own.
  #samples(al) {
    const t = al.tracks.filter((x) => !x.protected); if (!al.tracks[0].album || /^unknown album$/i.test(al.title)) return [];
    return [...new Set([t[0], t[t.length >> 1], t.at(-1)])].filter(Boolean).slice(0, LOOKS);
  }
  // A web address, null for "has none", or undefined for "could not tell this time".
  async browse(al, wanted) {
    if (this.small.has(al.id)) return this.small.get(al.id);
    const pic = this.#folder(al.tracks[0]), kept = await load('covers', al.id);
    if (kept && kept.pic === (pic?.id ?? '') && (kept.url || kept.n === al.tracks.length)) { this.#remember(al.id, kept.url); return kept.url; }
    if (!navigator.onLine) { const url = await this.kept?.(`album ${al.id}`); if (url) { this.#remember(al.id, url); return url; } }
    if (!pic && !this.#samples(al).length) { this.#remember(al.id, null); return null; }
    return new Promise((ok) => { this.line.push({ id: al.id, pic, n: al.tracks.length, px: 480, rest: () => this.#within(al), wanted, ok }); this.#next(); });
  }
  // An artist's picture: "artist.jpg" in the artist's folder, or else the cover of one of the albums.
  async artist(a, wanted) {
    const id = `/artist/${a.dir}`, pic = this.folders.get(id);
    let own = pic ? this.small.get(id) : null;
    if (own === undefined) {
      const kept = await load('covers', id);
      if (kept && kept.pic === pic.id) { own = kept.url; this.#remember(id, own); }
      else own = await new Promise((ok) => { this.line.push({ id, pic, n: 0, px: 320, rest: () => null, wanted, ok }); this.#next(); });
    }
    if (own !== null) return own;
    for (const al of a.albums.slice(0, 4)) { const url = await this.browse(al, wanted); if (url !== null) return url; }
    return null;
  }
  // Newest request first, and none for covers that have already scrolled away.
  async #next() {
    if (this.running >= 5 || !this.line.length) return;
    const { id, pic, n, px, rest, wanted, ok } = this.line.pop();
    if (this.small.has(id)) ok(this.small.get(id)); else if (document.hidden || !wanted()) ok(undefined);
    else {
      this.running++;
      try {
        const url = (pic && await this.#shown(() => thumbnail(pic.id, 'w640h480'), px)) || await rest();
        // Nothing is noted if the app was put away meanwhile: pictures can't be shrunk then.
        if (document.hidden) ok(undefined); else { this.#remember(id, url); save('covers', id, { pic: pic?.id ?? '', url, n }); ok(url); }
      } catch { ok(undefined); } // the connection: asked again next time it is on screen
      this.running--;
    }
    this.#next();
  }

  async #shown(f, px = 480) { try { return await finish(await f(), px, 1.5e5); } catch (e) { if (e instanceof NetworkError) throw e; return null; } }
  async #within(al) {
    for (const t of this.#samples(al)) {
      const url = await this.#shown(async () => {
        const p = await pictureInside(new Pieces(t.size, (at, len) => readRange(t.id, at, len), GLANCE)); if (!p) throw new TypeError('none');
        return new Blob([p.bytes], { type: p.type });
      });
      if (url) return url;
    }
    return null;
  }

  // Made covers are drawn ahead, while the screen is on, for the albums coming up.
  stand(t) {
    const key = `${t.artist}\n${t.album || t.title}`;
    if (!this.made.has(key)) {
      try { this.made.set(key, standIn(t.album || t.title, t.artist)); } catch (e) { log(`cover: drawing failed (${e.name})`); return null; }
      if (this.made.size > KEEP) this.made.delete(this.made.keys().next().value);
    }
    return this.made.get(key);
  }
  prepare(tracks) {
    const list = tracks.filter((t) => !this.#folder(t)).slice(0, 60);
    const step = () => { const t = list.shift(); if (!t || document.hidden) return; this.stand(t); setTimeout(step, 30); };
    setTimeout(step, 300);
  }
}
