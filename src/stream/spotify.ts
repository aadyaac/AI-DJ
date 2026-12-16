// Spotify: sign in (Authorization Code with PKCE, so no client secret is
// needed and nothing passes through a server), read playlists and liked
// songs, and save a planned set as a new playlist.
//
// Setup (once): create an app at developer.spotify.com, add the redirect
// URI http://127.0.0.1:5173/ (Spotify doesn't accept "localhost"), and paste
// its Client ID into the app. A Client ID isn't a secret.
//
// Spotify has been renaming some endpoints (…/tracks to …/items, and
// creating playlists under /me). Each call tries the newer path first and
// falls back to the older one, so it works either way.

import type { StreamPlaylist, StreamTrack } from './types';

const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const SCOPES = [
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-modify-playback-state',
].join(' ');

const KEY_CLIENT = 'ai-dj-spotify-client-id';
const KEY_TOKEN = 'ai-dj-spotify-token';
const KEY_VERIFIER = 'ai-dj-spotify-verifier';
const KEY_STATE = 'ai-dj-spotify-state';

interface Token {
  access: string;
  refresh: string | null;
  expires: number; // ms since epoch
}

export class SpotifyError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export function redirectUri(): string {
  // The page's own address (the app can live in a folder, as on GitHub Pages).
  return new URL(import.meta.env.BASE_URL, location.origin).href;
}

// Spotify only accepts http redirect URIs on a loopback IP address.
export function wrongHost(): string | null {
  return location.hostname === 'localhost' ? location.href.replace('//localhost', '//127.0.0.1') : null;
}

export function clientId(): string {
  return localStorage.getItem(KEY_CLIENT) ?? import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? '';
}

export function setClientId(id: string): void {
  localStorage.setItem(KEY_CLIENT, id.trim());
}

function loadToken(): Token | null {
  try {
    return JSON.parse(localStorage.getItem(KEY_TOKEN) ?? 'null');
  } catch {
    return null;
  }
}

function saveToken(t: Token | null): void {
  if (t) localStorage.setItem(KEY_TOKEN, JSON.stringify(t));
  else localStorage.removeItem(KEY_TOKEN);
}

export function isConnected(): boolean {
  return loadToken() !== null;
}

export function disconnect(): void {
  saveToken(null);
}

function randomString(bytes: number): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function challenge(verifier: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Sends the browser to Spotify's sign-in page; it comes back with ?code=…
export async function connect(): Promise<void> {
  const id = clientId();
  if (!id) throw new SpotifyError('Add your Spotify Client ID first.');
  const verifier = randomString(64);
  const state = randomString(16);
  sessionStorage.setItem(KEY_VERIFIER, verifier);
  sessionStorage.setItem(KEY_STATE, state);
  const params = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: await challenge(verifier),
    scope: SCOPES,
    state,
  });
  location.assign(`${ACCOUNTS}/authorize?${params}`);
}

async function tokenRequest(body: Record<string, string>): Promise<Token> {
  const res = await fetch(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SpotifyError(data.error_description || data.error || `Spotify sign-in failed (${res.status}).`, res.status);
  return {
    access: data.access_token,
    refresh: data.refresh_token ?? body.refresh_token ?? null,
    expires: Date.now() + (data.expires_in - 60) * 1000,
  };
}

// On page load: finish signing in if Spotify just sent us back. Returns
// true if it did (the address is cleaned up either way).
export async function finishSignIn(): Promise<boolean> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  if (!code && !error) return false;
  const expected = sessionStorage.getItem(KEY_STATE);
  const verifier = sessionStorage.getItem(KEY_VERIFIER);
  sessionStorage.removeItem(KEY_STATE);
  sessionStorage.removeItem(KEY_VERIFIER);
  history.replaceState(null, '', url.pathname);
  if (error) throw new SpotifyError(error === 'access_denied' ? 'Spotify sign-in was cancelled.' : `Spotify sign-in failed: ${error}`);
  if (!expected || state !== expected || !verifier) throw new SpotifyError('Spotify sign-in expired. Try connecting again.');
  saveToken(
    await tokenRequest({
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: redirectUri(),
      client_id: clientId(),
      code_verifier: verifier,
    }),
  );
  return true;
}

