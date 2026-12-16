// Plays decoded audio at any speed, with or without key lock.
//
// Key lock changes the tempo without changing the pitch, like "master tempo"
// on a CDJ. It uses WSOLA (waveform-similarity overlap-add): the track is cut
// into overlapping 46 ms slices, and slices are taken from the track a little
// faster or slower than they are written out. Each slice is nudged by up to
// a few ms to where it best matches the end of the previous one, so they
// join without phase cancellation. At normal speed the slices line up
// exactly and the audio comes out unchanged.
//
// Without key lock it's a plain speed change (pitch follows the tempo, like
// vinyl).
//
// Plain maths on arrays, so it runs in the audio worklet and in tests.

const FRAME = 2048; // slice length, samples
const HOP = FRAME / 2; // slices are written this far apart
const TOLERANCE = 256; // how far a slice may move to match, samples (5.8 ms at 44.1 kHz)
const STEP = 4; // compare every 4th sample when matching: plenty, and 4x faster

// Periodic Hann window: two copies half a frame apart add up to exactly 1.
const WINDOW = Float32Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));

// Samples as floats, or as 16-bit numbers (stems, to save memory).
type Samples = Float32Array | Int16Array;

export class Stretcher {
  // The track's left and right (a mono track uses its one channel twice),
  // then any stems: output channel c plays source c.
  private readonly channels: Samples[];
  private readonly scale: number[]; // what each source's numbers are multiplied by
  private readonly length: number;
  private readonly mono: Float32Array; // for matching slices

  rate = 1;
  keyLock = true;

  // Where we are: output samples written since start, and the track position
  // (in samples) that output sample `anchorOut` corresponds to.
  private outPos = 0;
  private anchorOut = 0;
  private anchorIn = 0;
  private loop: { start: number; end: number } | null = null; // samples

  // Key lock state.
  private frameStart = 0; // track sample the last slice was taken from
  private nextFrameOut = 0; // output sample the next slice starts at
  private tail: Float32Array[]; // second half of the last slice, still to be added
  private ready: Float32Array[]; // finished output, waiting to be read
  private readyCount = 0;
  private readyRead = 0;

  constructor(channels: Float32Array[]) {
    const left = channels[0] ?? new Float32Array(0);
    this.channels = [left, channels[1] ?? left];
    this.scale = [1, 1];
    this.length = left.length;
    this.mono = new Float32Array(this.length);
    for (const ch of channels) for (let i = 0; i < this.length; i++) this.mono[i] += ch[i];
    this.tail = this.channels.map(() => new Float32Array(HOP));
    this.ready = this.channels.map(() => new Float32Array(HOP));
  }

  // Stems to play alongside the track, on output channels 2 and up (16-bit,
  // the same length as the track); null to drop them. Can change while
  // playing: the stems join at the next slice.
  setStems(stems: Int16Array[] | null): void {
    this.channels.length = 2;
    this.scale.length = 2;
    this.tail.length = 2;
    this.ready.length = 2;
    for (const st of stems ?? []) {
      this.channels.push(st);
      this.scale.push(1 / 32767);
      this.tail.push(new Float32Array(HOP));
      this.ready.push(new Float32Array(HOP));
    }
  }

  get trackLength(): number {
    return this.length;
  }

  // Track position (samples) that output sample `out` should play.
  private nominal(out: number): number {
    const x = this.anchorIn + (out - this.anchorOut) * this.rate;
    // In a loop: past its end, carry on from its start.
    const l = this.loop;
    if (!l || x < l.end) return x;
    return l.start + ((x - l.start) % (l.end - l.start));
  }

  // The track position being played now, in samples.
  get position(): number {
    return this.nominal(this.outPos);
  }

  // Start playing from `position` (samples).
  start(position: number, rate: number, keyLock: boolean): void {
    this.rate = rate;
    this.keyLock = keyLock;
    this.outPos = 0;
    this.anchorOut = 0;
    this.anchorIn = position;
    this.resetSlices();
  }

  // Change speed from now on, carrying on from the current position.
  setRate(rate: number): void {
    this.anchorIn = this.position;
    this.anchorOut = this.outPos;
    this.rate = rate;
  }

  // Repeat the track between `start` and `end` (samples), from now on; null
  // to carry on past the end of the loop. With key lock on, the slices blend
  // across the loop point, so it repeats without a click.
  setLoop(loop: { start: number; end: number } | null): void {
    this.anchorIn = this.position;
    this.anchorOut = this.outPos;
    this.loop = loop && loop.end > loop.start ? { ...loop } : null;
  }

  // Move on `count` output samples without playing them (a command that
  // reached the audio thread late), then carry on cleanly from there.
  skip(count: number): void {
    this.outPos += count;
    this.anchorIn = this.position;
    this.anchorOut = this.outPos;
    if (this.keyLock) this.resetSlices();
  }

  setKeyLock(on: boolean): void {
    if (on === this.keyLock) return;
    this.anchorIn = this.position;
    this.anchorOut = this.outPos;
    this.keyLock = on;
    this.resetSlices();
  }

