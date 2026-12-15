// Asks the app's server to plan a set with Claude; if Claude isn't set up
// or can't be reached, plans one locally instead.

import { localPlan, planRequest, type PlanTrack, type SetPlan } from '../music/setPlan';

const STORAGE_KEY = 'ai-dj-plan';

export async function makePlan(vibe: string, minutes: number | null, tracks: PlanTrack[]): Promise<SetPlan> {
  try {
    const res = await fetch('/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(planRequest(vibe, minutes, tracks)),
    });
    const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
    if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
    const known = new Set(tracks.map((t) => t.id));
    return {
      vibe,
      minutes,
      summary: data.summary,
      steps: (data.steps as SetPlan['steps']).filter((s) => known.has(s.trackId)),
      source: 'claude',
      createdAt: Date.now(),
    };
  } catch (error) {
    const plan = localPlan(vibe, minutes, tracks);
    plan.notice = `Planned without AI. ${error instanceof Error ? error.message : String(error)}`;
    return plan;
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
