// Beat grid and beat-matching maths. Kept free of Web Audio so it can be
// unit-tested.

export interface BeatGrid {
  anchor: number; // time of a beat, seconds (track time)
  period: number; // seconds per beat at normal speed
}

// A steady grid from the detected beat times: the period comes from the BPM
// and the anchor is the offset that best fits the detected beats.
export function beatGrid(bpm: number, beats: number[]): BeatGrid {
  const period = 60 / bpm;
  if (beats.length === 0) return { anchor: 0, period };
  // Average the detected beats' offsets within one period (circular mean),
  // so a few misplaced detections don't shift the grid.
  let x = 0;
  let y = 0;
  for (const t of beats) {
    const angle = ((t % period) / period) * 2 * Math.PI;
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  let offset = (Math.atan2(y, x) / (2 * Math.PI)) * period;
  if (offset < 0) offset += period;
  return { anchor: offset, period };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
}

// How well beats line up with a grid of this period (1 = perfectly), and
// where that grid's beats fall.
function coherence(beats: number[], period: number, harmonic: number): { score: number; anchor: number } {
  let x = 0;
  let y = 0;
  for (const t of beats) {
    const a = (t / period) * 2 * Math.PI * harmonic;
    x += Math.cos(a);
    y += Math.sin(a);
  }
  let anchor = (Math.atan2(y, x) / (2 * Math.PI)) * period;
  if (anchor < 0) anchor += period;
  return { score: Math.hypot(x, y) / beats.length, anchor };
}

export interface FittedGrid extends BeatGrid {
  spread: number; // median distance of detected beats from the grid, seconds
  onGrid: number; // share of detected beats that sit on the grid, 0..1
  // The same grid half a beat later: the beat tracker sometimes follows
  // off-beat hi-hats, so the caller picks between the two by listening for kicks.
  alternate: number;
}

// A precise steady grid. The tempo the beat tracker reports is often a few
// tenths of a BPM out, which makes two synced tracks drift apart by a
// noticeable fraction of a beat within a few bars. This searches tempos near
// the estimate for the one most detected beats line up with, then refines it
// by least squares over the beats on the grid.
export function fitGrid(beats: number[], bpm: number): FittedGrid {
  let period = 60 / bpm;
  if (beats.length < 8) {
    const g = beatGrid(bpm, beats);
    return { ...g, spread: 0, onGrid: 0, alternate: (g.anchor + period / 2) % period };
  }
  let best = { score: -1, anchor: 0, period };
  for (let b = bpm * 0.98; b <= bpm * 1.02; b += 0.002) {
    // Doubled angles, so beats tracked half a beat out still count.
    const c = coherence(beats, 60 / b, 2);
    if (c.score > best.score) best = { ...c, period: 60 / b };
  }
  period = best.period;
  const tolerance = () => Math.min(0.04, 0.1 * period);
  const onGrid = (anchor: number) =>
    beats.filter((t) => Math.abs(t - (anchor + Math.round((t - anchor) / period) * period)) < tolerance());
  const a1 = best.anchor / 2;
  const a2 = a1 + period / 2;
  let anchor = onGrid(a1).length >= onGrid(a2).length ? a1 : a2;
  for (let round = 0; round < 3; round++) {
    const pts = onGrid(anchor).map((t) => [Math.round((t - anchor) / period), t] as const);
    if (pts.length < 8) break;
    const mk = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
    const mt = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
    let sxy = 0;
    let sxx = 0;
    for (const [k, t] of pts) {
      sxy += (k - mk) * (t - mt);
      sxx += (k - mk) ** 2;
    }
    if (sxx <= 0) break;
    period = sxy / sxx;
    anchor = mt - period * mk;
  }
  anchor = ((anchor % period) + period) % period;
  const sitting = onGrid(anchor);
  const spread = median(sitting.map((t) => Math.abs(t - (anchor + Math.round((t - anchor) / period) * period))));
  return { anchor, period, spread, onGrid: sitting.length / beats.length, alternate: (anchor + period / 2) % period };
}

// Number of beats since the grid's anchor (fractional).
export function beatPosition(grid: BeatGrid, time: number): number {
  return (time - grid.anchor) / grid.period;
}

export function nearestBeatTime(grid: BeatGrid, time: number): number {
  return grid.anchor + Math.round(beatPosition(grid, time)) * grid.period;
}

function frac(x: number): number {
  return x - Math.floor(x);
}

export interface SyncResult {
  rate: number; // playback rate for the follower
  seekBy: number; // seconds to move the follower to line up its beats (0 if not needed)
  ratio: number; // follower beats per leader beat (1, 2 or 0.5)
}

// How to match `follower` to `leader`: speed it up or down so the tempos are
// equal (allowing half and double time), then nudge its position so its
// beats land on the leader's beats.
//
// If both tracks give a `downbeat` (the time of a bar's first beat) and the
// tempos match one to one, it lines up whole bars instead of single beats, so
// the two tracks' phrases start together.
export function syncTo(
  leader: { bpm: number; rate: number; grid: BeatGrid; position: number; downbeat?: number },
  follower: { bpm: number; grid: BeatGrid; position: number; downbeat?: number },
  beatsPerBar = 4,
): SyncResult {
  // Tempos from the beat grids, which are more exact than the BPM shown
  // (rounded to 0.01): even 0.01 BPM off drifts audibly over a long blend.
  const leaderBpm = (60 / leader.grid.period) * leader.rate;
  const followerBpm = 60 / follower.grid.period;
  let ratio = 1;
  let best = Infinity;
  for (const m of [0.5, 1, 2]) {
    const change = Math.abs((leaderBpm * m) / followerBpm - 1);
    if (change < best) {
      best = change;
      ratio = m;
    }
  }
  const rate = (leaderBpm * ratio) / followerBpm;

  if (ratio === 1 && leader.downbeat !== undefined && follower.downbeat !== undefined) {
    const leaderBar = frac((leader.position - leader.downbeat) / (leader.grid.period * beatsPerBar));
    const followerBar = frac((follower.position - follower.downbeat) / (follower.grid.period * beatsPerBar));
    let diff = leaderBar - followerBar;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    return { rate, seekBy: diff * follower.grid.period * beatsPerBar, ratio };
  }

  const leaderPhase = frac(beatPosition(leader.grid, leader.position) * ratio);
  const followerPhase = frac(beatPosition(follower.grid, follower.position));
  let diff = leaderPhase - followerPhase;
  if (diff > 0.5) diff -= 1;
  if (diff < -0.5) diff += 1;
  return { rate, seekBy: diff * follower.grid.period, ratio };
}
