// Rating Auto's blends, and learning from the ratings. After each blend the
// DJ can give it a thumbs up or down (and say what was wrong); Auto then
// leans towards the kinds of blend that were liked:
//   - a style rated down more often than up is avoided when there's
//     another way to mix (e.g. no build-ups, or no long blends);
//   - "too long" / "too short" make blends shorter or longer;
//   - "vocals clashed" makes it stricter about two vocals overlapping.
// Ratings are kept in this browser (localStorage).

import type { BlendStyle } from '../audio/structure';

export type BlendProblem = 'vocals' | 'beats' | 'long' | 'short' | 'abrupt';

export const PROBLEMS: { id: BlendProblem; label: string }[] = [
  { id: 'vocals', label: 'Vocals clashed' },
  { id: 'beats', label: 'Beats were off' },
  { id: 'long', label: 'Too long' },
  { id: 'short', label: 'Too short' },
  { id: 'abrupt', label: 'Too abrupt' },
];

export interface BlendRecord {
  id: string;
  at: number; // when it finished (ms)
  from: { id: string; title: string };
  to: { id: string; title: string };
  style: BlendStyle;
  bars: number;
  stems: boolean; // vocals swapped with stems
  recordingAt?: number; // seconds into the recording, if the mix was being recorded
  rating?: 'up' | 'down';
  problems?: BlendProblem[];
}

export interface BlendPrefs {
  avoid: BlendStyle[]; // styles to use only when nothing else works
  lengthBias: number; // < 0: shorter blends, > 0: longer
  clashLimit: number; // how much vocal overlap is allowed (the default is 0.12)
}

export const DEFAULT_PREFS: BlendPrefs = { avoid: [], lengthBias: 0, clashLimit: 0.12 };

const KEY = 'ai-dj-blends';
const MAX = 500;

export function loadBlends(): BlendRecord[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveBlends(list: BlendRecord[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    // storage full: ratings just aren't kept
  }
}

// What the ratings say. Recent ratings count more than old ones (each one
// back counts 3% less), so tastes can change.
export function learnPrefs(list: BlendRecord[]): BlendPrefs {
  const rated = list.filter((b) => b.rating);
  if (!rated.length) return DEFAULT_PREFS;
  const up = new Map<BlendStyle, number>();
  const down = new Map<BlendStyle, number>();
  let longer = 0;
  let shorter = 0;
  let vocals = 0;
  let weightSum = 0;
  rated.forEach((b, i) => {
    const w = Math.pow(0.97, rated.length - 1 - i);
    weightSum += w;
    const m = b.rating === 'up' ? up : down;
    m.set(b.style, (m.get(b.style) ?? 0) + w);
    for (const p of b.problems ?? []) {
      if (p === 'long') shorter += w;
      else if (p === 'short') longer += w;
      else if (p === 'vocals') vocals += w;
      else if (p === 'abrupt' && (b.style === 'echo' || b.style === 'short')) longer += w * 0.5;
    }
  });
  const avoid: BlendStyle[] = [];
  for (const style of ['long', 'short', 'build', 'loop', 'echo'] as BlendStyle[]) {
    const u = up.get(style) ?? 0;
    const d = down.get(style) ?? 0;
    // At least two thumbs down, and clearly more down than up.
    if (d >= 1.9 && d - u >= 1.5) avoid.push(style);
  }
  // One rating nudges it; two or more change it.
  const lengthBias = Math.max(-1, Math.min(1, (longer - shorter) / Math.max(3, weightSum * 0.5)));
  const clashLimit = Math.max(0.04, 0.12 - 0.02 * vocals);
  return { avoid, lengthBias: Math.round(lengthBias * 100) / 100, clashLimit: Math.round(clashLimit * 1000) / 1000 };
}

// The prefs in words, for the screen.
export function describePrefs(p: BlendPrefs): string[] {
  const words: Record<BlendStyle, string> = {
    long: 'long blends',
    short: 'short blends',
    build: 'build-ups',
    loop: 'loop-outs',
    echo: 'echo-outs',
  };
  const out: string[] = [];
  if (p.avoid.length) out.push(`Avoids ${p.avoid.map((s) => words[s]).join(', ')} where it can`);
  if (p.lengthBias <= -0.5) out.push('Keeps blends shorter');
  else if (p.lengthBias >= 0.5) out.push('Makes blends longer');
  if (p.clashLimit < 0.12) out.push('Is stricter about vocals overlapping');
  return out;
}
