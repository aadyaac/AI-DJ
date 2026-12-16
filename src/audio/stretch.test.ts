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

describe('Stretcher loops', () => {
  // A ramp makes the position easy to read back from the audio itself.
  const ramp = () => Float32Array.from({ length: SR * 4 }, (_, i) => i / (SR * 4));

  it('repeats the loop exactly without key lock', () => {
    const s = new Stretcher([ramp()]);
    s.start(SR * 0.5, 1, false);
    s.setLoop({ start: SR * 0.5, end: SR * 1 });
    const out = renderAll(s, SR * 2);
    // Every half second the audio starts over from 0.5 s.
    for (const t of [0.25, 0.75, 1.25, 1.75]) {
      const expected = (0.5 + (t % 0.5)) / 4;
      expect(out[Math.round(t * SR)]).toBeCloseTo(expected, 3);
    }
    expect(s.position / SR).toBeGreaterThanOrEqual(0.5);
    expect(s.position / SR).toBeLessThan(1);
  });

  it('keeps looping in time with key lock on and a tempo change', () => {
    // Clicks every 0.5 s; loop one second (two clicks) at 3% faster.
    const input = new Float32Array(SR * 6);
    for (let t = 0.25; t < 6; t += 0.5) {
      const at = Math.round(t * SR);
      for (let i = 0; i < 300; i++) input[at + i] = Math.exp(-i / 50) * Math.sin(i * 0.4);
    }
    const rate = 1.03;
    const s = new Stretcher([input]);
    s.start(SR * 1, rate, true);
    s.setLoop({ start: SR * 1, end: SR * 2 });
    const seconds = 4;
    const out = renderAll(s, SR * seconds);
    // Clicks keep coming every 0.5 s of track time, i.e. every 0.5/rate s.
    for (let k = 0; k < 7; k++) {
      const expected = Math.round(((0.25 + k * 0.5) / rate) * SR);
      let peak = 0;
      let where = 0;
      for (let i = expected - 600; i < expected + 600; i++) {
        if (Math.abs(out[i]) > peak) {
          peak = Math.abs(out[i]);
          where = i;
        }
      }
      expect(peak).toBeGreaterThan(0.3);
      expect(Math.abs(where - expected) / SR).toBeLessThan(0.003);
    }
  });

  it('carries on from where it is when the loop is turned off', () => {
    const s = new Stretcher([ramp()]);
    s.start(SR * 0.5, 1, false);
    s.setLoop({ start: SR * 0.5, end: SR * 1 });
    renderAll(s, SR * 1.2); // 0.5 + 1.2 wraps to 0.7
    expect(s.position / SR).toBeCloseTo(0.7, 3);
    s.setLoop(null);
    renderAll(s, SR * 1);
    expect(s.position / SR).toBeCloseTo(1.7, 3);
  });
});

describe('Stretcher stems', () => {
  it('plays stems in step with the track, on channels 2 and up', () => {
    const left = sine(220, 2);
    const s = new Stretcher([left, left]);
    // A stem that's a copy of the track, as 16-bit numbers.
    const stem = Int16Array.from(left, (v) => Math.round(v * 32767));
    s.setStems([stem, stem]);
    s.start(SR * 0.3, 1.1, true);
    const out = [0, 1, 2, 3, 4].map(() => new Float32Array(SR));
    for (let done = 0; done < SR; done += 128) s.render(out, Math.min(128, SR - done), done);
    let diff = 0;
    for (let i = 0; i < SR; i++) diff = Math.max(diff, Math.abs(out[2][i] - out[0][i]));
    expect(diff).toBeLessThan(0.001);
    // Channels with no stem are silent.
    expect(out[4].every((v) => v === 0)).toBe(true);
    // Dropping the stems silences them.
    s.setStems(null);
    for (let done = 0; done < 4096; done += 128) s.render(out, 128, done);
    expect(out[2].subarray(2048, 4096).every((v) => v === 0)).toBe(true);
  });
});
