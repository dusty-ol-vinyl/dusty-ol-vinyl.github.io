// Favorites and playlists. They live only on this device, so every change is saved at once and failures are shown.
import { log } from './log.js';
import { keptLists, keepList, dropList } from './store.js';
import { Matcher } from './match.js';

const FAV = 'favorites', CHANGED = 'vinyl.lists.changed', COPIED = 'vinyl.lists.copied';
const slim = (s) => ({ ...(s.id && { id: s.id }), path: s.path, artist: s.artist, album: s.album, title: s.title });
const entry = (t) => ({ ...slim(t), t });
const read = (k) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } };
const mark = (k) => { try { localStorage.setItem(k, Date.now()); } catch { /* storage blocked */ } };

export class Lists {
  constructor() { this.favorites = { id: FAV, name: 'Favorites', made: 0, songs: [] }; this.all = []; this.liked = new Set(); this.ready = false; this.find = null; this.onChange = null; this.onTrouble = null; }

  async open() {
    try {
      for (const p of await keptLists()) if (p.id === FAV) this.favorites = p; else this.all.push(p);
      this.ready = true; this.#sort(); log(`lists: ${this.all.length} playlists, ${this.favorites.songs.length} favorites`);
    } catch (e) { log(`lists could not be opened (${e.name})`); this.onTrouble?.('Your favorites and playlists could not be opened. They have not been changed. Close other copies of this app, then open it again.'); }
  }
  #sort() { const c = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); this.all.sort((a, b) => c.compare(a.name, b.name)); }
  get(id) { return id === FAV ? this.favorites : this.all.find((p) => p.id === id); }

  // Points every saved song at the file it stands for now. Nothing is dropped if a file is missing.
  resolve(tracks) {
    this.find = new Matcher(tracks); const lost = [];
    for (const p of [this.favorites, ...this.all]) for (const s of p.songs) { s.t = (s.id && this.find.id.get(s.id)) || null; if (!s.t) lost.push([p, s]); }
    this.#like();
    if (!lost.length || !tracks.length) return;
    setTimeout(() => { // slower, so only for those, and after the screen has been drawn
      const touched = new Set();
      for (const [p, s] of lost) { const t = this.find.find(s, Boolean(s.id)); if (t) { Object.assign(s, entry(t)); touched.add(p); } }
      for (const p of touched) this.#save(p, false);
      if (touched.size) { this.#like(); this.onChange?.(); }
    }, 400);
  }
  #like() { this.liked = new Set(this.favorites.songs.map((s) => s.t?.id).filter(Boolean)); }

  async #save(p, mine = true) {
    if (mine) { mark(CHANGED); this.#like(); this.onChange?.(); }
    try { await keepList({ id: p.id, name: p.name, made: p.made, songs: p.songs.map(slim) }); return true; } catch (e) { log(`list not saved (${e?.name})`); this.onTrouble?.('That change could not be saved on this device. It will be lost when the app closes.'); return false; }
  }
  #open() { if (!this.ready) this.onTrouble?.('Your playlists could not be opened, so nothing can be changed. Close the app and open it again.'); return this.ready; }

  // ---- changes ----
  toggle(t) { if (!this.#open()) return; const f = this.favorites, had = this.liked.has(t.id); f.songs = had ? f.songs.filter((s) => s.t?.id !== t.id) : [entry(t), ...f.songs]; this.#save(f); }
  free(name) { const used = new Set(this.all.map((p) => p.name.toLowerCase())); let n = name; for (let i = 2; used.has(n.toLowerCase()); i++) n = `${name} ${i}`; return n; }
  create(name, tracks = []) {
    if (!this.#open()) return null;
    const p = { id: crypto.randomUUID(), name: this.free(name), made: Date.now(), songs: tracks.map(entry) }; this.all.push(p); this.#sort(); this.#save(p); return p;
  }
  add(p, tracks) { if (!this.#open()) return 0; const have = new Set(p.songs.map((s) => s.t?.id)), more = tracks.filter((t) => !have.has(t.id)); if (more.length) { p.songs.push(...more.map(entry)); this.#save(p); } return more.length; }
  rename(p, name) { if (!this.#open()) return; p.name = name === p.name ? name : this.free(name); this.#sort(); this.#save(p); }
  drop(p, s) { if (!this.#open()) return; p.songs = p.songs.filter((x) => x !== s); this.#save(p); }
  order(p, songs) { if (!this.#open()) return; p.songs = songs; this.#save(p); }
  async remove(p) { if (!this.#open()) return; this.all = this.all.filter((x) => x !== p); mark(CHANGED); this.onChange?.(); try { await dropList(p.id); } catch { this.onTrouble?.('The playlist could not be deleted from this device.'); } }

  // ---- copies in and out ----
  match(songs) { const seen = new Set(), out = []; for (const s of songs) { const t = this.find?.find(s), k = t ? t.id : `${s.artist}\n${s.album}\n${s.title}`; if (!seen.has(k)) { seen.add(k); out.push(t ? entry(t) : { ...slim(s), t: null }); } } return out; }
  // Never replaces anything: favorites are combined, and a playlist whose name is taken gets a number.
  bring(name, matched) {
    if (!this.#open()) return null;
    if (name === null) { const f = this.favorites, have = new Set(f.songs.map((s) => s.t?.id ?? `${s.artist}\n${s.title}`)); f.songs.push(...matched.filter((s) => !have.has(s.t?.id ?? `${s.artist}\n${s.title}`))); this.#save(f); return f; }
    const same = this.all.find((p) => (p.name === name || p.name.startsWith(`${name} `)) && p.songs.length === matched.length && p.songs.every((s, i) => s.title === matched[i].title && s.artist === matched[i].artist)); if (same) return same;
    const p = this.create(name); p.songs = matched; this.#save(p); return p;
  }
  get empty() { return !this.all.length && !this.favorites.songs.length; }
  get uncopied() { return !this.empty && read(CHANGED) > read(COPIED); }
  copied() { mark(COPIED); this.onChange?.(); }
  text() { const list = (p) => p.songs.map(slim); return JSON.stringify({ app: 'music-player', version: 1, favorites: list(this.favorites), playlists: this.all.map((p) => ({ name: p.name, songs: list(p) })) }, null, 1); }
}
