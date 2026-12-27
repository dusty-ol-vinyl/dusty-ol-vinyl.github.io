// Small helpers for building screens. Names are always set as text, never as HTML.
export const $ = (s, e = document) => e.querySelector(s);
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
const ICON = {
  play: 'M7 4.5v15l12.5-7.5z', pause: 'M6 4.5h4.4v15H6zM13.6 4.500H18v15h-4.400z', next: 'M5 5l9.500 7L5 19zM16 5h3v14h-3z', prev: 'M19 5l-9.500 7L19 19zM5 5h3v14H5z',
  back: 'M15.500 3.500L7 12l8.500 8.500 1.900-1.900L10.800 12l6.600-6.600z', down: 'M3.500 8.500L12 17l8.500-8.500-1.900-1.900L12 13.200 5.400 6.600z',
  search: 'M10.500 3a7.500 7.500 0 1 0 4.600 13.400l4.700 4.700 1.900-1.900-4.700-4.700A7.500 7.500 0 0 0 10.500 3zm0 2.700a4.800 4.800 0 1 1 0 9.600 4.800 4.800 0 0 1 0-9.600z',
  albums: 'M3.500 3.500h7.500v7.500H3.500zM13 3.500h7.500v7.500H13zM3.500 13h7.500v7.500H3.500zM13 13h7.500v7.500H13z',
  artists: 'M12 3a4.300 4.300 0 1 1 0 8.600A4.300 4.300 0 0 1 12 3zm0 10.400c4.600 0 8 2.500 8 5.800V21H4v-1.800c0-3.300 3.400-5.800 8-5.800z',
  shuffle: 'M16.500 4l4.500 4-4.500 4V9.300h-2.300L8.400 17.300H3v-2.600h4.100L12.900 6.700h3.600zM3 6.700h5.400l1.500 2.100-1.600 2.200L7.100 9.300H3zm9.600 6.300l1.600 1.700h2.300V12l4.500 4-4.500 4v-2.700h-3.600l-1.400-2z',
  list: 'M3 5h18v2.600H3zM3 10.700h18v2.600H3zM3 16.400h18V19H3z', more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  heart: 'M12 20.500C6.500 16 3 12.700 3 8.800 3 6 5.100 4 7.700 4c1.800 0 3.400 1 4.300 2.500C12.900 5 14.500 4 16.300 4 18.900 4 21 6 21 8.800c0 3.900-3.500 7.200-9 11.700z',
  songs: 'M8 5.200L20 3v13.200a3.300 3.300 0 1 1-2.600-3.200V8l-6.800 1.300v8.900A3.300 3.300 0 1 1 8 15z',
  lists: 'M3 4.500h18v2.600H3zM3 10h10v2.600H3zM3 15.500h7v2.600H3zM18 9.500h3v2.600h-1.200v6.100a2.600 2.600 0 1 1-1.800-2.500z', plus: 'M10.700 4h2.600v6.700H20v2.600h-6.700V20h-2.600v-6.700H4v-2.600h6.700z',
  check: 'M9.500 18.600L3.300 12.400l1.900-1.900 4.300 4.300 9.300-9.300 1.900 1.900z',
  grip: 'M4 7h16v2.400H4zM4 14.600h16V17H4z',
  nope: 'M3 3.500h3.600v10H3zM8.400 3.500h8.300c.900 0 1.700.600 2 1.500l1.700 5.600c.400 1.400-.600 2.900-2.100 2.900h-4.400l.600 3.700c.200 1.500-.900 2.800-2.400 2.800l-3.700-6.700z',
  save: 'M10.700 3h2.600v9.300l3.200-3.200 1.800 1.800L12 17.200l-6.300-6.300 1.800-1.800 3.200 3.200zM4 18.600h16v2.600H4z',
  close: 'M5.500 3.600L12 10.100l6.500-6.500 1.900 1.900L13.900 12l6.500 6.500-1.900 1.900L12 13.900l-6.500 6.500-1.900-1.900L10.100 12 3.600 5.500z',
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(n) { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[n]); s.append(p); return s; }
export function btn(cls, ic, label, fn, show = false) { const b = el('button', cls); if (ic) b.append(icon(ic)); if (show) b.append(el('span', '', label)); else b.setAttribute('aria-label', label); b.onclick = fn; return b; }
export const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–:––');
export const count = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

// A list that only ever holds the rows on screen, however long it is.
export class List {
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
