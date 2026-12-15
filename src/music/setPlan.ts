// Set planning: an ordered list of tracks shaped to a vibe ("start chill,
// peak at midnight"). Claude plans it when it's set up (see server/plan.ts);
// otherwise `localPlan` below makes a simpler plan from keywords, so the
// feature still works offline.

import { scoreNext } from './picker';
import type { TrackAnalysis } from '../types';

export interface PlanTrack {
  id: string;
  title: string;
  analysis: TrackAnalysis;
}

export interface PlanStep {
  trackId: string;
  why: string;
  energyTarget: number; // 1..10, where the set should be at this point
}

export interface SetPlan {
  vibe: string;
  minutes: number | null;
  summary: string;
  steps: PlanStep[];
  source: 'claude' | 'local';
  notice?: string; // e.g. why it fell back to the local planner
  createdAt: number;
}

// What the planner gets for each track (also what's sent to Claude).
export interface PlanRequest {
  vibe: string;
  minutes: number | null;
  tracks: { id: string; title: string; bpm: number; camelot: string; key: string; energy: number; duration: number }[];
}

export function planRequest(vibe: string, minutes: number | null, tracks: PlanTrack[]): PlanRequest {
  return {
    vibe,
    minutes,
    tracks: tracks.map((t) => ({
      id: t.id,
      title: t.title,
      bpm: Math.round(t.analysis.bpm * 10) / 10,
      camelot: t.analysis.camelot,
      key: `${t.analysis.key} ${t.analysis.scale}`,
      energy: t.analysis.energy,
      duration: Math.round(t.analysis.duration),
    })),
  };
}

// ---------- Local planner (no AI) ----------

const LOW_WORDS = [
  'chill', 'mellow', 'relax', 'calm', 'warm', 'sunset', 'sunrise', 'dinner', 'lounge', 'background',
  'study', 'slow', 'smooth', 'deep', 'soft', 'cozy', 'cosy', 'ambient', 'downtempo', 'easy', 'low',
];
const HIGH_WORDS = [
  'peak', 'party', 'hype', 'banger', 'energ', 'rave', 'club', 'intense', 'hard', 'festival', 'wild',
  'high', 'loud', 'crazy', 'jump', 'peak-time', 'turn up', 'climax', 'big',
];
const MID_WORDS = ['groove', 'groovy', 'bounce', 'fun', 'upbeat', 'dance', 'house', 'steady'];

// The energy (1-10) the set should have at each point (0 = start, 1 = end),
// from the words in the vibe, in the order they're mentioned:
// "start chill, peak in the middle, end mellow" → low, high, low.
export function energyCurve(vibe: string): (t: number) => number {
  const text = vibe.toLowerCase();
  const marks: { at: number; level: number }[] = [];
  const find = (words: string[], level: number) => {
    for (const w of words) {
      let i = text.indexOf(w);
      while (i !== -1) {
        marks.push({ at: i, level });
        i = text.indexOf(w, i + w.length);
      }
    }
  };
  find(LOW_WORDS, 3);
  find(MID_WORDS, 6);
  find(HIGH_WORDS, 9);
  marks.sort((a, b) => a.at - b.at);
  // Merge repeats of the same level next to each other.
  const levels = marks.map((m) => m.level).filter((l, i, all) => i === 0 || all[i - 1] !== l);
  if (/\bbuild|\bramp|\bclimb|\brise/.test(text) && levels.length < 2) levels.splice(0, levels.length, 4, 9);
  if (/wind(ing)? down|cool(ing)? down|come down/.test(text) && levels[levels.length - 1] !== 3) levels.push(3);
  if (levels.length === 0) return () => 6;
  if (levels.length === 1) return () => levels[0];
  return (t) => {
    const x = Math.max(0, Math.min(1, t)) * (levels.length - 1);
    const i = Math.min(levels.length - 2, Math.floor(x));
    return levels[i] + (levels[i + 1] - levels[i]) * (x - i);
  };
}

