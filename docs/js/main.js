import { APP_KEY, VERSION } from './config.js';
import { log, logText, onLog, clearLog } from './log.js';
import { signedIn, signInUrl, finishSignIn, signOut } from './auth.js';
import { listAll } from './dropbox.js';
import { buildTracks, buildCovers, mixedSet } from './names.js';
import { readState, saveState, explain } from './stops.js';
import { Player } from './player.js';
import { Art } from './art.js';

const $ = (id) => document.getElementById(id);
const SHOW = 300; // Stage 2 replaces this plain list with a virtualized one
const before = readState(); // read before anything overwrites it
let tracks = [];

$('ver').textContent = VERSION;
onLog(() => { $('log').value = logText(); });
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
log(`opened ${VERSION}; ${standalone ? 'home-screen app' : 'browser tab'}; ${navigator.userAgent}`);

function notice(text) {
  const p = document.createElement('p');
  p.className = 'card warn';
  p.textContent = `${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}  ${text}`;
  $('notices').append(p);
  while ($('notices').children.length > 6) $('notices').firstChild.remove();
}
function showStop(s, reopened) {
  const text = explain(s, reopened);
  if (!text) return;
  $('stopped-text').textContent = text; $('stopped').hidden = false;
  log(`stop shown: phase=${s.phase} reopened=${reopened} at ${Math.round(s.pos)}s, ${Math.round((Date.now() - s.at) / 1000)}s ago`);
}
$('stopped-ok').onclick = () => { $('stopped').hidden = true; };

// ---- player ----
const art = new Art();
const player = new Player($('audio'), { onChange: paint, onNotice: notice, art });
const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');
let marked = null, shown = '';
function paint() {
  const t = player.track, a = $('audio');
  const words = { switching: 'Loading…', loading: 'Loading…', network: 'Waiting for the connection…', interrupted: 'Paused by something else', finished: 'End of list' };
  $('now').textContent = t ? t.title : 'Nothing playing';
  $('now-sub').textContent = t ? [t.artist, t.album, t.ext.toUpperCase(), words[player.phase]].filter(Boolean).join(' · ') : '';
  const pic = player.cover?.url || '';
  if (pic !== shown) { shown = pic; $('cover').hidden = !pic; if (pic) $('cover').src = pic; }
  $('play').textContent = player.want ? 'Pause' : 'Play';
  $('t-cur').textContent = clock(a.currentTime); $('t-dur').textContent = clock(a.duration);
  if (document.activeElement !== $('seek')) $('seek').value = a.duration ? String(Math.round(a.currentTime / a.duration * 1000)) : '0';
  $('score').textContent = t ? `Finished in a row: ${player.finished} (${player.finishedHidden} with the screen locked or the app hidden)` : '';
  if (t?.id !== marked) {
    for (const b of $('list').querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.id === t?.id));
    marked = t?.id;
  }
}
$('play').onclick = () => (player.want ? player.pause() : player.play());
$('next').onclick = () => player.next();
$('prev').onclick = () => player.prev();
$('seek').onchange = (e) => { player.seek(e.target.value / 1000 * $('audio').duration); e.target.blur(); };
const method = localStorage.getItem('vinyl.method') === 'plain' ? 'plain' : 'loop';
player.setMethod(method);
for (const r of document.querySelectorAll('input[name=method]')) {
  r.checked = r.value === method;
  r.onchange = () => { localStorage.setItem('vinyl.method', r.value); player.setMethod(r.value); };
}

// ---- list ----
function draw(list) {
  const frag = document.createDocumentFragment();
  for (const t of list.slice(0, SHOW)) {
    const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
    b.type = 'button'; b.dataset.id = t.id; b.textContent = t.title;
    s.textContent = t.protected ? 'Protected, can’t play' : [t.artist, t.album, t.ext.toUpperCase()].filter(Boolean).join(' · ');
    b.disabled = t.protected; b.append(s);
    b.onclick = () => { const q = list.filter((x) => !x.protected); player.playFrom(q, q.indexOf(t)); };
    li.append(b); frag.append(li);
  }
  $('list').replaceChildren(frag); marked = null; paint();
}
async function refresh() {
  $('refresh').disabled = true; $('list-msg').textContent = 'Reading the app folder…';
  const t0 = performance.now();
  try {
    const entries = await listAll((n) => { $('list-msg').textContent = `Reading the app folder… ${n} items`; });
    tracks = buildTracks(entries); art.setFolders(buildCovers(entries));
    log(`listed ${tracks.length} tracks in ${Math.round(performance.now() - t0)} ms`);
    draw(tracks);
    $('list-msg').textContent = !tracks.length ? 'The app folder is empty. Copy some albums into it, then refresh.'
      : `${tracks.length} tracks${tracks.length > SHOW ? `, first ${SHOW} shown` : ''}`;
  } catch (e) { log(`listing failed: ${e.constructor.name}`); $('list-msg').textContent = `Could not read the folder: ${e.message}`; } finally { $('refresh').disabled = false; }
}
$('refresh').onclick = refresh;
$('mix').onclick = () => { const m = mixedSet(tracks); if (m.length) { draw(m); $('list-msg').textContent = `Mixed set of ${m.length}. Refresh list shows everything again.`; player.playFrom(m, 0); } };

// ---- log ----
$('log-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(logText()); $('log-copy').textContent = 'Copied'; } catch { $('log').focus(); $('log').select(); $('log-copy').textContent = 'Selected: tap Copy'; }
  setTimeout(() => { $('log-copy').textContent = 'Copy log'; }, 2000);
};
$('log-mark').onclick = () => log('---- MARK ----');
$('log-clear').onclick = clearLog;

// ---- sign-in ----
async function screens() {
  const yes = signedIn();
  $('signin').hidden = yes; $('app').hidden = !yes; $('signout').hidden = !yes;
  if (yes) return refresh();
  if (!APP_KEY) { $('auth-link').hidden = true; $('signin-msg').textContent = 'No Dropbox app key has been set yet.'; return undefined; }
  $('auth-link').href = await signInUrl();
  return undefined;
}
$('code-go').onclick = async () => {
  if (!$('code').value.trim()) { $('signin-msg').textContent = 'Paste the code first.'; return; }
  $('code-go').disabled = true; $('signin-msg').textContent = 'Checking…';
  try { await finishSignIn($('code').value); $('code').value = ''; $('signin-msg').textContent = ''; await screens(); } catch (e) { log(`sign-in failed: ${e.constructor.name}`); $('signin-msg').textContent = e.message; } finally { $('code-go').disabled = false; }
};
$('signout').onclick = async () => {
  if (!confirm('Sign out of Dropbox on this device?')) return;
  if (player.want) player.pause();
  await signOut(); location.reload();
};

// ---- explaining stops ----
addEventListener('pagehide', () => log('page hidden for good or suspended'));
addEventListener('error', (e) => log(`script error: ${e.message}`));
addEventListener('unhandledrejection', (e) => log(`unhandled: ${e.reason?.name || 'error'}`));
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  log(document.hidden ? 'went to background' : 'came to foreground');
  if (document.hidden) { hiddenAt = Date.now(); return; }
  const s = readState();
  if (!s) return;
  const troubled = ['interrupted', 'network', 'refused', 'signin', 'bad'].includes(s.phase) && s.at >= hiddenAt;
  if (troubled || (s.want && $('audio').paused)) showStop(s, false);
});
showStop(before, true);
if (before) saveState({ ...before, want: false, phase: 'paused' }); // explained once
screens();
