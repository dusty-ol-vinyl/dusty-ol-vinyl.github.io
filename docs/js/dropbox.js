// The read-only Dropbox calls the player needs.
import { accessToken, NetworkError } from './auth.js';
import { log } from './log.js';

export class ApiError extends Error {}

async function rpc(path, body) {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(attempt === 1);
    let r;
    try {
      r = await fetch(`https://api.dropboxapi.com/2/${path}`, {
        method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch { throw new NetworkError('No connection to Dropbox.'); }
    if (r.status === 401 && attempt === 0) { log('access token rejected; refreshing'); continue; }
    if (r.status === 429 || r.status >= 500) throw new NetworkError(`Dropbox is busy (${r.status}).`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(String(j.error_summary || `Dropbox error ${r.status}`));
    return j;
  }
}

// Reads the whole folder once; after that, asks only for what changed since last time.
export async function listing(before, onProgress) {
  const slim = (e) => ({ '.tag': e['.tag'], id: e.id, name: e.name, path_lower: e.path_lower, path_display: e.path_display, size: e.size });
  const read = async (items, j) => {
    let changed = 0;
    for (;;) {
      for (const e of j.entries) {
        changed++;
        if (e['.tag'] === 'deleted') {
          items.delete(e.path_lower);
          for (const k of items.keys()) if (k.startsWith(`${e.path_lower}/`)) items.delete(k);
        } else items.set(e.path_lower, slim(e));
      }
      onProgress?.(items.size);
      if (!j.has_more) return { cursor: j.cursor, entries: [...items.values()], changed };
      j = await rpc('files/list_folder/continue', { cursor: j.cursor });
    }
  };
  if (before?.cursor) {
    try { return await read(new Map(before.entries.map((e) => [e.path_lower, e])), await rpc('files/list_folder/continue', { cursor: before.cursor })); } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      log('starting the list again');
    }
  }
  return { ...await read(new Map(), await rpc('files/list_folder', { path: '', recursive: true, limit: 2000 })), changed: 1 };
}

// Files and pictures come from Dropbox's content host. The path is always a file ID, never a name.
async function content(path, arg, range, wait = 20000) {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(attempt === 1);
    let r;
    try {
      r = await fetch(`https://content.dropboxapi.com/2/${path}`, {
        method: 'POST', signal: AbortSignal.timeout(wait),
        headers: { Authorization: `Bearer ${token}`, 'Dropbox-API-Arg': JSON.stringify(arg), ...(range && { Range: range }) },
      });
    } catch { throw new NetworkError('No connection to Dropbox.'); }
    if (r.status === 401 && attempt === 0) { r.body?.cancel(); continue; }
    if (r.status === 429 || r.status >= 500) { r.body?.cancel(); throw new NetworkError(`Dropbox is busy (${r.status}).`); }
    // Never let a request for a small part turn into a whole song.
    if (!r.ok || (range && r.status !== 206)) { r.body?.cancel(); throw new ApiError(`Dropbox error ${r.status}`); }
    try { return await r.blob(); } catch { throw new NetworkError('The connection dropped.'); }
  }
}
export const readRange = async (id, at, len) => new Uint8Array(await (await content('files/download', { path: id }, `bytes=${at}-${at + len - 1}`)).arrayBuffer());
export const readWhole = (id) => content('files/download', { path: id });
// A whole song, to keep on the device: large files on a slow connection need longer.
export const readSong = (id) => content('files/download', { path: id }, null, 900e3);
export const thumbnail = (id, size = 'w960h640') => content('files/get_thumbnail_v2', { resource: { '.tag': 'path', path: id }, format: 'jpeg', size, mode: 'strict' });

export const temporaryLink = async (id) => (await rpc('files/get_temporary_link', { path: id })).link;
