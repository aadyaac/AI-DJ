// Where a track has vocals or a lead melody: the parts that clash when two
// tracks play them at once, so blends keep them apart.
//
// How: the spectrum is split into its steady, pitched part and its drum
// hits (harmonic/percussive separation by median filtering). In the pitched
// part, singing and lead lines keep moving from note to note (and wobble
// with vibrato) in the 300-3400 Hz vocal range, while pads, chords and
// basslines mostly sit still. So the score is how much that range keeps
// changing, weighted by how much of the sound it makes up.
//
// It can't tell a singer from a synth lead, but for mixing that's fine:
// both clash with another track's vocals.
//
// Plain maths on samples, so it runs in the analysis worker and in tests.

import { fft } from './rhythm';

export const LEAD_RATE = 4; // values per second

const N = 2048;
const HOP = 1024;
const MEDIAN = 17; // frames (about 0.4 s) and bins (about 370 Hz) for the separation
const MAX_HZ = 4000;

const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));

// Median of `count` values read through `get`, using a small scratch buffer.
function median(get: (k: number) => number, count: number, scratch: Float32Array): number {
  for (let k = 0; k < count; k++) {
    // Insertion sort: count is small (17).
    const v = get(k);
    let j = k - 1;
    while (j >= 0 && scratch[j] > v) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = v;
  }
  return scratch[count >> 1];
}

// Vocal/lead activity, LEAD_RATE values per second, each 0..1 (about 0.5 and
// up: clearly singing or playing a lead line).
export function leadActivity(samples: Float32Array, sampleRate: number): number[] {
  const hz = sampleRate / N;
  const bins = Math.min(N / 2, Math.ceil(MAX_HZ / hz));
  const frames = Math.max(0, Math.floor((samples.length - N) / HOP) + 1);
  if (frames < MEDIAN) return [];

  // Magnitude spectrogram up to 4 kHz, plus each frame's total energy.
  const mag = new Float32Array(frames * bins);
  const total = new Float64Array(frames);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const s0 = f * HOP;
    for (let i = 0; i < N; i++) {
      re[i] = samples[s0 + i] * hann[i];
      im[i] = 0;
    }
    fft(re, im);
    let e = 0;
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      e += p;
      if (k < bins) mag[f * bins + k] = Math.sqrt(p);
    }
    total[f] = e;
  }

  // Harmonic part: median across time (steady tones survive, hits don't);
  // percussive part: median across frequency.
  const scratch = new Float32Array(MEDIAN);
  const half = MEDIAN >> 1;
  const lo = Math.ceil(300 / hz);
  const hi = Math.min(bins - 1, Math.floor(3400 / hz));
  const harmonic = new Float32Array(frames * bins);
  for (let f = 0; f < frames; f++) {
    for (let k = lo; k <= hi; k++) {
      const h = median((j) => mag[Math.min(frames - 1, Math.max(0, f + j - half)) * bins + k], MEDIAN, scratch);
      const p = median((j) => mag[f * bins + Math.min(bins - 1, Math.max(0, k + j - half))], MEDIAN, scratch);
      const x = mag[f * bins + k];
      // Soft mask: the share of this bin that's steady and pitched.
      harmonic[f * bins + k] = (x * h * h) / (h * h + p * p + 1e-12);
    }
  }

  // Per frame: how much the pitched vocal range changes (log scale, so
  // quiet and loud tracks score alike), times its share of the sound.
  const raw = new Float64Array(frames);
  for (let f = 1; f < frames; f++) {
    let change = 0;
    let level = 0;
    let energy = 0;
    for (let k = lo; k <= hi; k++) {
      const a = harmonic[f * bins + k];
      const b = harmonic[(f - 1) * bins + k];
      change += Math.abs(Math.log1p(a * 50) - Math.log1p(b * 50));
      level += Math.log1p(a * 50);
      energy += a * a;
    }
    const share = Math.min(1, (energy * 4) / (total[f] + 1e-12));
    raw[f] = level > 1e-6 ? (change / (hi - lo + 1)) * Math.sqrt(share) : 0;
  }

  // Average over quarter seconds.
  const perOut = sampleRate / HOP / LEAD_RATE;
  const count = Math.floor(frames / perOut);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = Math.floor(i * perOut);
    const b = Math.max(a + 1, Math.floor((i + 1) * perOut));
    let sum = 0;
    for (let f = a; f < b; f++) sum += raw[f];
    // Measured on real songs: about 0.1-0.25 without vocals (drum & bass,
    // instrumental house), 0.35-0.5 with singing.
    const v = (sum / (b - a) - 0.2) / 0.25;
    out.push(Math.round(Math.min(1, Math.max(0, v)) * 100) / 100);
  }
  return out;
}
