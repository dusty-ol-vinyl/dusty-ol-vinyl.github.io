// Every screen the listener normally sees. Names are always set as text, never as HTML.
import { find, mixed } from './library.js';
import { look, COLORS } from './standin.js';

const $ = (s, e = document) => e.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
const ICON = {
  play: 'M7 4.5v15l12.5-7.5z', pause: 'M6 4.5h4.4v15H6zM13.6 4.500H18v15h-4.400z', next: 'M5 5l9.500 7L5 19zM16 5h3v14h-3z', prev: 'M19 5l-9.500 7L19 19zM5 5h3v14H5z',
  back: 'M15.500 3.500L7 12l8.500 8.500 1.900-1.900L10.800 12l6.600-6.600z', down: 'M3.500 8.500L12 17l8.500-8.500-1.900-1.900L12 13.200 5.400 6.600z',
  search: 'M10.500 3a7.500 7.500 0 1 0 4.600 13.400l4.700 4.700 1.900-1.900-4.700-4.700A7.500 7.500 0 0 0 10.500 3zm0 2.700a4.800 4.800 0 1 1 0 9.600 4.800 4.800 0 0 1 0-9.600z',
  albums: 'M3.500 3.500h7.500v7.500H3.500zM13 3.500h7.500v7.500H13zM3.500 13h7.500v7.500H3.500zM13 13h7.500v7.500H13z',
  artists: 'M12 3a4.300 4.300 0 1 1 0 8.600A4.300 4.300 0 0 1 12 3zm0 10.400c4.600 0 8 2.500 8 5.800V21H4v-1.800c0-3.300 3.400-5.800 8-5.800z',
  shuffle: 'M16.500 4l4.500 4-4.500 4V9.300h-2.300L8.400 17.300H3v-2.600h4.100L12.900 6.700h3.600zM3 6.700h5.400l1.500 2.100-1.600 2.200L7.100 9.300H3zm9.600 6.300l1.600 1.700h2.300V12l4.500 4-4.500 4v-2.700h-3.600l-1.400-2z',
  list: 'M3 5h18v2.600H3zM3 10.700h18v2.600H3zM3 16.400h18V19H3z', more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  close: 'M5.500 3.600L12 10.100l6.500-6.500 1.900 1.900L13.900 12l6.500 6.500-1.900 1.900L12 13.900l-6.500 6.500-1.900-1.900L10.100 12 3.600 5.500z',
};
const NS = 'http://www.w3.org/2000/svg';
function icon(n) { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[n]); s.append(p); return s; }
function btn(cls, ic, label, fn, show = false) { const b = el('button', cls); if (ic) b.append(icon(ic)); if (show) b.append(el('span', '', label)); else b.setAttribute('aria-label', label); b.onclick = fn; return b; }
const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–:––');
const count = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

// A list that only ever holds the rows on screen, however long it is.
class List {
  constructor(sc, rows, make) { this.sc = sc; this.make = make; this.box = el('div', 'vl'); this.live = new Map(); sc.append(this.box); sc.addEventListener('scroll', () => this.paint(), { passive: true }); this.set(rows); }
  set(rows) { this.rows = rows; let y = 0; this.top = rows.map((r) => { const t = y; y += r.h; return t; }); this.box.style.height = `${y}px`; for (const e of this.live.values()) e.remove(); this.live.clear(); this.paint(); }
  at(y) { let a = 0, b = this.rows.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (this.top[m] <= y) a = m; else b = m - 1; } return a; }
  paint() {
    if (!this.rows.length || !this.sc.clientHeight) return;
    const y = this.sc.scrollTop - this.box.offsetTop, a = this.at(y - 260), b = this.at(y + this.sc.clientHeight + 420);
    this.first = this.at(y + 60);
    for (const [i, e] of this.live) if (i < a || i > b) { e.remove(); this.live.delete(i); }
    const f = document.createDocumentFragment();
    for (let i = a; i <= b; i++) if (!this.live.has(i)) { const e = this.make(this.rows[i], i); e.classList.add('vrow'); e.style.transform = `translateY(${this.top[i]}px)`; e.style.height = `${this.rows[i].h}px`; f.append(e); this.live.set(i, e); }
    this.box.append(f); this.onpaint?.();
  }
  to(i) { this.sc.scrollTop = this.box.offsetTop + this.top[i]; this.paint(); }
}