const SECONDS_PER_MIX = 30; // overlap between tracks in a blend

// A plan without AI: follow the vibe's energy curve, then make the mixes
// between neighbours as good as possible.
export function localPlan(vibe: string, minutes: number | null, tracks: PlanTrack[]): SetPlan {
  const curve = energyCurve(vibe);
  const pool = [...tracks];
  // How many tracks fit: by length if given, else up to 20.
  const avg = pool.reduce((s, t) => s + t.analysis.duration, 0) / Math.max(1, pool.length);
  const count = Math.min(
    pool.length,
    minutes ? Math.max(1, Math.round((minutes * 60) / Math.max(60, avg - SECONDS_PER_MIX))) : 20,
  );
  const targets = Array.from({ length: count }, (_, i) => curve(count === 1 ? 0 : i / (count - 1)));

  // 1. Choose which tracks to play: for each point of the curve, the unused
  //    track closest to its energy.
  const chosen: PlanTrack[] = [];
  for (const target of targets) {
    let best = 0;
    pool.forEach((c, j) => {
      if (Math.abs(c.analysis.energy - target) < Math.abs(pool[best].analysis.energy - target)) best = j;
    });
    chosen.push(pool.splice(best, 1)[0]);
  }

  // 2. Put them in order: the lowest-energy track at the lowest point of the
  //    curve, and so on, so the set follows the shape of the vibe.
  const byEnergy = [...chosen].sort((a, b) => a.analysis.energy - b.analysis.energy);
  const slots = targets.map((t, i) => ({ t, i })).sort((a, b) => a.t - b.t || a.i - b.i);
  const order: PlanTrack[] = new Array(count);
  slots.forEach((slot, k) => (order[slot.i] = byEnergy[k]));

  // 3. Swap tracks with nearly the same energy when that makes the mixes
  //    better (key and tempo), keeping the energy shape.
  const mix = (a: PlanTrack, b: PlanTrack) =>
    scoreNext({ id: a.id, analysis: a.analysis, bpmNow: a.analysis.bpm }, b).score;
  const total = () => order.slice(1).reduce((sum, t, i) => sum + mix(order[i], t), 0);
  for (let pass = 0, improved = true; pass < 5 && improved; pass++) {
    improved = false;
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        if (Math.abs(order[i].analysis.energy - order[j].analysis.energy) > 1) continue;
        const before = total();
        [order[i], order[j]] = [order[j], order[i]];
        if (total() > before + 1e-9) improved = true;
        else [order[i], order[j]] = [order[j], order[i]];
      }
    }
  }

  const steps: PlanStep[] = order.map((t, i) => ({
    trackId: t.id,
    energyTarget: Math.round(targets[i]),
    why:
      i === 0
        ? `Opener at energy ${t.analysis.energy}`
        : `${scoreNext({ id: order[i - 1].id, analysis: order[i - 1].analysis, bpmNow: order[i - 1].analysis.bpm }, t).reason}`,
  }));
  return {
    vibe,
    minutes,
    summary: `Follows the energy in your description (${steps.map((s) => s.energyTarget).join(' → ')}), keeping each change mixable.`,
    steps,
    source: 'local',
    createdAt: Date.now(),
  };
}

// ---------- Following a plan ----------

// The next step to play: the first one after the track playing now that
// hasn't been played and isn't loaded; or, if what's playing isn't in the
// plan, the first unplayed step.
export function nextStep(
  plan: SetPlan,
  playingId: string | null,
  played: Set<string>,
  skip: Set<string> = new Set(),
): { step: PlanStep; index: number } | null {
  const at = playingId ? plan.steps.findIndex((s) => s.trackId === playingId) : -1;
  for (let i = at + 1; i < plan.steps.length; i++) {
    const s = plan.steps[i];
    if (!played.has(s.trackId) && !skip.has(s.trackId) && s.trackId !== playingId) return { step: s, index: i };
  }
  return null;
}
