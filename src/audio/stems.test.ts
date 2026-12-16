import { describe, expect, it } from 'vitest';
import { splitStems } from './stems';

const SR = 44100;

// A test "song": a kick drum every half second, a 55 Hz bassline, a sung
// note (a 440 Hz tone with vibrato, in the middle) and a pad on the left only.
function song(seconds: number) {
  const n = seconds * SR;
  const parts = {
    kick: new Float32Array(n),
    bass: new Float32Array(n),
    voice: new Float32Array(n),
    pad: new Float32Array(n),
  };
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const sinceKick = t % 0.5;
    parts.kick[i] = sinceKick < 0.12 ? Math.sin(2 * Math.PI * (50 + 150 * Math.exp(-sinceKick * 40)) * sinceKick) * Math.exp(-sinceKick * 30) * 0.8 : 0;
    // White-ish hat between kicks, also percussive.
    const sinceHat = (t + 0.25) % 0.5;
    if (sinceHat < 0.03) parts.kick[i] += (Math.random() * 2 - 1) * 0.3 * Math.exp(-sinceHat * 150);
    parts.bass[i] = 0.3 * Math.sin(2 * Math.PI * 55 * t);
    parts.voice[i] = 0.2 * Math.sin(2 * Math.PI * 440 * t + 3 * Math.sin(2 * Math.PI * 5 * t));
    parts.pad[i] = 0.15 * Math.sin(2 * Math.PI * 660 * t);
  }
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const centre = parts.kick[i] + parts.bass[i] + parts.voice[i];
    left[i] = centre + parts.pad[i];
    right[i] = centre;
  }
  return { left, right, parts };
}

// How much of `part` a stem holds: the correlation of the two (1 = all of it).
function share(stem: Int16Array, part: Float32Array): number {
  let dot = 0;
  let pp = 0;
  for (let i = 0; i < part.length; i++) {
    dot += (stem[i] / 32767) * part[i];
    pp += part[i] * part[i];
  }
  return dot / pp;
}

describe('splitStems', () => {
  const { left, right, parts } = song(4);
  const stems = splitStems(left, right, SR, { lead: new Array(16).fill(0.8), leadRate: 4 });
  const [vL, vR, dL, , bL] = stems.channels;

  it('keeps the length and makes six channels', () => {
    expect(stems.channels).toHaveLength(6);
    for (const c of stems.channels) expect(c.length).toBe(left.length);
  });

  it('puts each part mostly in its own stem', () => {
    expect(share(dL, parts.kick)).toBeGreaterThan(0.5);
    expect(share(bL, parts.bass)).toBeGreaterThan(0.7);
    expect(share(vL, parts.voice)).toBeGreaterThan(0.5);
    // ...and not in the others.
    expect(share(vL, parts.bass)).toBeLessThan(0.05);
    expect(share(bL, parts.voice)).toBeLessThan(0.05);
    expect(share(dL, parts.bass)).toBeLessThan(0.3);
  });

  it('leaves sound off to one side out of the vocals', () => {
    // The pad is only on the left, so it isn't "in the middle".
    expect(share(vL, parts.pad)).toBeLessThan(0.1);
    // The right channel's vocals carry the voice as well.
    expect(share(vR, parts.voice)).toBeGreaterThan(0.5);
  });

  it('has no vocals where the analysis heard none', () => {
    const quiet = splitStems(left, right, SR, { lead: new Array(16).fill(0), leadRate: 4 });
    let energy = 0;
    for (const v of quiet.channels[0]) energy += v * v;
    expect(energy).toBe(0);
  });
});