export function createUI({ player, art, audio, onRefresh, onDiagnostics }) {
  const app = $('#app'), stage = $('#stage'), dock = $('#dock'), np = $('#np'), mini = $('#mini'), jump = $('#jump');
  let lib = { artists: [], albums: [], tracks: [] }, tab = 'albums', tabs = {}, stack = [], status = { text: '', again: false };

  // ---- covers ----
  function stand(title, artist) { const s = el('span', `stand t${COLORS.indexOf(look(title, artist))}${title.length > 42 ? ' long' : ''}`); s.append(el('b', '', title), el('i', '', artist)); return s; }
  function show(w, url) { const i = el('img'); i.alt = ''; i.decoding = 'async'; i.src = url; w.replaceChildren(i); }
  function pic(al) {
    const w = el('span', 'cov'); w.dataset.al = al.id; const known = art.small.get(al.id);
    if (known) show(w, known); else {
      if (!art.hasPicture(al)) w.append(stand(al.title, al.artist));
      if (known === undefined) art.browse(al, () => w.isConnected).then((url) => { if (url) show(w, url); else if (!w.firstChild) w.append(stand(al.title, al.artist)); });
    }
    return w;
  }
  art.onCover = (id, url) => { for (const w of document.querySelectorAll('.cov[data-al]')) if (w.dataset.al === id) show(w, url); };
  // The song now playing has its own, larger cover once it is found.
  function playing(t) { const c = player.track === t ? player.cover : null; if (!c?.url || c.kind === 'made') { if (c) { const w = el('span', 'cov'); w.append(stand(t.al.title, t.al.artist)); return w; } return pic(t.al); } const w = el('span', 'cov'); show(w, c.url); return w; }

  // ---- playing ----
  const ok = (list) => list.filter((t) => !t.protected);
  function play(list, t) { const q = ok(list); player.playFrom(q, Math.max(0, q.indexOf(t))); }
  function playMixed(list) { const q = ok(list); if (q.length) player.playFrom(mixed(q), 0, q); }

  // ---- getting around ----
  const screen = (cls, narrow) => { const e = el('section', `screen ${cls}`); e.sc = el('div', `sc${narrow ? ' narrow' : ''}`); e.append(e.sc); return e; };
  function arrange() {
    for (const e of stage.children) e.hidden = true;
    const top = stack.at(-1), on = top || tabs[tab]; if (!on) return;
    on.hidden = false; if (on.y != null) on.sc.scrollTop = on.y; on.list?.paint();
    $('#back').hidden = !top; for (const b of document.querySelectorAll('#nav [data-t]')) b.setAttribute('aria-current', b.dataset.t === tab ? 'page' : 'false');
    const asking = !top && tab === 'search'; $('#ask').hidden = !asking; app.classList.toggle('asking', asking); jump.hidden = Boolean(top) || tab === 'search' || !lib.albums.length;
  }
  // iOS forgets how far a hidden screen was scrolled, so it is noted first.
  function leave() { const e = stack.at(-1) || tabs[tab]; if (e) e.y = e.sc.scrollTop; }
  function go(t) { if (t === tab && !stack.length) { tabs[t].y = 0; tabs[t].sc.scrollTop = 0; } else leave(); while (stack.length) stack.pop().remove(); tab = t; arrange(); if (t === 'search') $('#q').focus({ preventScroll: true }); }
  function push(e) { leave(); $('#q').blur(); stack.push(e); stage.append(e); arrange(); }
  function back() { stack.pop()?.remove(); arrange(); }
  function openAlbum(al) { push(albumPage(al)); }

  // Press and hold the heading for the diagnostics page.
  function holdable(h) { let t; h.onpointerdown = () => { t = setTimeout(onDiagnostics, 900); }; h.onpointerup = h.onpointerleave = h.onpointercancel = () => clearTimeout(t); h.oncontextmenu = (e) => e.preventDefault(); return h; }

  function albumsScreen() {
    const s = screen('albums'), top = el('header', 'top'); top.append(holdable(el('h1', 'big', 'Albums')));
    if (lib.tracks.length) top.append(btn('pill all', 'shuffle', 'Shuffle all', () => playMixed(lib.tracks), true));
    s.sc.append(top); const st = el('div'); st.id = 'status'; st.setAttribute('role', 'status'); s.sc.append(st);
    const W = app.clientWidth, cols = Math.max(2, Math.floor((W - 16) / 200)), w = (W - 32 - (cols - 1) * 16) / cols, rows = [];
    lib.albums.forEach((al, i) => { if (i % cols === 0) rows.push({ a: [], h: w + 60 }); const r = rows.at(-1); r.a.push(al); r.L = al.a.letter; });
    s.list = new List(s.sc, rows, (r) => {
      const d = el('div', 'shelf'); d.style.gridTemplateColumns = `repeat(${cols},minmax(0,1fr))`;
      for (const al of r.a) { const b = el('button', 'al'), c = el('span', 'cap'); c.append(el('b', '', al.title), el('i', '', al.artist)); b.append(pic(al), c); b.onclick = () => openAlbum(al); d.append(b); }
      return d;
    });
    s.list.onpaint = label; s.sc.addEventListener('scroll', wake, { passive: true }); return s;
  }
  function artistsScreen() {
    const s = screen('artists', true); s.sc.append(holdable(el('h1', 'big', 'Artists')));
    s.list = new List(s.sc, lib.artists.map((a) => ({ a, L: a.letter, h: 58 })), ({ a }) => { const b = el('button', 'ar'); b.append(el('b', '', a.name), el('i', '', a.albums.length)); b.setAttribute('aria-label', `${a.name}, ${count(a.albums.length, 'album')}`); b.onclick = () => push(artistPage(a)); return b; });
    s.list.onpaint = label; s.sc.addEventListener('scroll', wake, { passive: true }); return s;
  }
  function row(t, list, { cover = false, n = t.track ?? '' } = {}) {
    const d = el('div', 'line'), b = el('button', 'tr'), m = el('span', 'tt'); d.dataset.id = t.id; m.append(el('b', '', t.title));
    const sub = t.protected ? 'Copy-protected, can’t play' : cover ? `${t.artist} · ${t.al.title}` : t.artist !== t.al.artist ? t.artist : '';
    if (sub) m.append(el('i', '', sub)); b.append(cover ? pic(t.al) : el('span', 'no', n), m); b.disabled = t.protected; b.onclick = () => play(list, t);
    d.append(b); if (!t.protected) d.append(btn('more', 'more', `More for ${t.title}`, () => options(t))); if (player.track?.id === t.id) d.classList.add('on'); return d;
  }
  const deeds = (list) => { const d = el('div', 'deeds'); d.append(btn('pill go', 'play', 'Play', () => play(list, ok(list)[0]), true), btn('pill', 'shuffle', 'Shuffle', () => playMixed(list), true)); for (const b of d.children) b.disabled = !ok(list).length; return d; };
  function albumPage(al) {
    const s = screen('album', true), h = el('div', 'hero'), m = el('div', 'meta'), by = el('button', 'by', al.artist); h.append(pic(al));
    by.onclick = () => push(artistPage(al.a)); m.append(el('h1', '', al.title), by, el('p', 'dim', count(al.tracks.length, 'song'))); s.sc.append(h, m, deeds(al.tracks));
    const discs = new Set(al.tracks.map((t) => t.disc ?? 1)).size > 1, rows = []; let d = null;
    for (const t of al.tracks) { if (discs && (t.disc ?? 1) !== d) { d = t.disc ?? 1; rows.push({ d, h: 48 }); } rows.push({ t, h: 57 }); }
    s.list = new List(s.sc, rows, (r) => (r.t ? row(r.t, al.tracks) : el('h2', 'part', `Disc ${r.d}`)));
    const first = ok(al.tracks)[0]; if (first && !art.hasPicture(al)) art.get(first); // looks inside one song, only now that the album is open
    return s;
  }
  function artistPage(a) {
    const s = screen('artist', true), all = a.albums.flatMap((x) => x.tracks), rows = [];
    s.sc.append(el('h1', 'big', a.name), el('p', 'dim under', `${count(a.albums.length, 'album')}, ${count(all.length, 'song')}`), deeds(all));
    for (const al of a.albums) { rows.push({ al, h: 112 }); for (const t of al.tracks) rows.push({ t, h: 57 }); }
    s.list = new List(s.sc, rows, (r) => { if (r.t) return row(r.t, all); const b = el('button', 'alrow'), c = el('span', 'cap'); c.append(el('b', '', r.al.title), el('i', '', count(r.al.tracks.length, 'song'))); b.append(pic(r.al), c); b.onclick = () => openAlbum(r.al); return b; });
    return s;
  }
  function searchScreen() {
    const s = screen('search', true), hint = el('p', 'dim under'); hint.setAttribute('role', 'status'); s.sc.append(holdable(el('h1', 'big', 'Search')), hint); let songs = [];
    s.list = new List(s.sc, [], (r) => {
      if (r.k) return el('h2', 'kind', r.k); if (r.t) return row(r.t, songs, { cover: true });
      const d = el('div', 'line'), b = el('button', 'tr hit'), m = el('span', 'tt'); if (r.al) { b.append(pic(r.al)); m.append(el('b', '', r.al.title), el('i', '', r.al.artist)); b.onclick = () => openAlbum(r.al); } else { b.append(pic(r.a.albums[0])); m.append(el('b', '', r.a.name), el('i', '', count(r.a.albums.length, 'album'))); b.onclick = () => push(artistPage(r.a)); }
      b.append(m); d.append(b); return d;
    });
    s.find = (v) => {
      const f = find(lib, v), rows = []; s.sc.scrollTop = 0; if (!f) { hint.textContent = 'Type part of a song, album or artist.'; s.list.set([]); return; }
      songs = ok(f.tracks); const add = (k, list, n, mk) => { if (list.length) { rows.push({ k, h: 48 }); for (const x of list.slice(0, n)) rows.push({ ...mk(x), h: 66 }); } };
      add('Artists', f.artists, 4, (a) => ({ a })); add('Albums', f.albums, 6, (al) => ({ al })); add('Songs', songs, 1000, (t) => ({ t }));
      hint.textContent = rows.length ? `${count(f.artists.length, 'artist')}, ${count(f.albums.length, 'album')}, ${count(songs.length, 'song')}` : 'No matches.'; s.list.set(rows);
    };
    s.find($('#q').value); return s;
  }

  // ---- jump to a letter ----
  let rest; function wake() { jump.classList.add('up'); clearTimeout(rest); rest = setTimeout(() => jump.classList.remove('up'), 2200); }
  function label() { const l = tabs[tab]?.list, r = l?.rows[l.first]; if (r?.L) jump.textContent = r.L; }
  jump.onclick = () => {
    const l = tabs[tab].list, have = new Map(); l.rows.forEach((r, i) => { for (const L of Array.isArray(r.a) ? r.a.map((al) => al.a.letter) : [r.L]) if (!have.has(L)) have.set(L, i); });
    const s = sheet('Jump to'), g = el('div', 'abc'); for (const L of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#') { const b = el('button', '', L); b.disabled = !have.has(L); b.onclick = () => { s.remove(); l.to(have.get(L)); }; g.append(b); } s.body.append(g);
  };
  function sheet(title) { const s = el('div', 'sheet'), b = el('div', 'in'); s.setAttribute('role', 'dialog'); s.setAttribute('aria-label', title); b.append(el('h2', '', title)); s.body = b; s.append(b, btn('shut', 'down', 'Close', () => s.remove(), true)); s.onclick = (e) => { if (e.target === s) s.remove(); }; app.append(s); return s; }
  function options(t) {
    const s = sheet(t.title), add = (text, fn) => { const b = el('button', 'act', text); b.onclick = () => { s.remove(); fn(); }; s.body.append(b); };
    add('Play next', () => { player.addNext(t); note('Playing next.', true); }); add('Add to the end of Up next', () => { player.addLast(t); note('Added to Up next.', true); });
    add('Go to album', () => { closeNow(); openAlbum(t.al); }); add(`Go to ${t.al.artist}`, () => { closeNow(); push(artistPage(t.al.a)); });
  }

  // ---- now playing ----
  let npKey = null;
  function openNow() { if (!player.track) return; np.hidden = false; npKey = null; paint(); }
  function closeNow() { np.hidden = true; }
  function buildNow(t) {
    const a = el('div', 'art'), m = el('div', 'words'), pr = el('div', 'prog'), r = el('input'), tm = el('div', 'tm'), c = el('div', 'ctl'), x = el('div', 'extra'); a.append(playing(t));
    const by = el('button', 'by', t.artist), from = el('button', 'from', t.album || t.al.title); by.onclick = () => { closeNow(); push(artistPage(t.al.a)); }; from.onclick = () => { closeNow(); openAlbum(t.al); }; m.append(el('h1', '', t.title), by, from);
    r.type = 'range'; r.min = 0; r.max = 1000; r.value = 0; r.id = 'seek'; r.setAttribute('aria-label', 'Place in the song'); r.oninput = () => { r.held = true; fill(r, r.value / 1000); }; r.onchange = () => { r.held = false; player.seek(r.value / 1000 * audio.duration); }; tm.append(el('span', 'a'), el('span', 'b')); pr.append(r, tm);
    c.append(btn('prev', 'prev', 'Previous song', () => player.prev()), btn('pp', 'play', 'Play', toggle), btn('next', 'next', 'Next song', () => player.next()));
    x.append(btn('mix', 'shuffle', 'Shuffle', () => player.shuffle(!player.order, mixed), true), btn('hide', 'down', 'Keep browsing', closeNow, true), btn('up', 'list', 'Up next', upNext, true)); np.replaceChildren(a, m, pr, c, x);
  }
  const fill = (r, f) => { r.style.setProperty('--f', `${f * 100}%`); };
  function upNext() {
    const s = sheet('Up next'), l = el('div'); s.body.append(l);
    const draw = () => {
      l.replaceChildren(); const from = player.i + 1, some = player.queue.slice(from, from + 100);
      some.forEach((t, k) => { const d = el('div', 'line'), b = el('button', 'tr'), m = el('span', 'tt'); m.append(el('b', '', t.title), el('i', '', t.artist)); b.append(el('span', 'no', k + 1), m); b.onclick = () => { s.remove(); player.jump(from + k); }; d.append(b, btn('more', 'close', `Remove ${t.title}`, () => { player.remove(from + k); draw(); })); l.append(d); });
      const left = player.queue.length - from - some.length; if (!some.length) l.append(el('p', 'dim under', 'Nothing after this song.')); else if (left > 0) l.append(el('p', 'dim part', `And ${left.toLocaleString()} more.`));
    }; draw();
  }
  function toggle() { if (player.want) player.pause(); else player.play(); }

  // Called on every change, several times a second while playing, so it only touches what differs.
  const WORD = { switching: 'Loading…', loading: 'Loading…', network: 'Waiting for the connection…' };
  let miniKey = null, last = null;
  const face = (b) => { const n = player.want ? 'pause' : 'play'; if (b.dataset.n !== n) { b.dataset.n = n; b.replaceChildren(icon(n)); b.setAttribute('aria-label', n === 'pause' ? 'Pause' : 'Play'); } };
  function paint() {
    const t = player.track; app.classList.toggle('has', Boolean(t)); mini.hidden = !t; if (!t) return;
    const key = `${t.id} ${player.cover?.kind ?? ''}`, f = audio.duration ? Math.min(1, audio.currentTime / audio.duration) : 0, sub = WORD[player.phase] || t.artist;
    if (miniKey !== key) { miniKey = key; const o = $('.open', mini), w = el('span', 'cap'); w.append(el('b', '', t.title), el('i')); o.replaceChildren(playing(t), w); o.setAttribute('aria-label', `Now playing: ${t.title}. Open`); }
    const i = $('.cap i', mini); if (i.textContent !== sub) i.textContent = sub; face($('.pp', mini)); $('.fill', mini).style.transform = `scaleX(${f})`;
    if (last !== t.id) { last = t.id; for (const d of document.querySelectorAll('.line[data-id]')) d.classList.toggle('on', d.dataset.id === t.id); }
    if (np.hidden) return;
    if (npKey !== t.id) { npKey = t.id; np.key = key; buildNow(t); } else if (np.key !== key) { np.key = key; $('.art', np).replaceChildren(playing(t)); }
    const r = $('input', np); if (!r.held) { r.value = f * 1000; fill(r, f); } $('.a', np).textContent = clock(audio.currentTime); $('.b', np).textContent = Number.isFinite(audio.duration) ? `−${clock(audio.duration - audio.currentTime)}` : '–:––';
    face($('.pp', np)); $('.mix', np).setAttribute('aria-pressed', String(Boolean(player.order))); const by = $('.by', np); if (by.textContent !== sub) by.textContent = sub;
  }

  // ---- messages: they stay until tapped if they appeared while the phone was locked ----
  function note(text, brief = false) {
    const box = $('#notices'), d = el('div', 'note'); d.append(el('p', '', text), btn('', 'close', 'Dismiss', () => d.remove())); box.append(d); while (box.children.length > 3) box.firstChild.remove();
    if (!document.hidden && brief) setTimeout(() => d.remove(), 2500); return d;
  }

  function setStatus(text, again = false) { status = { text, again }; drawStatus(); }
  function drawStatus() { const s = $('#status'); if (!s) return; s.replaceChildren(); s.hidden = !status.text; if (status.text) s.append(el('span', '', status.text)); if (status.again) s.append(btn('pill', null, 'Check again', onRefresh, true)); }
  function rebuild() { leave(); const y = Object.fromEntries(Object.entries(tabs).map(([k, e]) => [k, e.y])); for (const e of Object.values(tabs)) e.remove(); tabs = { albums: albumsScreen(), artists: artistsScreen(), search: searchScreen() }; for (const k in tabs) { tabs[k].y = y[k]; stage.prepend(tabs[k]); } drawStatus(); arrange(); label(); }
  function setLibrary(next) { lib = next; rebuild(); }

  // ---- the bar at the bottom ----
  const nav = $('#nav'), b0 = btn('', 'back', 'Back', back, true); b0.id = 'back'; b0.hidden = true; nav.append(b0);
  for (const [t, n] of [['albums', 'Albums'], ['artists', 'Artists'], ['search', 'Search']]) { const b = btn('', t, n, () => go(t), true); b.dataset.t = t; nav.append(b); }
  { const o = el('button', 'open'); o.onclick = openNow; mini.append(o, btn('pp', 'play', 'Play', toggle), btn('next', 'next', 'Next song', () => player.next()), el('span', 'fill')); }
  const q = $('#q'); let typed; q.oninput = () => { clearTimeout(typed); typed = setTimeout(() => tabs.search.find(q.value), 60); }; $('#ask').onsubmit = (e) => { e.preventDefault(); q.blur(); };
  // The iPhone keyboard covers the page rather than shrinking it, so the app fits itself to what is left.
  const vv = window.visualViewport, fitKeys = () => { const up = document.activeElement === q && innerHeight - vv.height > 120; app.classList.toggle('typing', up); app.style.height = up ? `${vv.height}px` : ''; app.style.top = up ? `${vv.offsetTop}px` : ''; app.style.bottom = up ? 'auto' : ''; };
  vv?.addEventListener('resize', fitKeys); vv?.addEventListener('scroll', fitKeys); q.addEventListener('blur', () => { app.classList.remove('typing'); app.style.height = app.style.top = app.style.bottom = ''; });
  let wide = app.clientWidth; addEventListener('resize', () => { if (app.clientWidth !== wide) { wide = app.clientWidth; rebuild(); } });
  const swipe = (e, done) => { let x = null, y; e.addEventListener('touchstart', (v) => { const p = v.touches[0]; x = v.touches.length > 1 || v.target.closest('input') ? null : p.clientX; y = p.clientY; }, { passive: true }); e.addEventListener('touchend', (v) => { if (x != null) done(v.changedTouches[0].clientX - x, v.changedTouches[0].clientY - y); }, { passive: true }); };
  swipe(stage, (dx, dy) => { if (stack.length && dx > 90 && Math.abs(dy) < 50) back(); }); swipe(np, (dx, dy) => { if (dy > 110 && Math.abs(dx) < 80) closeNow(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { const s = [...document.querySelectorAll('.sheet')].at(-1); if (s) s.remove(); else if (!np.hidden) closeNow(); else back(); } else if (e.key === ' ' && !e.target.closest('input,button,textarea,a') && player.track) { e.preventDefault(); toggle(); } });
  return { setLibrary, setStatus, note, paint, start() { dock.hidden = false; rebuild(); paint(); } };
}
