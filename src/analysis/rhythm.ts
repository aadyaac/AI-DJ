// Finds where the beats and bars really are, from the audio itself:
//   - which of two grids half a beat apart has the kick drums on it (beat
//     trackers can follow off-beat hi-hats through an intro)
//   - which beat of the bar is "one": chords and bass notes change there, and
//     crashes and kicks hit hardest
// Plain maths on samples, so it runs in the analysis worker and in tests.

import type { BeatGrid } from '../audio/beats';

const FRAME = 4096;

// In-place radix-2 FFT (re, im of length FRAME).
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const window = new Float64Array(FRAME).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));

interface Frame {
  chroma: Float64Array; // 12 pitch classes, normalised
}

function analyseFrame(samples: Float32Array, start: number, sampleRate: number): Frame {
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const s0 = Math.max(0, Math.round(start));
  for (let i = 0; i < FRAME && s0 + i < samples.length; i++) re[i] = samples[s0 + i] * window[i];
  fft(re, im);
  const chroma = new Float64Array(12);
  const hz = sampleRate / FRAME;
  for (let k = 1; k < FRAME / 2; k++) {
    const f = k * hz;
    if (f > 4000) break;
    const mag = re[k] * re[k] + im[k] * im[k];
    if (f >= 55) {
      const pc = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12 + 9) % 12; // 0 = C
      chroma[pc] += Math.sqrt(mag);
    }
  }
  const norm = Math.hypot(...chroma) || 1;
  for (let i = 0; i < 12; i++) chroma[i] /= norm;
  return { chroma };
}

// Beat times of the grid within the track.
function gridBeats(grid: BeatGrid, duration: number): number[] {
  const out: number[] = [];
  for (let t = grid.anchor; t < duration - 0.1; t += grid.period) out.push(t);
  return out;
}

// Loudness of the bass (below about 150 Hz), about every 5 ms.
export interface Envelope {
  values: Float32Array;
  rate: number; // values per second
}

// With `lowpass`, only the bass; without, everything.
export function envelope(samples: Float32Array, sampleRate: number, lowpass: number | null): Envelope {
  // Two one-pole low-pass stages, then the average level per step.
  const a = lowpass ? Math.exp((-2 * Math.PI * lowpass) / sampleRate) : 0;
  const hop = Math.round(sampleRate / 200);
  const env = new Float32Array(Math.ceil(samples.length / hop));
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    y1 = (1 - a) * samples[i] + a * y1;
    y2 = (1 - a) * y1 + a * y2;
    env[(i / hop) | 0] += Math.abs(y2);
  }
  for (let i = 0; i < env.length; i++) env[i] /= hop;
  return { values: env, rate: sampleRate / hop };
}

export const bassEnvelope = (samples: Float32Array, sampleRate: number) => envelope(samples, sampleRate, 150);

// How sharply the bass jumps at a moment: the level just after it minus the
// level just before. Kicks and bass notes starting give big jumps.
function bassHit(env: Envelope, time: number): number {
  const i = Math.round(time * env.rate);
  const v = env.values;
  let after = 0;
  let before = 0;
  for (let k = 0; k < 8; k++) {
    after += v[i + k] ?? 0;
    before += v[i - 8 + k] ?? 0;
  }
  return Math.max(0, after - before) / 8;
}

// Of two grids half a beat apart, the one with the drums on it. The beat
// tracker's choice stands unless both the bass hits (kicks) and the hits
// overall (kicks and snares) are clearly stronger on the other one: some
// styles, like house, put the bass line on the off-beats.
export function chooseBeatPhase(bass: Envelope, all: Envelope, duration: number, grid: BeatGrid, alternate: number): number {
  const hitsAt = (env: Envelope, anchor: number) => {
    const times = gridBeats({ anchor, period: grid.period }, duration);
    let sum = 0;
    // The grid is accurate to a few ms; allow a little either way.
    for (const t of times) sum += Math.max(bassHit(env, t - 0.01), bassHit(env, t), bassHit(env, t + 0.01));
    return sum / Math.max(1, times.length);
  };
  const better = (env: Envelope) => hitsAt(env, alternate) > hitsAt(env, grid.anchor) * 1.1;
  return better(bass) && better(all) ? alternate : grid.anchor;
}

// The time of a downbeat ("one" of the bar). Each beat gets a score for how
// much the harmony changes there and how hard the bass hits; the beat of the
// bar (1st, 2nd, 3rd or 4th) with the highest average wins.
export function findDownbeat(
  samples: Float32Array,
  sampleRate: number,
  env: Envelope,
  grid: BeatGrid,
  beatsPerBar = 4,
): number {
  const duration = samples.length / sampleRate;
  const beats = gridBeats(grid, duration);
  if (beats.length < beatsPerBar * 4) return grid.anchor;
  const frames = beats.map((t) => analyseFrame(samples, (t + grid.period * 0.05) * sampleRate, sampleRate));
  const bass = beats.map((t) => bassHit(env, t));
  const maxBass = Math.max(1e-9, ...bass);
  const change = frames.map((f, i) => {
    if (i === 0) return 0;
    let dot = 0;
    for (let k = 0; k < 12; k++) dot += f.chroma[k] * frames[i - 1].chroma[k];
    return 1 - dot;
  });
  const maxChange = Math.max(1e-9, ...change);
  const score = new Array(beatsPerBar).fill(0);
  const count = new Array(beatsPerBar).fill(0);
  for (let i = 1; i < beats.length; i++) {
    score[i % beatsPerBar] += change[i] / maxChange + 0.3 * (bass[i] / maxBass);
    count[i % beatsPerBar]++;
  }
  let best = 0;
  for (let k = 1; k < beatsPerBar; k++) if (score[k] / count[k] > score[best] / count[best]) best = k;
  return beats[best];
}
