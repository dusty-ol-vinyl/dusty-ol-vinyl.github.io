// Dropbox OAuth: PKCE, no redirect, code pasted by hand, offline refresh token.
import { APP_KEY } from './config.js';
import { log } from './log.js';

const TOKENS = 'vinyl.auth';
const PENDING = 'vinyl.pkce';
const SCOPES = 'files.metadata.read files.content.read';
const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';

export class NetworkError extends Error {}
export class SignInError extends Error {}

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const signedIn = () => Boolean(read(TOKENS)?.refresh);

export async function signInUrl() {
  // Reuse a recent verifier: iOS may reload the app while the Dropbox page is open.
  let p = read(PENDING);
  if (!p || Date.now() - p.at > 3600e3) {
    p = { verifier: b64url(crypto.getRandomValues(new Uint8Array(48))), at: Date.now() };
    write(PENDING, p);
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.verifier)));
  const q = new URLSearchParams({
    client_id: APP_KEY, response_type: 'code', token_access_type: 'offline',
    code_challenge: b64url(hash), code_challenge_method: 'S256', scope: SCOPES,
  });
  return `https://www.dropbox.com/oauth2/authorize?${q}`;
}

async function tokenCall(params) {
  let r;
  try {
    r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: APP_KEY, ...params }), signal: AbortSignal.timeout(20000) });
  } catch { throw new NetworkError('No connection to Dropbox.'); }
  if (r.status === 429 || r.status >= 500) throw new NetworkError(`Dropbox is busy (${r.status}).`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new SignInError(j.error_description || j.error || `Sign-in failed (${r.status}).`);
  return j;
}

export async function finishSignIn(code) {
  const p = read(PENDING);
  if (!p) throw new SignInError('Open the Dropbox sign-in again first.');
  const j = await tokenCall({ grant_type: 'authorization_code', code: code.trim(), code_verifier: p.verifier });
  if (!j.refresh_token) throw new SignInError('Dropbox did not return a long-lived sign-in.');
  if (/\.write\b/.test(j.scope || '')) throw new SignInError('This Dropbox app has write permission. Remove the write scopes, then sign in again.');
  write(TOKENS, { refresh: j.refresh_token, access: j.access_token, until: Date.now() + j.expires_in * 1000 });
  localStorage.removeItem(PENDING);
  log(`signed in; scopes: ${j.scope}`);
}

let refreshing = null;
export async function accessToken(force = false) {
  const t = read(TOKENS);
  if (!t) throw new SignInError('Not signed in.');
  if (!force && t.until - Date.now() > 300e3) return t.access;
  refreshing ??= (async () => {
    const j = await tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh });
    write(TOKENS, { ...t, access: j.access_token, until: Date.now() + j.expires_in * 1000 });
    log('access token refreshed');
    return j.access_token;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function signOut() {
  try {
    const token = await accessToken();
    await fetch('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
  } catch { /* the local copy is removed either way */ }
  localStorage.removeItem(TOKENS);
  log('signed out');
}
