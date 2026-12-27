import { APP_KEY, VERSION } from './config.js';
import { log, logText, onLog, clearLog } from './log.js';
import { signedIn, signInUrl, finishSignIn, signOut, SignInError } from './auth.js';
import { listing, readWhole } from './dropbox.js';
import { buildTracks, buildCovers, mixedSet } from './names.js';
import { buildLibrary } from './library.js';
import { load, save, wipe } from './store.js';
import { readState, saveState, explain } from './stops.js';
import { Player } from './player.js';
import { Art } from './art.js';
import { Saved } from './saved.js';
import { Lists } from './lists.js';
import { Mixes } from './mixes.js';
import { decode } from './match.js';
import { createUI } from './ui.js';

const $ = (id) => document.getElementById(id);
const before = readState(); // read before anything overwrites it
let tracks = [], kept = null, checked = 0, busy = false;

$('ver').textContent = VERSION;
onLog(() => { if (!$('diag').hidden) $('log').value = logText(); });
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
log(`opened ${VERSION}; ${standalone ? 'home-screen app' : 'browser tab'}; ${navigator.userAgent}`);

const art = new Art(), saved = new Saved(art); art.kept = (key) => saved.cover(key);
const player = new Player($('audio'), { onChange: () => { ui.paint(); score(); }, onNotice: (text) => ui.note(text), onQueue: (q) => save('list', 'queue', q), art, saved });
const lists = new Lists(), mixes = new Mixes();
const ui = createUI({ player, art, lists, mixes, saved, audio: $('audio'), fetchFile: readWhole, onRefresh: refresh, onDiagnostics: diagnostics });

lists.onTrouble = saved.onTrouble = (text) => ui.note(text);
saved.onChange = () => ui.kept();

// ---- explaining stops ----
function showStop(s, reopened) {
  const text = explain(s, reopened); if (!text) return;
  ui.note(text).id = 'stopped';
  log(`stop shown: phase=${s.phase} reopened=${reopened} at ${Math.round(s.pos)}s, ${Math.round((Date.now() - s.at) / 1000)}s ago`);
}

