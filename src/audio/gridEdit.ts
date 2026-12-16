// Fixing a track's tempo and beat grid by hand. The analysis gets most songs
// right, but sometimes reads half or double the tempo, or puts the "one" of
// the bar on the wrong beat, and then every blend with that track is off.
//
// Edits are saved with the track (and kept when the app re-analyses it), so a
// song only has to be fixed once.

import type { TrackAnalysis } from '../types';

export const BEATS_PER_BAR = 4;

export type GridEdit =
  | { type: 'bpm'; bpm: number } // set the tempo, keeping the "one" where it is
  | { type: 'scale'; factor: 0.5 | 2 } // half or double time
  | { type: 'shift'; seconds: number } // move the whole grid earlier (-) or later (+)
  | { type: 'downbeatAt'; time: number } // the "one" of a bar is here
  | { type: 'barShift'; beats: number } // move the "one" by whole beats
  | { type: 'reset' }; // back to what the analysis found

export interface GridState {
  bpm: number;
  grid: { anchor: number; period: number };
  downbeat: number;
}

function current(a: TrackAnalysis): GridState {
  const period = a.grid?.period ?? 60 / a.bpm;
  const anchor = a.grid?.anchor ?? a.beats[0] ?? 0;
  return { bpm: a.bpm, grid: { anchor, period }, downbeat: a.downbeat ?? anchor };
}

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

// A grid whose anchor is the downbeat's beat, both brought to the start of
// the track (the earliest beat and bar at or after time 0).
function normalize(period: number, downbeat: number): GridState {
  const bpm = Math.round((60 / period) * 100) / 100;
  return {
    bpm,
    grid: { anchor: mod(downbeat, period), period },
    downbeat: mod(downbeat, period * BEATS_PER_BAR),
  };
}

const MIN_BPM = 40;
const MAX_BPM = 250;

export function applyGridEdit(a: TrackAnalysis, edit: GridEdit): TrackAnalysis {
  if (edit.type === 'reset') {
    if (!a.autoGrid) return a;
    const { autoGrid: original, ...rest } = a;
    return { ...rest, bpm: original.bpm, grid: original.grid, downbeat: original.downbeat, gridEdited: false };
  }
  const now = current(a);
  const { period } = now.grid;
  // The downbeat, on the grid (the analysis can leave it a few ms off).
  const one = now.grid.anchor + Math.round((now.downbeat - now.grid.anchor) / period) * period;
  let next: GridState;
  switch (edit.type) {
    case 'bpm': {
      const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, edit.bpm));
      next = normalize(60 / bpm, one);
      break;
    }
    case 'scale': {
      const bpm = (60 / period) * edit.factor;
      if (bpm < MIN_BPM || bpm > MAX_BPM) return a;
      next = normalize(period / edit.factor, one);
      break;
    }
    case 'shift':
      next = normalize(period, one + edit.seconds);
      break;
    case 'downbeatAt':
      next = normalize(period, edit.time);
      break;
    case 'barShift':
      next = normalize(period, one + edit.beats * period);
      break;
  }
  return {
    ...a,
    bpm: next.bpm,
    grid: next.grid,
    downbeat: next.downbeat,
    gridEdited: true,
    // The analysis's own grid, kept for Reset.
    autoGrid: a.autoGrid ?? current(a),
  };
}

// The app re-analyses tracks when the analysis improves. Grid fixes made by
// hand win over the new reading.
export function keepGridEdits(old: TrackAnalysis | undefined, fresh: TrackAnalysis): TrackAnalysis {
  if (!old?.gridEdited || !old.grid) return fresh;
  return {
    ...fresh,
    bpm: old.bpm,
    grid: old.grid,
    downbeat: old.downbeat,
    gridEdited: true,
    autoGrid: { bpm: fresh.bpm, grid: fresh.grid ?? old.grid, downbeat: fresh.downbeat ?? old.downbeat ?? 0 },
  };
}

// Tap tempo: the BPM from the times (ms) the TAP button was pressed. Taps
// more than two seconds apart start over. Needs four taps.
export function tapTempo(taps: number[]): number | null {
  let start = taps.length - 1;
  while (start > 0 && taps[start] - taps[start - 1] < 2000) start--;
  const recent = taps.slice(Math.max(start, taps.length - 16));
  if (recent.length < 4) return null;
  // A straight line through the taps: steadier than averaging the gaps.
  const n = recent.length;
  const mk = (n - 1) / 2;
  const mt = recent.reduce((s, t) => s + t, 0) / n;
  let sxy = 0;
  let sxx = 0;
  recent.forEach((t, k) => {
    sxy += (k - mk) * (t - mt);
    sxx += (k - mk) ** 2;
  });
  const ms = sxy / sxx;
  if (!(ms > 0)) return null;
  return Math.round((60000 / ms) * 10) / 10;
}
