// Asks the app's server to plan a set with Claude; if Claude isn't set up
// or can't be reached, plans one locally instead.

import {
  adaptLocal,
  localPlan,
  mergeAdapted,
  planRequest,
  trackInfo,
  type PlanRequest,
  type PlanStep,
  type PlanTrack,
  type SetPlan,
} from '../music/setPlan';

import { STATIC_NOTE, STATIC_SITE } from './demo';

const STORAGE_KEY = 'ai-dj-plan';

async function askServer(request: PlanRequest): Promise<{ summary: string; steps: PlanStep[] }> {
  if (STATIC_SITE) throw new Error(STATIC_NOTE);
  const res = await fetch('/api/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  const known = new Set(request.tracks.map((t) => t.id));
  return { summary: data.summary, steps: (data.steps as PlanStep[]).filter((s) => known.has(s.trackId)) };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function makePlan(vibe: string, minutes: number | null, tracks: PlanTrack[]): Promise<SetPlan> {
  try {
    const { summary, steps } = await askServer(planRequest(vibe, minutes, tracks));
    return { vibe, minutes, summary, steps, source: 'claude', createdAt: Date.now() };
  } catch (error) {
    const plan = localPlan(vibe, minutes, tracks);
    plan.notice = `Planned without AI. ${reason(error)}`;
    return plan;
  }
}

export interface SetNow {
  playedIds: string[]; // in the order they played (includes the track playing now)
  nowPlaying: PlanTrack | null;
  secondsLeft: number; // of the track playing now
  minutesLeft: number | null; // of the whole set, if it has a length
  available: PlanTrack[]; // tracks that haven't played
  energyOf: (id: string) => number;
  titleOf: (id: string) => string;
}

// Re-plan the rest of the set after the DJ asks for a change.
export async function adaptPlan(plan: SetPlan, feedback: string, now: SetNow): Promise<SetPlan> {
  const played = now.playedIds;
  try {
    const update = await askServer({
      vibe: plan.vibe,
      minutes: plan.minutes,
      tracks: now.available.map(trackInfo),
      adapt: {
        feedback,
        played: played.filter((id) => id !== now.nowPlaying?.id).map(now.titleOf),
        nowPlaying: now.nowPlaying ? { ...trackInfo(now.nowPlaying), secondsLeft: Math.round(now.secondsLeft) } : null,
        minutesLeft: now.minutesLeft,
      },
    });
    return mergeAdapted(plan, played, update, feedback, 'claude', now.energyOf);
  } catch (error) {
    const update = adaptLocal(plan, feedback, now.available, now.nowPlaying, now.minutesLeft);
    return mergeAdapted(plan, played, update, feedback, 'local', now.energyOf, `Updated without AI. ${reason(error)}`);
  }
}

export function loadSavedPlan(): SetPlan | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SetPlan) : null;
  } catch {
    return null;
  }
}

export function savePlan(plan: SetPlan | null): void {
  if (plan) localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
  else localStorage.removeItem(STORAGE_KEY);
}
