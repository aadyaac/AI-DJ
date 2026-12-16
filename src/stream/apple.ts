// Apple Music through MusicKit on the web: sign in, read library playlists,
// save a planned set as a new playlist, and play it in the browser (full
// songs need an Apple Music subscription). Needs a developer token from the
// local server (see server/appleToken.ts); without one, use a playlist file
// exported from the Music app instead.

import type { StreamPlaylist, StreamTrack } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    MusicKit?: any;
  }
}

import { STATIC_SITE } from '../library/demo';

const SCRIPT = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';

export class AppleError extends Error {}

let instance: Promise<any> | null = null;

export async function appleAvailable(): Promise<boolean> {
  if (STATIC_SITE) return false;
  const res = await fetch('/api/apple-token').catch(() => null);
  return Boolean(res?.ok);
}

function loadScript(): Promise<void> {
  if (window.MusicKit) return Promise.resolve();
  return new Promise((resolve, reject) => {
    document.addEventListener('musickitloaded', () => resolve(), { once: true });
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.dataset.webComponents = '';
    s.onerror = () => reject(new AppleError("Couldn't load Apple's MusicKit. Check your internet connection."));
    document.head.appendChild(s);
  });
}

async function music(): Promise<any> {
  instance ??= (async () => {
    if (STATIC_SITE) throw new AppleError('Apple Music sign-in needs the app running on your own computer. You can still open a playlist file exported from the Music app.');
    const res = await fetch('/api/apple-token');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new AppleError(data.error ?? 'Apple Music is not set up on this computer.');
    await loadScript();
    await window.MusicKit.configure({ developerToken: data.token, app: { name: 'AI DJ', build: '1.0' } });
    return window.MusicKit.getInstance();
  })();
  try {
    return await instance;
  } catch (e) {
    instance = null;
    throw e;
  }
}

export async function appleConnected(): Promise<boolean> {
  if (!window.MusicKit) return false;
  return (await music()).isAuthorized;
}

export async function appleConnect(): Promise<void> {
  const m = await music();
  if (!m.isAuthorized) await m.authorize();
}

export async function appleDisconnect(): Promise<void> {
  const m = await music();
  await m.unauthorize();
}

async function get(path: string, params: Record<string, unknown> = {}): Promise<any> {
  const m = await music();
  try {
    return (await m.api.music(path, params)).data;
  } catch (e: any) {
    throw new AppleError(e?.message ?? 'Apple Music request failed.');
  }
}

async function all(path: string, limit: number): Promise<any[]> {
  const out: any[] = [];
  let offset = 0;
  while (out.length < limit) {
    const page = await get(path, { limit: 100, offset });
    out.push(...(page.data ?? []));
    if (!page.next || !page.data?.length) break;
    offset += page.data.length;
  }
  return out.slice(0, limit);
}

export async function applePlaylists(): Promise<StreamPlaylist[]> {
  const items = await all('/v1/me/library/playlists', 500);
  return items.map((p) => ({ id: p.id, name: p.attributes?.name ?? 'Untitled', count: null, source: 'apple' as const }));
}

export async function applePlaylistTracks(id: string, limit = 500): Promise<StreamTrack[]> {
  const items = await all(`/v1/me/library/playlists/${id}/tracks`, limit);
  return items
    .filter((s) => s.attributes?.name)
    .map((s) => ({
      id: s.id,
      title: s.attributes.name,
      artist: s.attributes.artistName ?? '',
      album: s.attributes.albumName,
      durationMs: s.attributes.durationInMillis,
      catalogId: s.attributes.playParams?.catalogId,
      source: 'apple' as const,
    }));
}

// Saves the set as a new library playlist.
export async function appleSavePlaylist(name: string, description: string, tracks: StreamTrack[]): Promise<void> {
  const m = await music();
  const data = tracks.map((t) => ({ id: t.id, type: t.id.startsWith('i.') ? 'library-songs' : 'songs' }));
  try {
    await m.api.music('/v1/me/library/playlists', undefined, {
      fetchOptions: {
        method: 'POST',
        body: JSON.stringify({ attributes: { name, description }, relationships: { tracks: { data } } }),
      },
    });
  } catch (e: any) {
    throw new AppleError(e?.message ?? "Couldn't create the playlist in Apple Music.");
  }
}

// Plays the set in this browser tab.
export async function applePlay(tracks: StreamTrack[]): Promise<void> {
  const m = await music();
  await m.setQueue({ songs: tracks.map((t) => t.catalogId ?? t.id), startPlaying: true });
}
