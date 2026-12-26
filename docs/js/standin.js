// The cover for an album that has none: a paper shop sleeve with the names on a label.
// Drawn in code with lettering that iPhones and Macs both have. The same album always looks the same.
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
function wrap(c, words, max) {
  const out = []; let line = '';
  for (const w of words.split(/\s+/)) { const t = line ? `${line} ${w}` : w; if (line && c.measureText(t).width > max) { out.push(line); line = w; } else line = t; }
  return [...out, line];
}
// The largest size at which the words fit the box, shortened only if even the smallest is too big.
function fit(c, words, font, w, h, big, small) {
  let lines, s = big;
  for (; ; s = Math.max(small, s * 0.93)) {
    c.font = font.replace('$', s.toFixed(1)); lines = wrap(c, words, w);
    if (lines.length * s <= h && lines.every((x) => c.measureText(x).width <= w)) return { lines, s };
    if (s === small) break;
  }
  const n = Math.max(1, Math.floor(h / s));
  if (lines.length > n) { lines = lines.slice(0, n); lines[n - 1] += '…'; }
  lines = lines.map((x) => { let t = x; while (c.measureText(t).width > w && t.length > 2) t = `${[...t.replace(/…$/, '')].slice(0, -1).join('')}…`; return t; });
  return { lines, s };
}

export function standIn(title, artist, S = 640) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = S;
  const c = canvas.getContext('2d'), h = hash(`${artist}\n${title}`), r = rng(h);
  const disc = (x, y, R, f) => { c.fillStyle = f; c.beginPath(); c.arc(x, y, R, 0, 7); c.fill(); };
  const paper = ['#c89f6b', '#d8bd8c', '#8fa39a', '#b9a07e', '#c77f5c', '#a9ab86'][h % 6];
  const label = ['#a8321f', '#1f5a57', '#d59a2a', '#2f3f66', '#6d2a45', '#3f5a2c'][(h >>> 4) % 6];

  c.fillStyle = paper; c.fillRect(0, 0, S, S); c.lineWidth = S * 0.002; // paper fibers
  for (let i = 0; i < 500; i++) {
    c.strokeStyle = r() < 0.5 ? 'rgba(70,35,10,.10)' : 'rgba(255,240,210,.14)'; const x = r() * S, y = r() * S;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * S * 0.06, y + (r() - 0.5) * S * 0.012); c.stroke();
  }
  const x = S * 0.5, y = S * 0.385, R = S * 0.27; // the record, seen through the sleeve
  disc(x, y, R + S * 0.012, 'rgba(50,25,8,.35)'); disc(x, y, R, '#1b1512'); c.lineWidth = S * 0.0025;
  for (let i = 0; i < 9; i++) { c.strokeStyle = `rgba(255,235,205,${0.06 + (i % 3) * 0.035})`; c.beginPath(); c.arc(x, y, R * (0.82 + i * 0.02), 0, 7); c.stroke(); }
  disc(x, y, R * 0.79, label); disc(x, y, R * 0.73, 'rgba(255,240,210,.16)'); disc(x, y, R * 0.7, label);
  c.fillStyle = '#fbeed0'; c.textAlign = 'center';
  c.font = `900 ${S * 0.05}px "Snell Roundhand",cursive`; c.fillText('Dusty Vinyl', x, y - R * 0.3);
  c.font = `600 ${S * 0.027}px "Avenir Next",sans-serif`; c.fillText('SIDE A   ·   33⅓', x, y + R * 0.38); disc(x, y, S * 0.013, '#1b1512');
  c.strokeStyle = 'rgba(255,245,225,.22)'; c.lineWidth = S * 0.012; const a = 0.3 + r() * 3; // ring wear
  c.beginPath(); c.arc(S * 0.5, S * 0.5, S * 0.455, a, a + 0.8 + r() * 1.6); c.stroke();
  c.strokeStyle = 'rgba(60,30,10,.35)'; c.lineWidth = S * 0.008; c.strokeRect(0, 0, S, S);

  c.translate(S * 0.5, S * 0.825); c.rotate((r() - 0.5) * 0.035); // the label
  c.fillStyle = 'rgba(60,30,10,.22)'; c.fillRect(-S * 0.452, -S * 0.118, S * 0.91, S * 0.25);
  c.fillStyle = '#fbf1d9'; c.fillRect(-S * 0.455, -S * 0.125, S * 0.91, S * 0.25);
  const t = fit(c, title, '700 $px Rockwell,"American Typewriter",serif', S * 0.85, S * 0.15, S * 0.088, S * 0.05);
  let top = -(t.lines.length * t.s + S * 0.058) / 2;
  c.font = `700 ${t.s}px Rockwell,"American Typewriter",serif`; c.fillStyle = '#3a1f14';
  for (const l of t.lines) { c.fillText(l, 0, top + t.s * 0.8); top += t.s; }
  c.fillStyle = '#93301f'; c.font = `700 ${S * 0.046}px "Avenir Next",sans-serif`; c.fillText(artist, 0, top + S * 0.047, S * 0.84);
  return canvas.toDataURL('image/jpeg', 0.88);
}
