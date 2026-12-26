// Makes playlists from the library. Genres come from an optional file (Playlists/genres.json in Dropbox). No DOM, no network.
import { mixed } from './library.js';
import { key } from './match.js';

export class Mixes {
  constructor() { this.genres = new Map(); this.lib = { tracks: [], artists: [], albums: [] }; }
  setGenres(j) { this.genres = new Map(Object.entries(j?.genres ?? {}).filter(([, v]) => Array.isArray(v)).map(([a, v]) => [a, v.filter((x) => typeof x === 'string').slice(0, 5)])); }
  of(t) { return this.genres.get(key(t.top)) ?? []; }
  // Genres with enough songs to choose from, biggest first.
  known() {
    const n = new Map(); for (const a of this.lib.artists) for (const g of this.genres.get(key(a.name)) ?? []) n.set(g, (n.get(g) ?? 0) + a.albums.reduce((s, al) => s + al.tracks.length, 0));
    return [...n].filter(([, c]) => c >= 20).sort((a, b) => b[1] - a[1]);
  }
  // Random, but no artist takes over unless there is nothing else.
  #spread(list, n, per = 3) {
    const out = [], rest = [], used = new Map();
    for (const t of mixed(list.filter((x) => !x.protected))) { const c = used.get(t.top) ?? 0; if (c < per && out.length < n) { used.set(t.top, c + 1); out.push(t); } else rest.push(t); }
    return out.concat(rest.slice(0, n - out.length));
  }
  anything(n = 50) { return this.#spread(this.lib.tracks, n, 2); }
  genre(g, n = 50) { return this.#spread(this.lib.tracks.filter((t) => this.of(t).includes(g)), n); }
  // The song first, then some by the same artist among others of the same kind.
  like(t, n = 50) {
    const own = this.lib.tracks.filter((x) => x.top === t.top && x.id !== t.id && x.f !== t.f), main = this.of(t)[0];
    const near = main ? this.lib.tracks.filter((x) => x.top !== t.top && this.of(x)[0] === main) : [];
    const mine = this.#spread(own, near.length ? 8 : n - 1, n);
    return [t, ...mixed([...mine, ...this.#spread(near, n - 1 - mine.length)])];
  }
  // Half favorites, half other songs by the same artists.
  favorites(list, n = 50) {
    const have = new Set(list.map((t) => t.id)), who = new Set(list.map((t) => t.top)), a = this.#spread(list, n >> 1);
    return mixed([...a, ...this.#spread(this.lib.tracks.filter((t) => who.has(t.top) && !have.has(t.id)), n - a.length)]);
  }
}
