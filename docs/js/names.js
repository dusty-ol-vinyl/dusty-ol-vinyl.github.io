// Turns Dropbox entries into tracks. Pure functions: no DOM, no network.
const AUDIO = /\.(mp3|m4a|flac|aac|wav|aiff?|m4p)$/i;

export function parseName(file) {
  const base = file.replace(/\.[^.]+$/, '').trim();
  let m;
  // "1-05 Title"
  if ((m = /^(\d{1,2})-(\d{1,3})\s+(.+)$/.exec(base))) return { disc: +m[1], track: +m[2], title: m[3] };
  // "04 - Artist - Title" or "04 - Title"
  if ((m = /^(\d{1,3})\s+-\s+(.+)$/.exec(base))) {
    const cut = m[2].indexOf(' - ');
    if (cut > 0) return { disc: null, track: +m[1], artist: m[2].slice(0, cut).trim(), title: m[2].slice(cut + 3).trim() };
    return { disc: null, track: +m[1], title: m[2] };
  }
  // "1. Title"
  if ((m = /^(\d{1,3})\.\s+(.+)$/.exec(base))) return { disc: null, track: +m[1], title: m[2] };
  // "02 Title"
  if ((m = /^(\d{1,3})\s+(.+)$/.exec(base))) return { disc: null, track: +m[1], title: m[2] };
  return { disc: null, track: null, title: base };
}

export function buildTracks(entries) {
  // Folder names come from each folder's own entry: letter case inside file paths is unreliable.
  const folders = new Map();
  for (const e of entries) if (e['.tag'] === 'folder') folders.set(e.path_lower, e.name);
  const tracks = [];
  for (const e of entries) {
    if (e['.tag'] !== 'file' || !AUDIO.test(e.name)) continue;
    const low = e.path_lower.split('/').slice(1, -1);
    const shown = (e.path_display || e.path_lower).split('/').slice(1, -1);
    const dirs = low.map((_, i) => folders.get('/' + low.slice(0, i + 1).join('/')) ?? shown[i]);
    const p = parseName(e.name);
    // "Album/Disc 2" belongs to the album above it.
    const part = dirs.length > 2 ? /^(?:cd|dis[ck])\s*(\d+)/i.exec(dirs[dirs.length - 1]) : null, deep = part ? dirs.length - 1 : dirs.length;
    const ext = e.name.split('.').pop().toLowerCase();
    tracks.push({
      id: e.id, path: e.path_lower, size: e.size, ext, protected: ext === 'm4p',
      title: p.title, disc: p.disc ?? (part ? +part[1] : null), track: p.track,
      artist: p.artist || dirs[0] || 'Unknown Artist', album: deep > 1 ? dirs[deep - 1] : '',
      top: dirs[0] || 'Unknown Artist', dir: low.join('/'), adir: low.slice(0, deep).join('/'),
    });
  }
  const c = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return tracks.sort((a, b) => c.compare(a.adir, b.adir) || (a.disc ?? 1) - (b.disc ?? 1)
    || (a.track ?? 9999) - (b.track ?? 9999) || c.compare(a.title, b.title));
}

// The best picture in each folder, in the order the listener chose.
const PICTURES = ['folder', 'cover', 'large_cover'];
export function buildCovers(entries) {
  const best = new Map();
  for (const e of entries) {
    const m = e['.tag'] === 'file' && /^(folder|cover|large_cover|artist)\.(jpe?g|png)$/i.exec(e.name); if (!m) continue;
    const dir = e.path_lower.split('/').slice(1, -1).join('/'), rank = PICTURES.indexOf(m[1].toLowerCase());
    // "artist.jpg" directly in an artist's folder is a picture of the artist, not a cover.
    if (rank < 0) { if (dir && !dir.includes('/')) best.set(`/artist/${dir}`, { id: e.id, size: e.size, rank: 0 }); continue; }
    if (!best.has(dir) || rank < best.get(dir).rank) best.set(dir, { id: e.id, size: e.size, rank });
  }
  return best;
}

// Interleaves formats so one run covers all of them, including the smallest and largest files.
export function mixedSet(tracks, want = 14) {
  const ok = tracks.filter((t) => !t.protected).sort((a, b) => a.size - b.size);
  const kinds = [
    ok.filter((t) => t.ext === 'mp3'),
    ok.filter((t) => t.ext === 'm4a' && t.size < 18e6),
    ok.filter((t) => t.ext === 'm4a' && t.size >= 18e6),
    ok.filter((t) => t.ext === 'flac'),
  ];
  const out = [];
  for (let round = 0; out.length < want && kinds.some((k) => k.length); round++) {
    // Largest first, then smallest, then from the middle.
    for (const k of kinds) if (k.length && out.length < want) out.push(k.splice(round === 0 ? k.length - 1 : round === 1 ? 0 : k.length >> 1, 1)[0]);
  }
  return out;
}
