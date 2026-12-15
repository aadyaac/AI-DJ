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
  // Changes asked for mid-set, oldest first.
  adjustments?: { at: number; feedback: string }[];
}

export interface TrackInfo {
  id: string;
  title: string;
  bpm: number;
  camelot: string;
  key: string;
  energy: number;
  duration: number;
}

// Mid-set changes: where the set is now and what the DJ wants.
export interface AdaptContext {
  feedback: string;
  played: string[]; // titles, in the order they played
  nowPlaying: (TrackInfo & { secondsLeft: number }) | null;
  minutesLeft: number | null;
}

// What the planner gets (also what's sent to Claude). When adapting,
// `tracks` holds only the tracks still available.
export interface PlanRequest {
  vibe: string;
  minutes: number | null;
  tracks: TrackInfo[];
  adapt?: AdaptContext;
}

export function trackInfo(t: PlanTrack): TrackInfo {
  return {
    id: t.id,
    title: t.title,
    bpm: Math.round(t.analysis.bpm * 10) / 10,
    camelot: t.analysis.camelot,
    key: `${t.analysis.key} ${t.analysis.scale}`,
    energy: t.analysis.energy,
    duration: Math.round(t.analysis.duration),
  };
}

export function planRequest(vibe: string, minutes: number | null, tracks: PlanTrack[]): PlanRequest {
  return { vibe, minutes, tracks: tracks.map(trackInfo) };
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
export interface LocalPlanOptions {
  curve?: (t: number) => number; // energy shape to follow, instead of reading it from `vibe`
  startEnergy?: number; // where the set is now: ease from here into the curve
  after?: PlanTrack | null; // the track playing now, so the first change mixes from it
}

export function localPlan(vibe: string, minutes: number | null, tracks: PlanTrack[], options: LocalPlanOptions = {}): SetPlan {
  const shape = options.curve ?? energyCurve(vibe);
  const start = options.startEnergy;
  // Starting mid-set: move from the current energy to the new shape over
  // two tracks rather than jumping.
  const curve = (t: number, i: number) => (start === undefined ? shape(t) : start + (shape(t) - start) * Math.min(1, (i + 1) / 2));
  const pool = [...tracks];
  // How many tracks fit: by length if given, else up to 20.
  const avg = pool.reduce((s, t) => s + t.analysis.duration, 0) / Math.max(1, pool.length);
  const count = Math.min(
    pool.length,
    minutes ? Math.max(1, Math.round((minutes * 60) / Math.max(60, avg - SECONDS_PER_MIX))) : 20,
  );
  const targets = Array.from({ length: count }, (_, i) => curve(count === 1 ? 0 : i / (count - 1), i));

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
  const total = () =>
    order.slice(1).reduce((sum, t, i) => sum + mix(order[i], t), options.after && count ? mix(options.after, order[0]) : 0);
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
    why: (() => {
      const prev = i === 0 ? (options.after ?? null) : order[i - 1];
      return prev
        ? scoreNext({ id: prev.id, analysis: prev.analysis, bpmNow: prev.analysis.bpm }, t).reason
        : `Opener at energy ${t.analysis.energy}`;
    })(),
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

// ---------- Adapting mid-set ----------

// Quick changes a DJ can ask for mid-set, with the words sent to the planner.
export const QUICK_CHANGES: { label: string; feedback: string }[] = [
  { label: 'More energy', feedback: 'The crowd wants more energy: build it up.' },
  { label: 'Bring it down', feedback: 'Too intense right now: bring the energy down for a while.' },
  { label: 'Keep this vibe', feedback: 'This is working: keep the energy where it is now.' },
  { label: 'Change it up', feedback: 'It is getting samey: change the sound or key while keeping people dancing.' },
  { label: 'Wrap up soon', feedback: 'About 15 minutes left: head towards a satisfying ending.' },
];

// The energy level a mid-set request is asking for, relative to where the
// set is now, or null if it doesn't say.
export function requestedEnergy(feedback: string, current: number): number | null {
  const text = feedback.toLowerCase();
  const clamp = (e: number) => Math.max(1, Math.min(10, e));
  if (/\b(keep|stay|same|working|hold)\b/.test(text)) return current;
  if (/\b(more|up|higher|harder|build|hype|bigger|faster)\b/.test(text)) return clamp(current + 3);
  if (/\b(down|less|lower|softer|calmer|chill|mellow|slower|intense)\b/.test(text)) return clamp(current - 3);
  return null;
}

// Minutes asked for in the request, e.g. "30 minutes left" or "an hour".
export function requestedMinutes(feedback: string): number | null {
  const text = feedback.toLowerCase();
  const m = /(\d+)\s*(?:min|minutes?)\b/.exec(text);
  if (m) return Number(m[1]);
  const h = /(\d+(?:\.\d+)?)\s*(?:h|hours?)\b/.exec(text);
  if (h) return Math.round(Number(h[1]) * 60);
  if (/\ban hour\b/.test(text)) return 60;
  return null;
}

// The offline version of a mid-set change: plan the remaining tracks from
// the energy now towards what was asked for.
export function adaptLocal(
  plan: SetPlan,
  feedback: string,
  remaining: PlanTrack[],
  nowPlaying: PlanTrack | null,
  minutesLeft: number | null,
): { summary: string; steps: PlanStep[] } {
  const current = nowPlaying?.analysis.energy ?? 5;
  const level = requestedEnergy(feedback, current);
  const minutes = requestedMinutes(feedback) ?? minutesLeft;
  const wrapUp = /wrap|ending|end soon|last (song|track)|finish/.test(feedback.toLowerCase());
  let curve: (t: number) => number;
  let described: string;
  if (wrapUp) {
    // Finish strong, then ease off on the last track.
    curve = (t) => (t < 0.7 ? Math.max(current, 7) : 5);
    described = 'heading to a strong finish';
  } else if (level !== null) {
    curve = () => level;
    described = level > current ? `raising the energy towards ${level}` : level < current ? `bringing the energy down towards ${level}` : `holding the energy around ${level}`;
  } else {
    const words = energyCurve(feedback);
    const hasWords = words(0) !== 6 || words(1) !== 6;
    curve = hasWords ? words : energyCurve(plan.vibe);
    described = hasWords ? 'following the energy you described' : 'continuing the original vibe';
  }
  // Asked to go up or down: leave out tracks that go the other way, as long
  // as a few others are left.
  let pool = remaining;
  if (level !== null && level !== current) {
    const fits = remaining.filter((t) => (level > current ? t.analysis.energy >= current : t.analysis.energy <= current));
    if (fits.length >= 2) pool = fits;
  }
  const next = localPlan(plan.vibe, minutes !== null ? Math.max(3, minutes) : null, pool, {
    curve,
    startEnergy: current,
    after: nowPlaying,
  });
  return { summary: `Updated mid-set: ${described}.`, steps: next.steps };
}

// The new plan after a mid-set change: what has played stays as it was (in
// the order it played), then the newly planned rest of the set.
export function mergeAdapted(
  plan: SetPlan,
  playedIds: string[],
  update: { summary: string; steps: PlanStep[] },
  feedback: string,
  source: SetPlan['source'],
  energyOf: (id: string) => number,
  notice?: string,
): SetPlan {
  const kept: PlanStep[] = playedIds.map(
    (id) => plan.steps.find((s) => s.trackId === id) ?? { trackId: id, why: 'Played (not in the plan)', energyTarget: energyOf(id) },
  );
  const keptIds = new Set(playedIds);
  return {
    ...plan,
    summary: update.summary,
    steps: [...kept, ...update.steps.filter((s) => !keptIds.has(s.trackId))],
    source,
    notice,
    adjustments: [...(plan.adjustments ?? []), { at: Date.now(), feedback }],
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
