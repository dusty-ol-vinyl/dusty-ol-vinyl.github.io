// Every screen the listener normally sees. Names are always set as text, never as HTML.
import { find, mixed, byTitle } from './library.js';
import { look, COLORS } from './standin.js';
import { $, el, icon, btn, clock, count, List } from './dom.js';
import { listScreens } from './ui-lists.js';

export function createUI({ player, art, lists, mixes, saved, audio, fetchFile, onRefresh, onDiagnostics }) {
  const app = $('#app'), stage = $('#stage'), dock = $('#dock'), np = $('#np'), mini = $('#mini'), jump = $('#jump');
  let lib = { artists: [], albums: [], tracks: [] }, tab = 'albums', tabs = {}, stack = [], status = { text: '', again: false };

  // ---- covers ----
  function stand(title, artist) { const s = el('span', `stand t${COLORS.indexOf(look(title, artist))}${title.length > 42 ? ' long' : ''}`); s.append(el('b', '', title), el('i', '', artist)); return s; }
  function show(w, url) { const i = el('img'); i.alt = ''; i.decoding = 'async'; i.src = url; w.replaceChildren(i); }
  function pic(al) {
    const w = el('span', 'cov'); w.dataset.al = al.id; w.al = al; fetchInto(w, al, 0); return w;
  }
  function fetchInto(w, al, tries) {
    const known = art.small.get(al.id);
    if (known) show(w, known); else {
      if (!w.firstChild && !art.hasPicture(al)) w.append(stand(al.title, al.artist));
      if (known === undefined) art.browse(al, () => w.isConnected).then((url) => {
        if (url) show(w, url); else if (!w.firstChild) w.append(stand(al.title, al.artist));
        if (url === undefined && tries < 4) setTimeout(() => { if (w.isConnected && !document.hidden) fetchInto(w, al, tries + 1); }, 2000 * 2 ** tries); // the connection failed: try again shortly
      });
    }
  }
  // An artist's picture, or the first letter of the name until one is found.
  function portrait(a, tries = 0, w = el('span', 'cov face')) {
    w.a = a; if (!w.firstChild) w.append(el('span', 'ini', [...a.key][0]?.toUpperCase() ?? '#'));
    art.artist(a, () => w.isConnected).then((url) => {
      if (url) show(w, url); else if (url === undefined && tries < 4) setTimeout(() => { if (w.isConnected && !document.hidden) portrait(a, tries + 1, w); }, 2000 * 2 ** tries);
    });
    return w;
  }
  const missed = () => {
    if (document.hidden) return;
    for (const w of document.querySelectorAll('.cov[data-al]')) if (!w.querySelector('img') && art.small.get(w.al.id) === undefined) fetchInto(w, w.al, 0);
    for (const w of document.querySelectorAll('.face')) if (!w.querySelector('img')) portrait(w.a, 0, w);
  };
  addEventListener('online', missed); document.addEventListener('visibilitychange', missed);
  art.onCover = (id, url) => { for (const w of document.querySelectorAll('.cov[data-al]')) if (w.dataset.al === id) show(w, url); };
  // The song now playing has its own, larger cover once it is found.
  function playing(t) { const c = player.track === t ? player.cover : null; if (!c?.url || c.kind === 'made') { if (c) { const w = el('span', 'cov'); w.append(stand(t.al.title, t.al.artist)); return w; } return pic(t.al); } const w = el('span', 'cov'); show(w, c.url); return w; }

  // ---- playing ----
  // What may play by itself: not copy-protected, and not marked "not today" or "never". The song that was tapped always plays.
  const ok = (list) => list.filter((t) => !t.protected && !lists.out(t.id));
  function play(list, t) { const q = list.filter((x) => !x.protected && (x === t || !lists.out(x.id))); player.playFrom(q, Math.max(0, q.indexOf(t))); }
  function playMixed(list) { const q = ok(list); if (q.length) player.playFrom(mixed(q), 0, q); }

  // ---- getting around ----
  const LETTERS = ['albums', 'artists', 'songs'];
  const screen = (cls, narrow) => { const e = el('section', `screen ${cls}`); e.sc = el('div', `sc${narrow ? ' narrow' : ''}`); e.append(e.sc); return e; };
  function arrange() {
    for (const e of stage.children) e.hidden = true;
    const top = stack.at(-1), on = top || tabs[tab]; if (!on) return;
    on.hidden = false; on.open?.(); if (on.y != null) on.sc.scrollTop = on.y; on.list?.paint();
    $('#bar').hidden = !top; for (const b of document.querySelectorAll('#nav [data-t]')) b.setAttribute('aria-current', b.dataset.t === tab ? 'page' : 'false');
    const asking = !top && tab === 'search'; $('#ask').hidden = !asking; app.classList.toggle('asking', asking); jump.hidden = Boolean(top) || !LETTERS.includes(tab) || !lib.albums.length;
  }
  // iOS forgets how far a hidden screen was scrolled, so it is noted first.
  function leave() { const e = stack.at(-1) || tabs[tab]; if (e) e.y = e.sc.scrollTop; }
  function go(t) { if (t === tab && !stack.length) { tabs[t].y = 0; tabs[t].sc.scrollTop = 0; } else leave(); while (stack.length) stack.pop().remove(); tab = t; arrange(); if (t === 'search') $('#q').focus({ preventScroll: true }); }
  function push(e) { leave(); $('#q').blur(); e.classList.add('under-bar'); stack.push(e); stage.append(e); arrange(); }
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
    s.list = new List(s.sc, lib.artists.map((a) => ({ a, L: a.letter, h: 58 })), ({ a }) => { const b = el('button', 'ar'); b.append(portrait(a), el('b', '', a.name), el('i', '', a.albums.length)); b.setAttribute('aria-label', `${a.name}, ${count(a.albums.length, 'album')}`); b.onclick = () => push(artistPage(a)); return b; });
    s.list.onpaint = label; s.sc.addEventListener('scroll', wake, { passive: true }); return s;
  }
  // Sorting thousands of songs waits until this screen is first opened.
  function songsScreen() {
    const s = screen('songs', true), top = el('header', 'top'); top.append(holdable(el('h1', 'big', 'Songs'))); let list = null;
    if (lib.tracks.length) top.append(btn('pill', 'shuffle', 'Shuffle all', () => playMixed(lib.tracks), true));
    s.sc.append(top); s.list = new List(s.sc, [], (r) => row(r.t, list, { cover: true }));
    s.open = () => { if (list) return; const r = byTitle(lib.tracks); list = r.map((x) => x.t); s.list.set(r.map((x) => ({ ...x, h: 66 }))); };
    s.list.onpaint = label; s.sc.addEventListener('scroll', wake, { passive: true }); return s;
  }
  // The small marks on a song's row: left out, and saved on this device. Made only for the rows that have them.
  function marks(d) {
    const b = d.firstChild, id = d.dataset.id;
    for (const [cls, name, word, on] of [['td', 'nope', 'out', lists.out(id)], ['sv', 'save', 'here', saved.has(id)]]) {
      const have = b.querySelector(`.${cls}`); d.classList.toggle(word, on);
      if (on && !have) { const s = el('span', cls); s.append(icon(name)); b.insertBefore(s, b.lastChild); } else if (!on && have) have.remove();
    }
  }
  function row(t, list, { cover = false, n = t.track ?? '', from = null } = {}) {
    const d = el('div', 'line'), b = el('button', 'tr'), m = el('span', 'tt'); d.dataset.id = t.id; m.append(el('b', '', t.title));
    const sub = t.protected ? 'Copy-protected, can’t play' : cover ? `${t.artist} · ${t.al.title}` : t.artist !== t.al.artist ? t.artist : '';
    if (sub) m.append(el('i', '', sub)); b.append(cover ? pic(t.al) : el('span', 'no', n), m, icon('heart')); if (lists.liked.has(t.id)) d.classList.add('fav'); b.disabled = t.protected; b.onclick = () => play(list, t);
    d.append(b); marks(d); if (!t.protected) d.append(btn('more', 'more', `More for ${t.title}`, () => options(t, from))); if (player.track?.id === t.id) d.classList.add('on'); return d;
  }
  const deeds = (list, ...more) => { const d = el('div', 'deeds'); d.append(btn('pill go', 'play', 'Play', () => play(list, ok(list)[0]), true), btn('pill', 'shuffle', 'Shuffle', () => playMixed(list), true)); for (const b of d.children) b.disabled = !ok(list).length; d.append(...more.filter(Boolean)); return d; };

  // ---- saving on this device ----
  const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
  function keptWord(tracks) {
    const list = ok(tracks), c = saved.count(list); if (!c.want) return '';
    return c.have < c.want ? `Saving on this device: ${c.have} of ${c.want}` : c.have >= list.length ? 'Saved on this device' : `${c.have} of ${list.length} saved on this device`;
  }
  const keptLine = () => { const n = saved.have.size, left = saved.left; return `${count(n, 'song')}, ${size(saved.bytes)}${left ? ` · ${left.toLocaleString()} still to arrive` : ''}`; };
  // tracks: a function, since a playlist's songs change.
  function keepButton(name, tracks) {
    const b = btn('pill dl', 'save', `Save ${name} on this device`, () => {
      const list = ok(tracks()), c = saved.count(list);
      if (c.want < list.length) { saved.add(list); note(`Saving ${count(list.length - c.have, 'song')} on this device. They arrive while the app is open.`, true); return; }
      const s = sheet(name); s.body.append(el('p', 'dim under', keptWord(list))); act(s, 'Remove from this device', () => saved.remove(list));
    });
    b.draw = () => { const list = ok(tracks()), c = saved.count(list), n = list.length && c.have >= list.length ? 'check' : 'save'; if (b.dataset.n !== n) { b.dataset.n = n; b.replaceChildren(icon(n)); } b.setAttribute('aria-pressed', String(c.want > 0)); b.classList.toggle('going', c.want > c.have); b.disabled = !list.length; };
    b.draw(); return b;
  }
  function savedPage() {
    const s = screen('plist kept', true), n = el('p', 'dim under'), bar = el('div'); let list = null; s.sc.append(el('h1', 'big', 'Saved on this device'), n, bar);
    s.list = new List(s.sc, [], (r) => row(r.t, list, { cover: true }));
    const menu = () => {
      const m = sheet('Saved on this device'); act(m, 'Remove all saved music from this device', () => { if (confirm(`Remove ${count(list.length, 'saved song')} from this device? They stay in Dropbox.`)) saved.remove(list); });
      m.body.append(el('p', 'dim part', 'Saved songs play without a connection. To save more, tap the arrow on an album or a playlist, or ⋯ next to a song.'));
    };
    s.kept = () => {
      const next = saved.tracks(); n.textContent = keptLine(); if (list && next.length === list.length && next.every((t, i) => t === list[i])) return;
      list = next; bar.replaceChildren(deeds(list, btn('pill add', 'more', 'More for saved music', menu))); s.list.set(list.map((t) => ({ t, h: 66 })));
    };
    s.draw = () => { list = null; s.kept(); }; s.kept(); return s;
  }
  // Called whenever a song arrives or is removed; progress can come several times a second.
  let keptSoon = null;
  function kept() {
    keptSoon ??= setTimeout(() => {
      keptSoon = null; for (const d of document.querySelectorAll('.line[data-id]')) marks(d);
      for (const e of stack) e.kept?.(); tabs.lists?.kept?.();
    }, 120);
  }
  function albumPage(al) {
    const s = screen('album', true), h = el('div', 'hero'), m = el('div', 'meta'), by = el('button', 'by', al.artist); h.append(pic(al));
    by.onclick = () => push(artistPage(al.a)); const info = el('p', 'dim'), keep = keepButton(al.title, () => al.tracks); m.append(el('h1', '', al.title), by, info); s.sc.append(h, m, deeds(al.tracks, keep, btn('pill add', 'plus', `Add ${al.title} to a playlist`, () => pl.pick(ok(al.tracks)))));
    s.kept = () => { info.textContent = [count(al.tracks.length, 'song'), keptWord(al.tracks)].filter(Boolean).join(' · '); keep.draw(); }; s.kept();
    const discs = new Set(al.tracks.map((t) => t.disc ?? 1)).size > 1, rows = []; let d = null;
    for (const t of al.tracks) { if (discs && (t.disc ?? 1) !== d) { d = t.disc ?? 1; rows.push({ d, h: 48 }); } rows.push({ t, h: 57 }); }
    s.list = new List(s.sc, rows, (r) => (r.t ? row(r.t, al.tracks) : el('h2', 'part', `Disc ${r.d}`)));
    return s;
  }
  function artistPage(a) {
    const s = screen('artist', true), all = a.albums.flatMap((x) => x.tracks), rows = [];
    s.sc.append(portrait(a), el('h1', 'big', a.name), el('p', 'dim under', `${count(a.albums.length, 'album')}, ${count(all.length, 'song')}`), deeds(all));
    for (const al of a.albums) { rows.push({ al, h: 112 }); for (const t of al.tracks) rows.push({ t, h: 57 }); }
    s.list = new List(s.sc, rows, (r) => { if (r.t) return row(r.t, all); const b = el('button', 'alrow'), c = el('span', 'cap'); c.append(el('b', '', r.al.title), el('i', '', count(r.al.tracks.length, 'song'))); b.append(pic(r.al), c); b.onclick = () => openAlbum(r.al); return b; });
    return s;
  }
  function searchScreen() {
    const s = screen('search', true), hint = el('p', 'dim under'); hint.setAttribute('role', 'status'); s.sc.append(holdable(el('h1', 'big', 'Search')), hint); let songs = [];
    s.list = new List(s.sc, [], (r) => {
      if (r.k) return el('h2', 'kind', r.k); if (r.t) return row(r.t, songs, { cover: true });
      const d = el('div', 'line'), b = el('button', 'tr hit'), m = el('span', 'tt'); if (r.al) { b.append(pic(r.al)); m.append(el('b', '', r.al.title), el('i', '', r.al.artist)); b.onclick = () => openAlbum(r.al); } else { b.append(portrait(r.a)); m.append(el('b', '', r.a.name), el('i', '', count(r.a.albums.length, 'album'))); b.onclick = () => push(artistPage(r.a)); }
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
  const act = (s, text, fn) => { const b = el('button', 'act', text); b.onclick = () => { s.remove(); fn(); }; s.body.append(b); return b; };
  function options(t, from) {
    const s = sheet(t.title), add = (text, fn) => act(s, text, fn);
    add(lists.liked.has(t.id) ? 'Remove from Favorites' : 'Add to Favorites', () => like(t)); add('Add to a playlist', () => pl.pick([t]));
    const lv = lists.level(t.id);
    if (lv) add(lv === 2 ? 'Allow this song again' : 'In the mood for it after all', () => nope(t, 0));
    if (lv < 1) add('Not in the mood today', () => nope(t, 1)); if (lv < 2) add('Never play this', () => nope(t, 2));
    if (saved.want.has(t.id)) add('Remove from this device', () => saved.remove([t])); else add('Save on this device', () => { saved.add([t]); note('Saving on this device.', true); });
    if (from && from.p !== lists.favorites) add('Remove from this playlist', () => lists.drop(from.p, from.s));
    add('Make a mix like this', () => { closeNow(); pl.mix(`Like ${t.title}`, mixes.like(t)); });
    add('Play next', () => { player.addNext(t); note('Playing next.', true); }); add('Add to the end of Up next', () => { player.addLast(t); note('Added to Up next.', true); });
    add('Go to album', () => { closeNow(); openAlbum(t.al); }); add(`Go to ${t.al.artist}`, () => { closeNow(); push(artistPage(t.al.a)); });
  }

  function like(t) { lists.toggle(t); }
  // ---- thumbs down: one tap is "not today", a second is "never", a third takes it back ----
  let leaving = null;
  function nope(t, lv) {
    lists.rate(t, lv); clearTimeout(leaving); if (lists.level(t.id) !== lv) return;
    if (lv === 1) note('Not in the mood: left out for the rest of today. Tap again to never play it.', true);
    if (lv === 2) note('Never play: skipped from now on, and listed for deleting on the Mac.', true);
    // The song moves on after a moment, which leaves time for the second tap.
    if (lv && player.track === t) leaving = setTimeout(() => { if (player.track !== t || !lists.out(t.id)) return; if (player.i + 1 < player.queue.length) player.next(); else player.pause(); }, lv === 1 ? 2600 : 1500);
  }
  const NOPE = ['Not now', 'Not today', 'Never'];
  function thumb(b, t) { const lv = lists.level(t.id); if (b.dataset.lv !== String(lv)) { b.dataset.lv = lv; b.lastChild.textContent = NOPE[lv]; b.setAttribute('aria-pressed', String(lv > 0)); b.setAttribute('aria-label', ['Not in the mood for this song', 'Not today. Tap again to never play it', 'Never play. Tap to allow it again'][lv]); } }
  async function sendNever() {
    const name = `Never play ${new Date().toLocaleDateString('en-CA')}.json`, f = new File([lists.neverText()], name, { type: 'application/json' });
    if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = el('a'), u = URL.createObjectURL(f); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60e3);
  }
  function neverPage() {
    const s = screen('plist never', true), n = el('p', 'dim under'), bar = el('div', 'deeds'); s.sc.append(el('h1', 'big', 'Never play'), n, bar); bar.append(btn('pill', 'save', 'Send the list to the Mac', sendNever, true));
    s.list = new List(s.sc, [], (r) => row(r.t, [r.t], { cover: true }));
    s.sc.append(el('p', 'dim part', 'These songs are skipped. Nothing is deleted from here: on the Mac, the clean-up tool moves the files on this list to the Trash. To allow a song again, tap ⋯ next to it.'));
    s.draw = () => { const list = lists.never.songs.filter((x) => x.t).map((x) => x.t); n.textContent = count(list.length, 'song'); s.list.set(list.map((t) => ({ t, h: 66 }))); };
    s.draw(); return s;
  }
  const heart = (b, t) => { const on = lists.liked.has(t.id); b.setAttribute('aria-pressed', String(on)); };
  lists.onChange = () => {
    for (const d of document.querySelectorAll('.line[data-id]')) { d.classList.toggle('fav', lists.liked.has(d.dataset.id)); marks(d); }
    if (!np.hidden && player.track) { heart($('.like', np), player.track); thumb($('.nope', np), player.track); } tabs.lists?.draw(); for (const e of stack.slice()) e.draw?.();
  };

  // ---- now playing ----
  let npKey = null;
  function openNow() { if (!player.track) return; np.hidden = false; npKey = null; paint(); }
  function closeNow() { np.hidden = true; }
  function buildNow(t) {
    const a = el('div', 'art'), m = el('div', 'words'), pr = el('div', 'prog'), r = el('input'), tm = el('div', 'tm'), c = el('div', 'ctl'), x = el('div', 'extra'); a.append(playing(t));
    const by = el('button', 'by', t.artist), from = el('button', 'from', t.album || t.al.title); by.onclick = () => { closeNow(); push(artistPage(t.al.a)); }; from.onclick = () => { closeNow(); openAlbum(t.al); }; m.append(el('h1', '', t.title), by, from);
    r.type = 'range'; r.min = 0; r.max = 1000; r.value = 0; r.id = 'seek'; r.setAttribute('aria-label', 'Place in the song'); r.oninput = () => { r.held = true; fill(r, r.value / 1000); }; r.onchange = () => { r.held = false; player.seek(r.value / 1000 * audio.duration); }; tm.append(el('span', 'a'), el('span', 'b')); pr.append(r, tm);
    const lk = btn('like', 'heart', 'Favorite', () => like(t)); heart(lk, t); c.append(lk, btn('prev', 'prev', 'Previous song', () => player.prev()), btn('pp', 'play', 'Play', toggle), btn('next', 'next', 'Next song', () => player.next()), btn('opts', 'more', 'More for this song', () => options(t)));
    const no = btn('nope', 'nope', 'Not now', () => nope(t, (lists.level(t.id) + 1) % 3), true); thumb(no, t);
    x.append(btn('mix', 'shuffle', 'Shuffle', () => player.shuffle(!player.order, mixed), true), no, btn('hide', 'down', 'Browse', closeNow, true), btn('up', 'list', 'Up next', upNext, true)); np.replaceChildren(a, m, pr, c, x);
  }
  const fill = (r, f) => { r.style.setProperty('--f', `${f * 100}%`); };
  function upNext() {
    const s = sheet('Up next'), l = el('div'); act(s, 'Save as a playlist', () => pl.pick(player.queue.slice(player.i))); s.body.append(l);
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
    const key = `${t.id} ${player.cover?.kind ?? ''}`, at = audio.duration ? audio.currentTime : player.last, f = audio.duration ? Math.min(1, at / audio.duration) : 0, sub = WORD[player.phase] || t.artist;
    if (miniKey !== key) { miniKey = key; const o = $('.open', mini), w = el('span', 'cap'); w.append(el('b', '', t.title), el('i')); o.replaceChildren(playing(t), w); o.setAttribute('aria-label', `Now playing: ${t.title}. Open`); }
    const i = $('.cap i', mini); if (i.textContent !== sub) i.textContent = sub; face($('.pp', mini)); $('.fill', mini).style.transform = `scaleX(${f})`;
    if (last !== t.id) { last = t.id; for (const d of document.querySelectorAll('.line[data-id]')) d.classList.toggle('on', d.dataset.id === t.id); }
    if (np.hidden) return;
    if (npKey !== t.id) { npKey = t.id; np.key = key; buildNow(t); } else if (np.key !== key) { np.key = key; $('.art', np).replaceChildren(playing(t)); }
    const r = $('input', np); if (!r.held) { r.value = f * 1000; fill(r, f); } $('.a', np).textContent = clock(at); $('.b', np).textContent = Number.isFinite(audio.duration) ? `−${clock(audio.duration - audio.currentTime)}` : '–:––';
    face($('.pp', np)); $('.mix', np).setAttribute('aria-pressed', String(Boolean(player.order))); const by = $('.by', np); if (by.textContent !== sub) by.textContent = sub;
  }

  // ---- messages: they stay until tapped if they appeared while the phone was locked ----
  function note(text, brief = false) {
    const box = $('#notices'), d = el('div', 'note'); d.append(el('p', '', text), btn('', 'close', 'Dismiss', () => d.remove())); box.append(d); while (box.children.length > 3) box.firstChild.remove();
    if (!document.hidden && brief) setTimeout(() => d.remove(), 2500); return d;
  }

  function setStatus(text, again = false) { status = { text, again }; drawStatus(); }
  function drawStatus() { const s = $('#status'); if (!s) return; s.replaceChildren(); s.hidden = !status.text; if (status.text) s.append(el('span', '', status.text)); if (status.again) s.append(btn('pill', null, 'Check again', onRefresh, true)); }
  function rebuild() { leave(); const y = Object.fromEntries(Object.entries(tabs).map(([k, e]) => [k, e.y])); for (const e of Object.values(tabs)) e.remove(); tabs = { albums: albumsScreen(), artists: artistsScreen(), songs: songsScreen(), lists: pl.main(), search: searchScreen() }; for (const k in tabs) { tabs[k].y = y[k]; stage.prepend(tabs[k]); } drawStatus(); arrange(); label(); }
  function setLibrary(next, files) { lib = next; pl.setFiles(files); rebuild(); for (const e of stack) e.draw?.(); }
  const pl = listScreens({ lists, mixes, screen, push, back, sheet, act, row, deeds, ok, pic, note, fetchFile, kept: { saved, word: keptWord, line: keptLine, button: keepButton, page: savedPage }, neverPage });

  // ---- the bar at the bottom ----
  const nav = $('#nav'), b0 = btn('', 'back', 'Back', back, true); b0.id = 'back'; $('#bar').append(b0);
  for (const [t, n] of [['albums', 'Albums'], ['artists', 'Artists'], ['songs', 'Songs'], ['lists', 'Playlists'], ['search', 'Search']]) { const b = btn('', t, n, () => go(t), true); b.dataset.t = t; nav.append(b); }
  { const o = el('button', 'open'); o.onclick = openNow; mini.append(o, btn('pp', 'play', 'Play', toggle), btn('next', 'next', 'Next song', () => player.next()), el('span', 'fill')); }
  const q = $('#q'); let typed; q.oninput = () => { clearTimeout(typed); typed = setTimeout(() => tabs.search.find(q.value), 60); }; $('#ask').onsubmit = (e) => { e.preventDefault(); q.blur(); };
  // The iPhone keyboard covers the page rather than shrinking it, so the app fits itself to what is left.
  const vv = window.visualViewport, fitKeys = () => { const up = document.activeElement === q && innerHeight - vv.height > 120; app.classList.toggle('typing', up); app.style.height = up ? `${vv.height}px` : ''; app.style.top = up ? `${vv.offsetTop}px` : ''; app.style.bottom = up ? 'auto' : ''; };
  vv?.addEventListener('resize', fitKeys); vv?.addEventListener('scroll', fitKeys); q.addEventListener('blur', () => { app.classList.remove('typing'); app.style.height = app.style.top = app.style.bottom = ''; });
  let wide = app.clientWidth; addEventListener('resize', () => { if (app.clientWidth !== wide) { wide = app.clientWidth; rebuild(); } });
  const swipe = (e, done) => { let x = null, y; e.addEventListener('touchstart', (v) => { const p = v.touches[0]; x = v.touches.length > 1 || v.target.closest('input') ? null : p.clientX; y = p.clientY; }, { passive: true }); e.addEventListener('touchend', (v) => { if (x != null) done(v.changedTouches[0].clientX - x, v.changedTouches[0].clientY - y); }, { passive: true }); };
  swipe(stage, (dx, dy) => { if (stack.length && dx > 90 && Math.abs(dy) < 50) back(); }); swipe(np, (dx, dy) => { if (dy > 110 && Math.abs(dx) < 80) closeNow(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { const s = [...document.querySelectorAll('.sheet')].at(-1); if (s) s.remove(); else if (!np.hidden) closeNow(); else back(); } else if (e.key === ' ' && !e.target.closest('input,button,textarea,a') && player.track) { e.preventDefault(); toggle(); } });
  return { setLibrary, setStatus, note, paint, kept, start() { dock.hidden = false; rebuild(); paint(); } };
}
