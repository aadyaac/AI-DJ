// Splits a track into stems (vocals, drums, bass and everything else) in
// the browser, so a DJ can mute the vocals of one track under another, or
// play just its drums.
//
// "Quick stems" are made with plain signal processing, not a neural network:
// the spectrum is split into steady, pitched sound and drum hits (harmonic/
// percussive separation by median filtering), then
//   drums  = the hits,
//   bass   = the pitched sound below about 200 Hz,
//   vocals = the pitched sound in the voice range that sits in the middle
//            of the stereo picture, only where the analysis heard vocals or
//            a lead line,
//   other  = whatever is left (worked out by the player as track minus the
//            three, so the four always add up to the track exactly).
// It's rough: synth leads land with the vocals, and some reverb stays
// behind. For clean stems the app can use Demucs on your computer instead
// (see server/stems.ts).
//
// Plain maths on arrays, so it runs in a worker and in tests.

export const STEM_NAMES = ['vocals', 'drums', 'bass', 'other'] as const;
export type StemName = (typeof STEM_NAMES)[number];

// Stems as the player takes them: vocals, drums and bass, each left and
// right, as 16-bit samples (half the memory of floats). `other` is never
// stored.
export interface StemSet {
  kind: 'quick' | 'hq';
  sampleRate: number;
  channels: Int16Array[]; // [vocalsL, vocalsR, drumsL, drumsR, bassL, bassR]
}

const N = 2048;
const HOP = N / 4;
const BINS = N / 2 + 1;
const MEDIAN = 9; // frames (about 0.1 s) and bins (about 200 Hz) for the separation
const HALF = MEDIAN >> 1;
const SEPARATE_UP_TO = 11000; // Hz; above this the masks of the top band are used

// A radix-2 FFT with precomputed tables (this runs over a hundred thousand
// times per track).
class FFT {
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(readonly n: number) {
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
  }

  // In place. `inverse` leaves out the 1/n scaling.
  run(re: Float64Array, im: Float64Array, inverse = false): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    const sign = inverse ? -1 : 1;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step];
          const wi = sign * this.sin[k * step];
          const a = i + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

function median(values: Float32Array, scratch: Float32Array, start: number, count: number, stride: number): number {
  for (let k = 0; k < count; k++) {
    const v = values[start + k * stride];
    let j = k - 1;
    while (j >= 0 && scratch[j] > v) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = v;
  }
  return scratch[count >> 1];
}

export interface SplitOptions {
  // Vocal/lead activity from the analysis, `leadRate` values a second, 0..1.
  lead?: number[];
  leadRate?: number;
  onProgress?: (done: number) => void; // 0..1
}

