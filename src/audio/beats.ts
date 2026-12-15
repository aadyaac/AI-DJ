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
  const leaderBpm = leader.bpm * leader.rate;
  let ratio = 1;
  let best = Infinity;
  for (const m of [0.5, 1, 2]) {
    const change = Math.abs((leaderBpm * m) / follower.bpm - 1);
    if (change < best) {
      best = change;
      ratio = m;
    }
  }
  const rate = (leaderBpm * ratio) / follower.bpm;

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
