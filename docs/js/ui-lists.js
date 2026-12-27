// The Playlists tab: favorites, playlists, mixes, and copies in and out. Names are always set as text.
import { el, icon, btn, count, List } from './dom.js';
import { readFile, decode } from './match.js';
import { log } from './log.js';

const ROW = 66;

export function listScreens({ lists, mixes, screen, push, back, sheet, act, row, deeds, ok, pic, note, fetchFile, kept, neverPage }) {
  let files = [];
  const here = (p) => p.songs.filter((s) => s.t), askName = (now = '') => prompt('Playlist name', now)?.trim().slice(0, 100) || null;
  const badge = (n) => { const w = el('span', 'cov badge'); w.append(icon(n)); return w; };
  const cover = (p) => { if (p === lists.favorites) return badge('heart'); const s = p.songs.find((x) => x.t); return s ? pic(s.t.al) : badge('lists'); };
  function tile(face, name, sub, fn) { const b = el('button', 'alrow'), c = el('span', 'cap'); c.append(el('b', '', name), el('i', '', sub)); b.append(face, c); b.onclick = fn; return b; }

  // ---- the tab ----
  function main() {
    const s = screen('lists', true), bar = el('div', 'deeds'), keep = el('div', 'keep'); s.sc.append(el('h1', 'big', 'Playlists'), bar, keep);
    bar.append(btn('pill', 'plus', 'New', () => { const n = askName(); const p = n && lists.create(n); if (p) push(page(p)); }, true), btn('pill', 'shuffle', 'Make a mix', mixSheet, true), btn('pill add', 'more', 'More for playlists', more));
    s.list = new List(s.sc, [], (r) => (r.k ? el('h2', 'kind', r.k) : r.sv ? tile(badge('save'), 'Saved on this device', kept.line(), () => push(kept.page())) : r.nv ? tile(badge('nope'), 'Never play', `${count(lists.never.songs.length, 'song')} to delete on the Mac`, () => push(neverPage())) : r.f ? tile(badge('lists'), r.f.name.replace(/\.[^.]+$/, ''), 'Playlist file. Tap to look inside', () => openFile(r.f)) : tile(cover(r.p), r.p.name, count(here(r.p).length, 'song'), () => push(page(r.p)))));
    s.draw = () => {
      keep.replaceChildren(); keep.hidden = !lists.uncopied;
      if (lists.uncopied) keep.append(el('p', '', 'Your favorites and playlists are only on this device. Save a copy so they can’t be lost.'), btn('pill', null, 'Save a copy', saveCopy, true));
      s.list.set([{ p: lists.favorites, h: 92 }, ...(kept.saved.want.size ? [{ sv: true, h: 92 }] : []), ...(lists.never.songs.length ? [{ nv: true, h: 92 }] : []), ...lists.all.map((p) => ({ p, h: 92 })), ...(files.length ? [{ k: 'In your Dropbox', h: 48 }, ...files.map((f) => ({ f, h: 92 }))] : [])]);
    };
    s.kept = s.draw; s.draw(); return s;
  }
  function more() {
    const s = sheet('Playlists'); act(s, 'Bring in playlists from a file', chooseFile); act(s, 'Save a copy of everything', saveCopy);
    s.body.append(el('p', 'dim part', 'Playlist files can be M3U, CSV, plain text with one “Artist - Song” per line, or a copy saved by this app. Any put in a folder named Playlists, inside this app’s Dropbox folder, show up here too.'));
  }

  // ---- one playlist ----
  function page(p) {
    const s = screen('plist', true), h = el('h1', 'big'), n = el('p', 'dim under'), bar = el('div'), hint = el('p', 'dim part'); let editing = false, all = false, keep = null; s.sc.append(h, n, bar);
    s.list = new List(s.sc, [], (r) => {
      if (editing) return editRow(r.s);
      if (r.s.t) return row(r.s.t, playable(), { cover: true, from: { p, s: r.s } });
      const d = el('div', 'line'), m = el('span', 'tt'), b = el('div', 'tr gone'); m.append(el('b', '', r.s.title), el('i', '', `${r.s.artist || 'Unknown artist'} · not in your music`)); b.append(badge('songs'), m);
      d.append(b, btn('more', 'close', `Remove ${r.s.title}`, () => lists.drop(p, r.s))); return d;
    });
    s.sc.append(hint);
    const playable = () => here(p).map((x) => x.t);
    s.kept = () => { const got = here(p).length, gone = p.songs.length - got; n.textContent = [`${count(got, 'song')}${gone ? `, and ${gone.toLocaleString()} not in your music` : ''}`, kept.word(playable())].filter(Boolean).join(' · '); if (bar.contains(keep)) keep.draw(); };
    s.draw = () => {
      if (p !== lists.favorites && !lists.all.includes(p)) return;
      const got = here(p).length, gone = p.songs.length - got; h.textContent = p.name;
      if (editing) { bar.className = 'deeds'; bar.replaceChildren(btn('pill go', null, 'Done', () => { editing = false; s.draw(); }, true)); } else { bar.className = ''; keep = kept.button(p.name, playable); bar.replaceChildren(deeds(playable(), keep, btn('pill add', 'more', 'More for this playlist', menu))); }
      s.kept();
      s.list.set((editing || all ? p.songs : p.songs.filter((x) => x.t)).map((x) => ({ s: x, h: ROW })));
      hint.replaceChildren(); hint.hidden = editing || (Boolean(p.songs.length) && !gone);
      if (!p.songs.length) hint.textContent = p === lists.favorites ? 'Tap the heart while a song plays, or ⋯ next to any song.' : 'Tap ⋯ next to a song, or + on an album, to add music here.';
      else if (gone) hint.append(btn('pill', null, all ? 'Hide the missing songs' : `Show ${count(gone, 'missing song')}`, () => { all = !all; s.draw(); }, true));
    };
    function menu() {
      const m = sheet(p.name); if (p.songs.length > 1) act(m, 'Change the order', () => { editing = true; s.draw(); });
      if (p.songs.length) act(m, 'Add these to another playlist', () => pick(playable(), p));
      if (p === lists.favorites) return;
      act(m, 'Rename', () => { const x = askName(p.name); if (x) lists.rename(p, x); });
      act(m, 'Delete this playlist', () => { if (confirm(`Delete “${p.name}”? The songs themselves stay in your music.`)) { back(); lists.remove(p); } });
    }
    // Dragging the grip moves a song. The list itself follows the finger, since rows are redrawn as they move.
    function editRow(x) {
      const d = el('div', 'line edit'), m = el('span', 'tt'), b = el('div', 'tr'), g = btn('more grip', 'grip', `Move ${x.title}`, null); m.append(el('b', '', x.title), el('i', '', x.artist)); b.append(m);
      if (s.moving === x) d.classList.add('held');
      d.append(btn('more', 'close', `Remove ${x.title}`, () => lists.drop(p, x)), b, g);
      const step = (by) => { const a = p.songs.slice(), i = a.indexOf(x), j = i + by; if (j < 0 || j >= a.length) return; a.splice(i, 1); a.splice(j, 0, x); lists.order(p, a); };
      g.onkeydown = (e) => { const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (by) { e.preventDefault(); step(by); s.sc.querySelector(`[aria-label="Move ${CSS.escape(x.title)}"]`)?.focus(); } };
      g.onpointerdown = (e) => {
        e.preventDefault(); const box = s.list.box, id = e.pointerId; let y = e.clientY, a = p.songs.slice(), changed = false; box.setPointerCapture(id); s.moving = x;
        const put = () => { const j = Math.max(0, Math.min(a.length - 1, Math.floor((y - box.getBoundingClientRect().top) / ROW))), i = a.indexOf(x); if (i !== j) { a.splice(i, 1); a.splice(j, 0, x); changed = true; s.list.set(a.map((z) => ({ s: z, h: ROW }))); } };
        s.list.set(a.map((z) => ({ s: z, h: ROW })));
        const roll = setInterval(() => { const r = s.sc.getBoundingClientRect(), v = y < r.top + 130 ? -12 : y > r.bottom - 220 ? 12 : 0; if (v) { s.sc.scrollTop += v; put(); } }, 16);
        const move = (v) => { if (v.pointerId === id) { y = v.clientY; put(); } };
        const end = (v) => { if (v.pointerId !== id) return; clearInterval(roll); box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', end); box.removeEventListener('pointercancel', end); s.moving = null; if (changed) lists.order(p, a); else s.draw(); };
        box.addEventListener('pointermove', move); box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
      };
      return d;
    }
    s.draw(); return s;
  }

  // ---- adding songs ----
  function pick(tracks, not = null) {
    const list = ok(tracks); if (!list.length) return; const s = sheet(list.length === 1 ? `Add “${list[0].title}” to` : `Add ${count(list.length, 'song')} to`);
    const done = (p) => note(`Added to ${p.name}.`, true);
    act(s, 'New playlist…', () => { const n = askName(), p = n && lists.create(n, list); if (p) done(p); });
    for (const p of lists.all) if (p !== not) act(s, p.name, () => { const n = lists.add(p, list); if (n) done(p); else if (lists.ready) note(`Already in ${p.name}.`, true); });
  }

  // ---- mixes ----
  function mix(name, tracks) { const list = ok(tracks); if (!list.length) { note('There are no songs to make that from yet.', true); return; } const p = lists.create(name.slice(0, 100), list); if (p) push(page(p)); }
  function mixSheet() {
    const s = sheet('Make a mix'), fav = here(lists.favorites).map((x) => x.t), kinds = mixes.known();
    s.body.append(el('p', 'dim under', 'Fifty songs, saved as a playlist. For one that starts from a song, tap ⋯ next to it.')); act(s, 'From everything', () => mix('Mix', mixes.anything()));
    if (fav.length) act(s, 'From my favorites', () => mix('Favorites mix', mixes.favorites(fav)));
    for (const [g, n] of kinds.slice(0, 60)) { const b = act(s, g, () => mix(`${g} mix`, mixes.genre(g))); b.append(el('i', '', n.toLocaleString())); }
  }

  // ---- files ----
  function chooseFile() { const i = el('input'); i.type = 'file'; i.id = 'file'; i.hidden = true; document.body.append(i); i.onchange = async () => { const f = i.files[0]; i.remove(); if (f) await take(f.name, () => f.arrayBuffer(), f.size); }; i.oncancel = () => i.remove(); i.click(); }
  const openFile = (f) => take(f.name, async () => (await fetchFile(f.id)).arrayBuffer(), f.size);
  async function take(name, get, size) {
    try {
      if (size > 30e6) throw new Error('That file is too big to be a playlist.');
      const r = readFile(decode(await get()), name); log(`playlist file: ${r.playlists.length} lists, ${r.favorites.length} favorites`); push(choose(name.replace(/\.[^.]+$/, ''), r));
    } catch (e) { log(`playlist file not read (${e.name})`); note(e.message || 'That file could not be read.'); }
  }
  // Shows what a file holds, so only the wanted playlists are brought in.
  function choose(name, r) {
    const s = screen('choose', true), got = r.playlists.map((p) => ({ name: p.name, songs: lists.match(p.songs) })), done = new Set();
    if (r.favorites.length) got.unshift({ name: null, songs: lists.match(r.favorites) });
    const add = (g) => { if (done.has(g)) return true; const p = lists.bring(g.name, g.songs); if (p) done.add(g); return Boolean(p); }, have = (g) => here(g).length, wanted = got.filter(have);
    s.sc.append(el('h1', 'big', name), el('p', 'dim under', wanted.length ? 'Tap the ones you want.' : 'None of these songs are in your music.'));
    if (wanted.length > 1) { const d = el('div', 'deeds'); d.append(btn('pill go', 'plus', `Add all ${wanted.length}`, () => { if (wanted.every(add)) { s.draw(); note(`Added ${count(wanted.length, 'list')}.`, true); } }, true)); s.sc.append(d); }
    s.list = new List(s.sc, [], ({ g }) => {
      const n = have(g), all = g.songs.length, label = g.name ?? 'Favorites', b = tile(done.has(g) ? badge('heart') : cover(g), label, done.has(g) ? 'Added' : n === all ? count(n, 'song') : `${n.toLocaleString()} of ${count(all, 'song')} in your music`, () => { if (add(g)) { s.draw(); note(`Added ${label}.`, true); } });
      if (done.has(g)) b.querySelector('.cov').replaceChildren(icon('check')); b.disabled = !n || done.has(g); return b;
    });
    s.draw = () => s.list.set(got.map((g) => ({ g, h: 92 }))); s.draw(); return s;
  }
  async function saveCopy() {
    const name = `Playlists ${new Date().toLocaleDateString('en-CA')}.json`, f = new File([lists.text()], name, { type: 'application/json' });
    if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); lists.copied(); return; } catch (e) { if (e.name === 'AbortError') return; log(`share failed (${e.name})`); } }
    const a = el('a'), u = URL.createObjectURL(f); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60e3); lists.copied();
  }
  return { main, pick, mix, setFiles(list) { files = list ?? []; } };
}
