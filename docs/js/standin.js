// The cover for an album that has none: a flat color, the title and the artist.
// Drawn in code with a typeface that iPhones and Macs both have. The same album always looks the same.
const COLORS = [ // background, record, lettering
  ['#b5412c', '#9c3423', '#fbefd9'], ['#2f5d57', '#264d48', '#fbefd9'], ['#d9a441', '#c79231', '#2b1a12'],
  ['#e3d3b1', '#d3c098', '#2b1a12'], ['#3c4a63', '#313d53', '#fbefd9'], ['#8a5a3c', '#774b30', '#fbefd9'],
];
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
  const c = canvas.getContext('2d'), [paper, shade, ink] = COLORS[hash(`${artist}\n${title}`) % COLORS.length];
  const disc = (R, f) => { c.fillStyle = f; c.beginPath(); c.arc(S * 0.8, S * 0.86, S * R, 0, 7); c.fill(); };
  c.fillStyle = paper; c.fillRect(0, 0, S, S); disc(0.42, shade); disc(0.13, paper);
  const face = '"Helvetica Neue",Helvetica,Arial,sans-serif', t = fit(c, title, `700 $px ${face}`, S * 0.85, S * 0.46, S * 0.125, S * 0.07);
  c.fillStyle = ink; c.font = `700 ${t.s}px ${face}`; let y = S * 0.065;
  for (const l of t.lines) { c.fillText(l, S * 0.07, y + t.s * 0.8); y += t.s * 1.04; }
  c.font = `500 ${S * 0.058}px ${face}`; c.fillText(artist, S * 0.072, y + S * 0.065, S * 0.85);
  return canvas.toDataURL('image/jpeg', 0.88);
}