// ---- the music list ----
function use(list) {
  const t0 = performance.now(); tracks = buildTracks(list.entries); art.setFolders(buildCovers(list.entries)); kept = list;
  const lib = buildLibrary(tracks), files = list.entries.filter((e) => e['.tag'] === 'file' && /^\/playlists\/[^/]+\.(m3u8?|json|csv|tsv|txt)$/.test(e.path_lower));
  mixes.lib = lib; lists.resolve(tracks); saved.setTracks(tracks); ui.setLibrary(lib, files.filter((f) => f.name.toLowerCase() !== 'genres.json')); genres(files.find((f) => f.name.toLowerCase() === 'genres.json')); pickUp();
  log(`showing ${tracks.length} tracks after ${Math.round(performance.now() - t0)} ms`);
}
// An optional list of each artist's genres, fetched again only when it changes.
async function genres(f) {
  if (!f) { mixes.setGenres(null); return; }
  let g = await load('list', 'genres');
  if (g?.id !== f.id || g.size !== f.size) try { g = { id: f.id, size: f.size, data: JSON.parse(decode(await (await readWhole(f.id)).arrayBuffer())) }; save('list', 'genres', g); } catch (e) { log(`genres not read (${e.name})`); }
  if (g) mixes.setGenres(g.data);
}
// The queue from last time, ready to go on from where it stopped.
let picked = false;
async function pickUp() {
  if (picked || !tracks.length) return; picked = true;
  const q = await load('list', 'queue'); if (!q?.ids || !before?.id || player.track) return;
  const by = new Map(tracks.map((t) => [t.id, t])), get = (ids) => ids?.map((id) => by.get(id)).filter(Boolean) ?? null, queue = get(q.ids);
  const i = queue[before.i]?.id === before.id ? before.i : queue.findIndex((t) => t.id === before.id); if (i < 0) return;
  player.restore(queue, i, before.phase === 'finished' ? 0 : before.pos || 0, get(q.order)); log('queue from last time is ready');
}
async function refresh() {
  if (busy) return; busy = true; $('refresh').disabled = true;
  const fresh = !tracks.length, t0 = performance.now(); if (fresh) ui.setStatus('Reading your music…');
  try {
    const list = await listing(kept, (n) => { if (fresh) ui.setStatus(`Reading your music… ${n.toLocaleString()}`); });
    log(`listed ${list.changed ? 'changes' : 'no changes'} in ${Math.round(performance.now() - t0)} ms`);
    if (list.changed || fresh) use(list); else kept = list;
    checked = Date.now(); await save('list', 'dropbox', { cursor: list.cursor, entries: list.entries });
    ui.setStatus(tracks.length ? '' : 'No music yet. Put some albums in this app’s folder in Dropbox, then check again.', !tracks.length);
    $('list-msg').textContent = `${tracks.length.toLocaleString()} tracks. Last checked ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
  } catch (e) {
    checked ||= 1; // so coming back to the app tries again
    log(`listing failed: ${e.constructor.name}`); $('list-msg').textContent = `Could not check for new music: ${e.message}`;
    if (e instanceof SignInError) ui.note(`Dropbox sign-in problem: ${e.message}`); if (!tracks.length) ui.setStatus(`Could not read your music. ${e.message}`, true);
  } finally { busy = false; $('refresh').disabled = false; }
}

// ---- the hidden diagnostics page ----
function diagnostics() { $('diag').hidden = false; $('log').value = logText(); score(); }
function score() { if (!$('diag').hidden) $('score').textContent = `Finished in a row: ${player.finished} (${player.finishedHidden} with the screen locked or the app hidden)`; }
$('diag-close').onclick = () => { $('diag').hidden = true; };
$('refresh').onclick = refresh;
$('mix').onclick = () => { const m = mixedSet(tracks); if (m.length) { player.playFrom(m, 0); $('diag').hidden = true; } };
const method = localStorage.getItem('vinyl.method') === 'plain' ? 'plain' : 'loop'; player.setMethod(method);
for (const r of document.querySelectorAll('input[name=method]')) { r.checked = r.value === method; r.onchange = () => { localStorage.setItem('vinyl.method', r.value); player.setMethod(r.value); }; }
$('log-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(logText()); $('log-copy').textContent = 'Copied'; } catch { $('log').focus(); $('log').select(); $('log-copy').textContent = 'Selected: tap Copy'; }
  setTimeout(() => { $('log-copy').textContent = 'Copy log'; }, 2000);
};
$('log-mark').onclick = () => log('---- MARK ----');
$('log-clear').onclick = clearLog;

// ---- sign-in ----
async function screens() {
  const yes = signedIn(); $('signin').hidden = yes; $('signout').hidden = !yes;
  if (yes) { ui.start(); await lists.open(); await saved.open(); const list = await load('list', 'dropbox'); if (list?.entries?.length) use(list); return refresh(); }
  if (!APP_KEY) { $('auth-link').hidden = true; $('signin-msg').textContent = 'No Dropbox app key has been set yet.'; return undefined; }
  $('auth-link').href = await signInUrl(); return undefined;
}
$('code-go').onclick = async () => {
  if (!$('code').value.trim()) { $('signin-msg').textContent = 'Paste the code first.'; return; }
  $('code-go').disabled = true; $('signin-msg').textContent = 'Checking…';
  try { await finishSignIn($('code').value); $('code').value = ''; $('signin-msg').textContent = ''; await screens(); } catch (e) { log(`sign-in failed: ${e.constructor.name}`); $('signin-msg').textContent = e.message; } finally { $('code-go').disabled = false; }
};
$('signout').onclick = async () => {
  if (!confirm('Sign out of Dropbox on this device? Your favorites and playlists stay here. Music saved on this device is removed.')) return;
  if (player.want) player.pause();
  await signOut(); await wipe(); saved.clear(); localStorage.removeItem('vinyl.state'); location.reload();
};

addEventListener('pagehide', () => log('page hidden for good or suspended'));
addEventListener('error', (e) => log(`script error: ${e.message}`));
addEventListener('unhandledrejection', (e) => log(`unhandled: ${e.reason?.name || 'error'}`));
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  log(document.hidden ? 'went to background' : 'came to foreground');
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (signedIn() && checked && Date.now() - checked > 600e3) refresh();
  const s = readState(); if (!s) return;
  const troubled = ['interrupted', 'network', 'refused', 'signin', 'bad'].includes(s.phase) && s.at >= hiddenAt;
  if (troubled || (s.want && $('audio').paused)) showStop(s, false);
});
showStop(before, true);
if (before) saveState({ ...before, want: false, phase: 'paused' }); // explained once
navigator.storage?.persist?.().catch(() => {}); // asks for favorites, playlists and saved music not to be cleared when space runs low
// Keeps the app's own files on the device, so it opens without a connection. The address is fixed, never built from anything read.
try {
  const where = window.trustedTypes ? trustedTypes.createPolicy('vinyl-worker', { createScriptURL: () => 'sw.js' }).createScriptURL('') : 'sw.js';
  navigator.serviceWorker?.register(where).then(() => log('offline copy of the app: on'), (e) => log(`offline copy of the app: failed (${e.name})`));
} catch (e) { log(`offline copy of the app: failed (${e.name})`); }
screens();
