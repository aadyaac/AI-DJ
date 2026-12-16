import { describe, expect, it } from 'vitest';
import { Stretcher } from './stretch';

const SR = 44100;

function sine(freq: number, seconds: number): Float32Array {
  return Float32Array.from({ length: Math.round(SR * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * freq * i) / SR));
}

function renderAll(s: Stretcher, samples: number, block = 128): Float32Array {
  const out = new Float32Array(samples);
  const buf = [new Float32Array(block)];
  for (let o = 0; o < samples; o += block) {
    const n = Math.min(block, samples - o);
    s.render(buf, n);
    out.set(buf[0].subarray(0, n), o);
  }
  return out;
}

// Frequency from upward zero crossings, ignoring the edges.
function frequency(x: Float32Array): number {
  const from = Math.floor(x.length * 0.2);
  const to = Math.floor(x.length * 0.8);
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1] < 0 && x[i] >= 0) {
      const t = i - 1 + -x[i - 1] / (x[i] - x[i - 1]);
      if (first < 0) first = t;
      else count++;
      last = t;
    }
  }
  return (count * SR) / (last - first);
}

describe('Stretcher', () => {
  it('plays the track unchanged at normal speed', () => {
    const input = Float32Array.from({ length: SR }, (_, i) => Math.sin(i * 0.01) * Math.cos(i * 0.0007));
    for (const keyLock of [true, false]) {
      const s = new Stretcher([input]);
      s.start(1000, 1, keyLock);
      const out = renderAll(s, 20000);
      let err = 0;
      for (let i = 0; i < out.length; i++) err = Math.max(err, Math.abs(out[i] - input[1000 + i]));
      expect(err).toBeLessThan(1e-5);
    }
  });

  it('keeps the pitch with key lock and raises it without', () => {
    const input = sine(440, 4);
    const locked = new Stretcher([input]);
    locked.start(0, 1.06, true);
    expect(frequency(renderAll(locked, SR * 3))).toBeCloseTo(440, 0);

    const vinyl = new Stretcher([input]);
    vinyl.start(0, 1.06, false);
    expect(frequency(renderAll(vinyl, SR * 3))).toBeCloseTo(440 * 1.06, 0);
  });

  it('moves through the track at the set speed', () => {
    const s = new Stretcher([sine(220, 10)]);
    s.start(0, 0.94, true);
    renderAll(s, SR * 5);
    expect(s.position / SR).toBeCloseTo(5 * 0.94, 3);
    s.setRate(1.05);
    renderAll(s, SR * 2);
    expect(s.position / SR).toBeCloseTo(5 * 0.94 + 2 * 1.05, 3);
  });

  it('keeps drum hits on time', () => {
    // A click every half second (120 BPM), played 4% faster.
    const input = new Float32Array(SR * 8);
    const hits: number[] = [];
    for (let t = 0.25; t < 8; t += 0.5) {
      const at = Math.round(t * SR);
      hits.push(at);
      for (let i = 0; i < 400; i++) input[at + i] = Math.exp(-i / 60) * Math.sin(i * 0.3);
    }
    const rate = 1.04;
    const s = new Stretcher([input]);
    s.start(0, rate, true);
    const out = renderAll(s, Math.floor((SR * 7) / rate));
    for (const at of hits) {
      const expected = at / rate;
      if (expected + 600 > out.length) break;
      let peak = 0;
      let where = 0;
      for (let i = Math.max(0, Math.floor(expected - 1500)); i < expected + 1500; i++) {
        if (Math.abs(out[i]) > peak) {
          peak = Math.abs(out[i]);
          where = i;
        }
      }
      expect(peak).toBeGreaterThan(0.3); // the hit is still there
      expect(Math.abs(where - expected) / SR).toBeLessThan(0.002); // within 2 ms
    }
  });

  it('turns key lock on and off without jumping', () => {
    const s = new Stretcher([sine(330, 6)]);
    s.start(SR, 1.03, true);
    renderAll(s, SR);
    const before = s.position;
    s.setKeyLock(false);
    expect(s.position).toBeCloseTo(before, 6);
    renderAll(s, SR);
    expect(s.position / SR).toBeCloseTo(1 + 2 * 1.03, 3);
  });

  it('says when the track has ended', () => {
    const s = new Stretcher([sine(330, 1)]);
    s.start(SR * 0.5, 1, true);
    const buf = [new Float32Array(128)];
    let playing = true;
    let blocks = 0;
    while (playing && blocks < 1000) {
      playing = s.render(buf, 128);
      blocks++;
    }
    expect(blocks).toBeGreaterThan(160);
    expect(blocks).toBeLessThan(180);
  });
});