  get ended(): boolean {
    return this.position >= this.length;
  }

  // Fills `out` (one array per channel, `count` samples). Returns false once
  // the track has ended (the rest is silence).
  render(out: Float32Array[], count: number, offset = 0): boolean {
    if (this.keyLock) this.renderLocked(out, count, offset);
    else this.renderVarispeed(out, count, offset);
    return !this.ended;
  }

  private renderVarispeed(out: Float32Array[], count: number, offset: number): void {
    for (let i = 0; i < count; i++) {
      const p = this.nominal(this.outPos + i);
      const i0 = Math.floor(p);
      const f = p - i0;
      for (let c = 0; c < out.length; c++) {
        const ch = this.channels[c];
        if (!ch) {
          out[c][offset + i] = 0;
          continue;
        }
        const a = i0 >= 0 && i0 < ch.length ? ch[i0] : 0;
        const b = i0 + 1 >= 0 && i0 + 1 < ch.length ? ch[i0 + 1] : 0;
        out[c][offset + i] = (a + (b - a) * f) * this.scale[c];
      }
    }
    this.outPos += count;
  }

  // --- key lock ---

  // A clean start at the current position: pretend the previous slice was
  // taken from exactly HOP earlier, so the first output is the track itself,
  // with no fade-in.
  private resetSlices(): void {
    const s = Math.round(this.position);
    this.nextFrameOut = this.outPos;
    this.frameStart = s - HOP;
    for (let c = 0; c < this.tail.length; c++) {
      const ch = this.channels[c];
      const sc = this.scale[c];
      for (let i = 0; i < HOP; i++) {
        const k = s + i;
        this.tail[c][i] = k >= 0 && k < ch.length ? ch[k] * sc * WINDOW[HOP + i] : 0;
      }
    }
    this.readyCount = 0;
    this.readyRead = 0;
  }

  // Where the next slice should come from: near where the tempo says, moved
  // to where it best continues the previous slice.
  private nextSliceStart(): number {
    // Line the middle of the slice (where it counts most) up with the tempo.
    const target = Math.round(this.nominal(this.nextFrameOut + HOP) - HOP);
    const natural = this.frameStart + HOP; // what would follow the last slice seamlessly
    if (target === natural) return target; // normal speed: nothing to search
    if (natural < 0 || natural + HOP > this.length) return target;
    const m = this.mono;
    let best = target;
    let bestScore = 0; // a slice has to match better than nothing to move
    // Try on time first, then further and further away, so in silence or
    // a tie the slice stays on time.
    for (let k = 1; k <= 2 * TOLERANCE; k++) {
      const d = k & 1 ? (k + 1) >> 1 : -(k >> 1);
      const s = target + d;
      if (s < 0 || s + HOP > this.length) continue;
      let dot = 0;
      let energy = 1e-9;
      for (let i = 0; i < HOP; i += STEP) {
        const v = m[s + i];
        dot += v * m[natural + i];
        energy += v * v;
      }
      // Slightly prefer staying on time.
      const score = (dot / Math.sqrt(energy)) * (1 - (0.1 * Math.abs(d)) / TOLERANCE);
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    // The on-time slice itself.
    let dot0 = 0;
    let energy0 = 1e-9;
    if (target >= 0 && target + HOP <= this.length) {
      for (let i = 0; i < HOP; i += STEP) {
        const v = m[target + i];
        dot0 += v * m[natural + i];
        energy0 += v * v;
      }
    }
    return dot0 / Math.sqrt(energy0) >= bestScore ? target : best;
  }

  // Makes the next HOP finished samples.
  private makeSlice(): void {
    const s = this.nextSliceStart();
    for (let c = 0; c < this.ready.length; c++) {
      const ch = this.channels[c];
      const sc = this.scale[c];
      const len = ch.length;
      const ready = this.ready[c];
      const tail = this.tail[c];
      for (let i = 0; i < HOP; i++) {
        const k = s + i;
        const v = k >= 0 && k < len ? ch[k] * sc : 0;
        ready[i] = tail[i] + v * WINDOW[i];
      }
      for (let i = 0; i < HOP; i++) {
        const k = s + HOP + i;
        tail[i] = k >= 0 && k < len ? ch[k] * sc * WINDOW[HOP + i] : 0;
      }
    }
    this.frameStart = s;
    this.nextFrameOut += HOP;
    this.readyCount = HOP;
    this.readyRead = 0;
  }

  private renderLocked(out: Float32Array[], count: number, offset: number): void {
    let written = 0;
    while (written < count) {
      if (this.readyRead >= this.readyCount) this.makeSlice();
      const n = Math.min(count - written, this.readyCount - this.readyRead);
      for (let c = 0; c < out.length; c++) {
        const src = this.ready[c];
        if (src) out[c].set(src.subarray(this.readyRead, this.readyRead + n), offset + written);
        else out[c].fill(0, offset + written, offset + written + n);
      }
      this.readyRead += n;
      written += n;
    }
    this.outPos += count;
  }
}
