// Songs kept on this device, so they play without a connection. Holds the list of songs asked for,
// fetches the ones not here yet, and hands the player a local address for each. Never logs a name.
import { log } from './log.js';
import { NetworkError } from './auth.js';
import { ApiError, readSong } from './dropbox.js';
import { load, put, keys, drop } from './store.js';
import { coverKey } from './art.js';

const WANT = 'vinyl.keep';
// The player needs to be told what a saved file is; Dropbox labels everything as plain data.
const TYPE = { mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff' };

export class Saved {
  constructor(art) {
    this.art = art; this.have = new Set(); this.covers = new Set(); this.urls = new Map(); this.by = new Map(); this.going = new Set();
    this.wait = 0; this.full = false; this.plain = false; this.onChange = null; this.onTrouble = null;
    try { this.want = new Set(JSON.parse(localStorage.getItem(WANT)) || []); } catch { this.want = new Set(); }
    addEventListener('online', () => { this.wait = 0; this.pump(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.pump(); });
  }
  async open() { for (const k of await keys('saved')) if (k.startsWith('cover ')) this.covers.add(k.slice(6)); else this.have.add(k); this.onChange?.(); }
  setTracks(tracks) { this.by = new Map(tracks.map((t) => [t.id, t])); this.pump(); }

  has(id) { return this.have.has(id); }
  // Of these songs: how many were asked for, and how many are here.
  count(tracks) { let want = 0, have = 0; for (const t of tracks) { if (this.want.has(t.id)) want++; if (this.have.has(t.id)) have++; } return { want, have }; }
  // Every song asked for that is still in the music, in the music's own order.
  tracks() { return [...this.by.values()].filter((t) => this.want.has(t.id)); }
  get bytes() { let n = 0; for (const id of this.have) n += this.by.get(id)?.size ?? 0; return n; }
  get left() { let n = 0; for (const id of this.want) if (!this.have.has(id) && this.by.has(id)) n++; return n; }

  add(tracks) { for (const t of tracks) if (!t.protected) this.want.add(t.id); this.full = false; this.#note(); this.pump(); }
  async remove(tracks) {
    for (const t of tracks) { this.want.delete(t.id); this.forget(t.id); if (this.have.delete(t.id)) await drop('saved', t.id); }
    this.#note();
  }
  #note() { try { localStorage.setItem(WANT, JSON.stringify([...this.want])); } catch { /* storage blocked */ } this.onChange?.(); }

  // A local address for a saved song, or null if the copy has gone.
  async url(id) {
    if (this.urls.has(id)) return this.urls.get(id);
    const r = this.have.has(id) && await load('saved', id);
    const blob = r && (r.blob ?? (r.bytes && new Blob([r.bytes], { type: r.type })));
    if (!blob) { if (this.have.delete(id)) { log('a saved song was no longer on this device'); this.onChange?.(); this.pump(); } return null; }
    const u = URL.createObjectURL(blob); this.urls.set(id, u); return u;
  }
  forget(id) { const u = this.urls.get(id); if (u) { URL.revokeObjectURL(u); this.urls.delete(id); } }
  // The cover saved with a song, for when there is no connection.
  cover(key) { return this.covers.has(key) ? load('saved', `cover ${key}`) : Promise.resolve(null); }

  // Two at a time, in the order they were asked for.
  pump() {
    if (this.full || Date.now() < this.wait) return;
    for (const id of this.want) {
      if (this.going.size >= 2) return;
      const t = this.by.get(id); if (t && !this.have.has(id) && !this.going.has(id)) this.#fetch(t);
    }
  }
  async #fetch(t) {
    this.going.add(t.id);
    try {
      const raw = await readSong(t.id); if (raw.size !== t.size) throw new NetworkError('cut short');
      if (!this.want.has(t.id)) return; // taken off the list meanwhile
      const type = TYPE[t.ext] || 'audio/mpeg', blob = new Blob([raw], { type });
      // Some browsers, or their private windows, refuse to store a file as it is. The same song is then stored as plain bytes.
      try { if (this.plain) throw new Error('plain'); await put('saved', t.id, { blob }); } catch (e) {
        if (e?.name === 'QuotaExceededError') throw e;
        if (!this.plain) { this.plain = true; log(`saving songs as plain bytes (${e?.name})`); }
        await put('saved', t.id, { bytes: await blob.arrayBuffer(), type });
      }
      this.have.add(t.id); log(`saved a song (${t.ext}, ${Math.round(t.size / 1e5) / 10} MB)`);
      const key = coverKey(t);
      if (!this.covers.has(key)) { const a = await this.art.get(t); if (a?.url && a.kind !== 'made' && a.kind !== 'saved') { await put('saved', `cover ${key}`, a.url); this.covers.add(key); } }
    } catch (e) {
      if (e?.name === 'QuotaExceededError') { this.full = true; log('saving stopped: no room'); this.onTrouble?.('This device has no room for more saved music. Remove some saved music, or free some space.'); }
      else if (e instanceof ApiError) { this.want.delete(t.id); log('a song to save could not be opened'); }
      else { this.wait = Date.now() + 20e3; setTimeout(() => this.pump(), 20500); log(`saving paused (${e instanceof NetworkError ? 'connection' : e?.name})`); }
    } finally { this.going.delete(t.id); this.#note(); this.pump(); }
  }
  // After signing out: the store itself is emptied elsewhere.
  clear() { for (const id of [...this.urls.keys()]) this.forget(id); this.want.clear(); this.have.clear(); this.covers.clear(); localStorage.removeItem(WANT); }
}
