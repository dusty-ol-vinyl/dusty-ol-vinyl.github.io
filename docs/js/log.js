// A small persistent log. Callers must never pass song names, paths, codes, tokens or links.
const KEY = 'vinyl.log';
const MAX = 500;
let lines = [];
try { lines = JSON.parse(localStorage.getItem(KEY)) || []; } catch { lines = []; }
const listeners = new Set();

export function log(msg) {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const t = `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  lines.push(`${t} ${document.hidden ? 'HID' : 'vis'} ${msg}`);
  if (lines.length > MAX) lines = lines.slice(-MAX);
  // Written on every line: iOS can end the app without warning.
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* storage full or blocked */ }
  for (const f of listeners) f();
}
export const logText = () => lines.join('\n');
export const onLog = (f) => listeners.add(f);
export function clearLog() { lines = []; log('log cleared'); }
