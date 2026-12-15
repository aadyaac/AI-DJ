// Saves the library in the browser (IndexedDB), so tracks and their analysis
// are still there after a reload. Nothing is uploaded anywhere.

import { createStore, get, set, del, entries } from 'idb-keyval';
import type { Track } from '../types';

const trackStore = createStore('ai-dj', 'tracks');
const audioStore = createStore('ai-dj-audio', 'files');

export async function loadTracks(): Promise<Track[]> {
  const all = await entries<string, Track>(trackStore);
  return all.map(([, t]) => t).sort((a, b) => a.addedAt - b.addedAt);
}

export function saveTrack(track: Track): Promise<void> {
  return set(track.id, track, trackStore);
}

export function saveAudio(id: string, file: Blob): Promise<void> {
  return set(id, file, audioStore);
}

export function loadAudio(id: string): Promise<Blob | undefined> {
  return get<Blob>(id, audioStore);
}

export async function deleteTrack(id: string): Promise<void> {
  await Promise.all([del(id, trackStore), del(id, audioStore)]);
}
