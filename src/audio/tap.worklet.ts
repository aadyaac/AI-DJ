// Runs on the audio thread, on the master output (after the limiter).
// It keeps the last CLIP_SECONDS of the mix, so a transition that just
// went wrong can be saved after the fact, and while recording it streams
// the mix out as 16-bit audio, a second at a time, for a WAV file.
// Registered in the same module as the deck player (imported from it).

import { CLIP_SECONDS, type TapCommand, type TapEvent } from './tap.shared';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

function toInt16(x: number): number {
  const s = x < -1 ? -1 : x > 1 ? 1 : x;
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

const SILENCE = new Float32Array(128);

class MixTap extends AudioWorkletProcessor {
  private readonly ring = new Int16Array(CLIP_SECONDS * sampleRate * 2);
  private write = 0; // next frame to write in the ring
  private filled = 0; // frames in the ring so far
  private recording = false;
  private chunk = new Int16Array(sampleRate * 2);
  private chunkAt = 0; // samples in `chunk`

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<TapCommand>) => {
      const c = e.data;
      if (c.type === 'record') {
        if (!c.on && this.recording) {
          this.flush();
          this.port.postMessage({ type: 'stopped' } satisfies TapEvent);
        }
        this.recording = c.on;
        this.chunkAt = 0;
      } else {
        const data = this.last(c.seconds);
        this.port.postMessage({ type: 'clip', id: c.id, data } satisfies TapEvent, [data.buffer]);
      }
    };
  }

  // The last `seconds` of the ring, oldest first.
  private last(seconds: number): Int16Array {
    const frames = this.ring.length / 2;
    const n = Math.min(this.filled, Math.round(seconds * sampleRate));
    const out = new Int16Array(n * 2);
    const start = (this.write - n + frames) % frames;
    const firstPart = Math.min(n, frames - start);
    out.set(this.ring.subarray(start * 2, (start + firstPart) * 2), 0);
    if (firstPart < n) out.set(this.ring.subarray(0, (n - firstPart) * 2), firstPart * 2);
    return out;
  }

  private flush(): void {
    if (!this.chunkAt) return;
    const data = this.chunk.slice(0, this.chunkAt);
    this.port.postMessage({ type: 'chunk', data } satisfies TapEvent, [data.buffer]);
    this.chunkAt = 0;
  }

  process(inputs: Float32Array[][]): boolean {
    // Nothing connected (or nothing playing upstream) still counts as
    // silence, so the recording keeps time.
    const input = inputs[0];
    const l = input?.[0] ?? SILENCE;
    const r = input?.[1] ?? l;
    const frames = this.ring.length / 2;
    for (let i = 0; i < l.length; i++) {
      const a = toInt16(l[i]);
      const b = toInt16(r[i]);
      this.ring[this.write * 2] = a;
      this.ring[this.write * 2 + 1] = b;
      this.write = (this.write + 1) % frames;
      if (this.recording) {
        this.chunk[this.chunkAt++] = a;
        this.chunk[this.chunkAt++] = b;
        if (this.chunkAt === this.chunk.length) this.flush();
      }
    }
    if (this.filled < frames) this.filled = Math.min(frames, this.filled + l.length);
    return true;
  }
}

registerProcessor('mix-tap', MixTap);
