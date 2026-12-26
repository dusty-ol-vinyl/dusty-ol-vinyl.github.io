// The two read-only Dropbox calls the spike needs.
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

export async function listAll(onProgress) {
  const entries = [];
  let j = await rpc('files/list_folder', { path: '', recursive: true, limit: 2000 });
  for (;;) {
    entries.push(...j.entries);
    onProgress?.(entries.length);
    if (!j.has_more) return entries;
    j = await rpc('files/list_folder/continue', { cursor: j.cursor });
  }
}

export const temporaryLink = async (id) => (await rpc('files/get_temporary_link', { path: id })).link;