// Splits a stereo (or mono) track. Returns the vocals, drums and bass.
export function splitStems(left: Float32Array, right: Float32Array, sampleRate: number, opts: SplitOptions = {}): StemSet {
  const length = left.length;
  const fft = new FFT(N);
  const hann = new Float64Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  // Hann in and out, a quarter frame apart: the windows add up to 1.5.
  const norm = 1 / 1.5;
  const frames = Math.ceil((length + N) / HOP);
  const hz = sampleRate / N;
  const K = Math.min(BINS, Math.ceil(SEPARATE_UP_TO / hz));

  // Frame f covers samples f*HOP - N .. f*HOP (so the first and last
  // samples get the full overlap).
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const load = (f: number) => {
    const s0 = f * HOP - N;
    for (let i = 0; i < N; i++) {
      const k = s0 + i;
      const w = hann[i];
      re[i] = k >= 0 && k < length ? left[k] * w : 0;
      im[i] = k >= 0 && k < length ? right[k] * w : 0;
    }
    // Both channels in one transform: left in the real part, right in the
    // imaginary part, pulled apart by symmetry below.
    fft.run(re, im);
  };
  // Spectrum bin k of left (lr, li) and right (rr, ri), from the packed transform.
  const unpack = (k: number, out: Float64Array) => {
    const j = (N - k) % N;
    out[0] = (re[k] + re[j]) / 2; // left re
    out[1] = (im[k] - im[j]) / 2; // left im
    out[2] = (im[k] + im[j]) / 2; // right re
    out[3] = (re[j] - re[k]) / 2; // right im
  };

  // Pass 1: the magnitude spectrogram up to K, for the median filters.
  const mag = new Float32Array(frames * K);
  const spec = new Float64Array(4);
  for (let f = 0; f < frames; f++) {
    load(f);
    for (let k = 0; k < K; k++) {
      unpack(k, spec);
      mag[f * K + k] = Math.sqrt(spec[0] * spec[0] + spec[1] * spec[1] + spec[2] * spec[2] + spec[3] * spec[3]);
    }
    if (opts.onProgress && f % 512 === 0) opts.onProgress((0.3 * f) / frames);
  }

  // How much of each bin can go to bass and to vocals, by frequency.
  const bassBand = new Float32Array(BINS);
  const voiceBand = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const f = k * hz;
    bassBand[k] = 1 - smoothstep(120, 260, f);
    voiceBand[k] = smoothstep(150, 300, f) * (1 - smoothstep(7000, 11000, f));
    const sum = bassBand[k] + voiceBand[k];
    if (sum > 1) {
      bassBand[k] /= sum;
      voiceBand[k] /= sum;
    }
  }

  const out = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(length));
  const vr = new Float64Array(N);
  const vi = new Float64Array(N);
  const dr = new Float64Array(N);
  const di = new Float64Array(N);
  const br = new Float64Array(N);
  const bi = new Float64Array(N);
  const hMask = new Float32Array(BINS);
  const scratch = new Float32Array(MEDIAN);
  const lead = opts.lead ?? [];
  const leadRate = opts.leadRate ?? 4;

  const addFrame = (f: number, r: Float64Array, i: Float64Array, l: Float32Array, rr: Float32Array) => {
    fft.run(r, i, true);
    const s0 = f * HOP - N;
    for (let n = 0; n < N; n++) {
      const k = s0 + n;
      if (k < 0 || k >= length) continue;
      const w = (hann[n] * norm) / N;
      l[k] += r[n] * w;
      rr[k] += i[n] * w;
    }
  };

  // Pass 2: masks, applied to each channel's spectrum, back to sound.
  for (let f = 0; f < frames; f++) {
    // Vocals only where the analysis heard singing or a lead line.
    const t = (f * HOP - N / 2) / sampleRate;
    const li = Math.floor(t * leadRate);
    const a = lead.length ? Math.max(lead[li] ?? 0, lead[li - 1] ?? 0, lead[li + 1] ?? 0) : 1;
    const voiceGate = smoothstep(0.1, 0.45, a);

    for (let k = 0; k < K; k++) {
      const f0 = Math.max(0, f - HALF);
      const f1 = Math.min(frames - 1, f + HALF);
      const h = median(mag, scratch, f0 * K + k, f1 - f0 + 1, K);
      const k0 = Math.max(0, k - HALF);
      const k1 = Math.min(K - 1, k + HALF);
      const p = median(mag, scratch, f * K + k0, k1 - k0 + 1, 1);
      hMask[k] = (h * h) / (h * h + p * p + 1e-12);
    }
    for (let k = K; k < BINS; k++) hMask[k] = hMask[K - 1];

    load(f);
    vr.fill(0);
    vi.fill(0);
    dr.fill(0);
    di.fill(0);
    br.fill(0);
    bi.fill(0);
    for (let k = 0; k < BINS; k++) {
      unpack(k, spec);
      const [lr, lim, rr, rim] = spec;
      const h = hMask[k];
      // Middle of the stereo picture: left and right alike (1) or not (0).
      const sumR = lr + rr;
      const sumI = lim + rim;
      const energy = lr * lr + lim * lim + rr * rr + rim * rim;
      // 1 in the middle, 0.5 for a sound on one side only (or two unrelated
      // sounds), down to 0 for sound out of phase; only the middle counts.
      const centre = energy > 1e-20 ? (sumR * sumR + sumI * sumI) / (2 * energy) : 0;
      const middle = Math.max(0, 2 * centre - 1);
      const mv = h * voiceBand[k] * voiceGate * middle * middle;
      const mb = h * bassBand[k];
      const md = 1 - h;
      // Pack each stem's left and right back into one complex spectrum
      // (left + i*right), mirrored so the inverse transform is real per part.
      const j = (N - k) % N;
      const put = (xr: Float64Array, xi: Float64Array, m: number) => {
        const Lr = lr * m;
        const Li = lim * m;
        const Rr = rr * m;
        const Ri = rim * m;
        // X[k] = L[k] + i R[k];  X[N-k] = conj(L[k]) + i conj(R[k])
        xr[k] = Lr - Ri;
        xi[k] = Li + Rr;
        if (j !== k) {
          xr[j] = Lr + Ri;
          xi[j] = -Li + Rr;
        }
      };
      if (mv > 0) put(vr, vi, mv);
      put(dr, di, md);
      if (mb > 0) put(br, bi, mb);
    }
    if (voiceGate > 0) addFrame(f, vr, vi, out[0], out[1]);
    addFrame(f, dr, di, out[2], out[3]);
    addFrame(f, br, bi, out[4], out[5]);
    if (opts.onProgress && f % 256 === 0) opts.onProgress(0.3 + (0.7 * f) / frames);
  }

  return { kind: 'quick', sampleRate, channels: out.map(toInt16) };
}

export function toInt16(x: Float32Array): Int16Array {
  const y = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = Math.max(-1, Math.min(1, x[i]));
    y[i] = Math.round(v * 32767);
  }
  return y;
}
