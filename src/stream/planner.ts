// Plans a set from streaming songs with Claude (through the app's server).
// Without Claude there's nothing to go on (no audio to measure), so the
// songs stay in their playlist order with a note saying why.

import type { StreamPlan, StreamPlanRequest, StreamStep, StreamTrack } from './types';
import { STATIC_SITE } from '../library/demo';

const STORAGE_KEY = 'ai-dj-stream';

export interface StreamState {
  label: string; // where the songs came from, e.g. "Spotify: Party"
  tracks: StreamTrack[];
  plan: StreamPlan | null;
}

export function streamRequest(vibe: string, minutes: number | null, tracks: StreamTrack[]): StreamPlanRequest {
  return {
    vibe,
    minutes,
    tracks: tracks.map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      seconds: t.durationMs ? Math.round(t.durationMs / 1000) : null,
    })),
  };
}

// Songs in their own order, up to the set length, when Claude can't plan.
export function unplanned(vibe: string, minutes: number | null, tracks: StreamTrack[], notice: string): StreamPlan {
  const steps: StreamStep[] = [];
  let total = 0;
  for (const t of tracks) {
    if (minutes && total >= minutes * 60) break;
    total += (t.durationMs ?? 210_000) / 1000;
    steps.push({ trackId: t.id, bpm: null, camelot: null, energy: 5, known: false, why: 'Playlist order' });
  }
  return {
    vibe,
    minutes,
    summary: 'Kept in playlist order.',
    source: 'none',
    notice,
    steps,
    createdAt: Date.now(),
  };
}

export async function makeStreamPlan(vibe: string, minutes: number | null, tracks: StreamTrack[]): Promise<StreamPlan> {
  try {
    if (STATIC_SITE) throw new Error('Claude planning runs when you run the app on your own computer.');
    const res = await fetch('/api/plan-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(streamRequest(vibe, minutes, tracks)),
    });
    const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
    if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
    const known = new Set(tracks.map((t) => t.id));
    const steps = (data.steps as StreamStep[]).filter((s) => known.has(s.trackId));
    if (!steps.length) throw new Error('Claude returned an empty plan.');
    return { vibe, minutes, summary: data.summary, source: 'claude', steps, createdAt: Date.now() };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return unplanned(
      vibe,
      minutes,
      tracks,
      `Not planned: without audio to analyse, the app needs Claude to judge these songs. ${why}`,
    );
  }
}

export function loadStream(): StreamState | null {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function saveStream(state: StreamState | null): void {
  if (state) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  else localStorage.removeItem(STORAGE_KEY);
}

// "1. Artist - Title" lines, for pasting anywhere.
export function planAsText(plan: StreamPlan, tracks: StreamTrack[]): string {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return plan.steps
    .map((s, i) => {
      const t = byId.get(s.trackId);
      return t ? `${i + 1}. ${t.artist ? `${t.artist} - ` : ''}${t.title}` : null;
    })
    .filter(Boolean)
    .join('\n');
}