async function accessToken(): Promise<string> {
  let t = loadToken();
  if (!t) throw new SpotifyError('Not connected to Spotify.', 401);
  if (Date.now() > t.expires) {
    if (!t.refresh) {
      saveToken(null);
      throw new SpotifyError('Your Spotify sign-in expired. Connect again.', 401);
    }
    try {
      t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: clientId() });
    } catch (e) {
      saveToken(null);
      throw e;
    }
    saveToken(t);
  }
  return t.access;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = path.startsWith('http') ? path : `${API}${path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...init.headers },
    });
    if (res.status === 429 && attempt < 3) {
      // Rate limited: wait as long as Spotify asks.
      await new Promise((r) => setTimeout(r, Number(res.headers.get('Retry-After') ?? 1) * 1000));
      continue;
    }
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) saveToken(null);
      const msg = data?.error?.message ?? `Spotify error ${res.status}`;
      throw new SpotifyError(res.status === 403 ? `Spotify refused: ${msg}` : msg, res.status);
    }
    return data as T;
  }
}

// Try the newer path, then the older one if Spotify doesn't know it.
async function apiEither<T>(paths: string[], init: RequestInit = {}): Promise<T> {
  let last: unknown;
  for (const p of paths) {
    try {
      return await api<T>(p, init);
    } catch (e) {
      last = e;
      if (!(e instanceof SpotifyError) || ![404, 405].includes(e.status)) throw e;
    }
  }
  throw last;
}

interface Page<T> {
  items: T[];
  next: string | null;
  total?: number;
}

interface SpotifyTrack {
  id: string | null;
  uri: string;
  name: string;
  type?: string;
  is_local?: boolean;
  duration_ms: number;
  artists?: { name: string }[];
  album?: { name: string };
}

function toTrack(t: SpotifyTrack | null | undefined): StreamTrack | null {
  if (!t || !t.id || t.is_local || (t.type && t.type !== 'track')) return null;
  return {
    id: t.id,
    uri: t.uri,
    title: t.name,
    artist: (t.artists ?? []).map((a) => a.name).join(', '),
    album: t.album?.name,
    durationMs: t.duration_ms,
    source: 'spotify',
  };
}

async function allPages<T>(first: Page<T>, limit: number): Promise<T[]> {
  const out = [...first.items];
  let next = first.next;
  while (next && out.length < limit) {
    const page = await api<Page<T>>(next);
    out.push(...page.items);
    next = page.next;
  }
  return out.slice(0, limit);
}

export const LIKED = 'liked';

export async function playlists(): Promise<StreamPlaylist[]> {
  const first = await api<Page<{ id: string; name: string; tracks?: { total: number }; items?: { total: number } }>>(
    '/me/playlists?limit=50',
  );
  const all = await allPages(first, 500);
  return [
    { id: LIKED, name: 'Liked Songs', count: null, source: 'spotify' as const },
    ...all.filter(Boolean).map((p) => ({
      id: p.id,
      name: p.name,
      count: p.items?.total ?? p.tracks?.total ?? null,
      source: 'spotify' as const,
    })),
  ];
}

export async function playlistTracks(id: string, limit = 500): Promise<StreamTrack[]> {
  type Item = { track?: SpotifyTrack | null; item?: SpotifyTrack | null };
  const first =
    id === LIKED
      ? await api<Page<Item>>('/me/tracks?limit=50')
      : await apiEither<Page<Item>>([`/playlists/${id}/items?limit=50`, `/playlists/${id}/tracks?limit=50`]);
  const items = await allPages(first, limit);
  const seen = new Set<string>();
  const out: StreamTrack[] = [];
  for (const it of items) {
    const t = toTrack(it.item ?? it.track);
    if (t && !seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

// Saves the set as a new private playlist and returns its web address.
export async function savePlaylist(name: string, description: string, uris: string[]): Promise<string> {
  const body = JSON.stringify({ name, description, public: false });
  let created: { id: string; external_urls?: { spotify?: string } };
  try {
    created = await api('/me/playlists', { method: 'POST', body });
  } catch (e) {
    if (!(e instanceof SpotifyError) || ![404, 405].includes(e.status)) throw e;
    const me = await api<{ id: string }>('/me');
    created = await api(`/users/${encodeURIComponent(me.id)}/playlists`, { method: 'POST', body });
  }
  for (let i = 0; i < uris.length; i += 100) {
    await apiEither(
      [`/playlists/${created.id}/items`, `/playlists/${created.id}/tracks`],
      { method: 'POST', body: JSON.stringify({ uris: uris.slice(i, i + 100) }) },
    );
  }
  return created.external_urls?.spotify ?? `https://open.spotify.com/playlist/${created.id}`;
}

// Plays the set on whatever device Spotify is open on (needs Premium).
export async function play(uris: string[]): Promise<void> {
  try {
    await api('/me/player/play', { method: 'PUT', body: JSON.stringify({ uris: uris.slice(0, 100) }) });
  } catch (e) {
    if (e instanceof SpotifyError && e.status === 404) {
      throw new SpotifyError('Open Spotify on your phone or computer first, so there is a device to play on.', 404);
    }
    if (e instanceof SpotifyError && e.status === 403) {
      throw new SpotifyError('Spotify only lets apps start playback with Premium. Use "Save to Spotify" and play the playlist there.', 403);
    }
    throw e;
  }
}
