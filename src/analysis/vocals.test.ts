import { describe, expect, it } from 'vitest';
import { LEAD_RATE, leadActivity } from './vocals';

const SR = 44100;

// A made-up song: kick, hi-hats, a held pad chord and a bassline the whole
// way, plus a "singer" (a voice-like tone with vibrato moving between notes)
// only in some seconds.
function song(singing: (t: number) => boolean, seconds = 32): Float32Array {
  const x = new Float32Array(SR * seconds);
  const notes = [220, 247, 262, 294, 330, 294, 262, 247];
  let ph = 0;
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const beat = t % 0.5;
    let v = 0.6 * Math.exp(-beat * 30) * Math.sin(2 * Math.PI * 55 * beat * (1 + 2 * Math.exp(-beat * 40)));
    const off = (t + 0.25) % 0.5;
    v += 0.08 * Math.exp(-off * 80) * noise();
    for (const f of [261.6, 329.6, 392]) v += 0.05 * Math.sin(2 * Math.PI * f * t);
    v += 0.2 * Math.sin(2 * Math.PI * (Math.floor(t / 2) % 2 ? 55 : 49) * t);
    if (singing(t)) {
      const f0 = notes[Math.floor(t * 2) % notes.length] * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t));
      ph += (2 * Math.PI * f0) / SR;
      const syllable = 0.5 - 0.5 * Math.cos(2 * Math.PI * ((t * 2) % 1));
      let voice = 0;
      for (let h = 1; h <= 12; h++) {
        const fh = f0 * h;
        const formants = Math.exp(-((fh - 700) ** 2) / 180000) + 0.6 * Math.exp(-((fh - 1200) ** 2) / 180000);
        voice += (Math.sin(h * ph) * formants) / h;
      }
      v += 0.3 * voice * syllable;
    }
    x[i] = v;
  }
  // Mastered loud, like a real release.
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh((x[i] / peak) * 2.5) * 0.95;
  return x;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const seconds = (a: number[], from: number, to: number) => a.slice(from * LEAD_RATE, to * LEAD_RATE);

describe('leadActivity', () => {
  it('finds where someone is singing', () => {
    const a = leadActivity(song((t) => t >= 8 && t < 16), SR);
    expect(a.length).toBeGreaterThan(31 * LEAD_RATE);
    // Edges excluded: the separation looks a fraction of a second either side.
    const sung = mean(seconds(a, 9, 15));
    const before = mean(seconds(a, 1, 7));
    const after = mean(seconds(a, 17, 30));
    expect(sung).toBeGreaterThan(0.5);
    expect(before).toBeLessThan(0.25);
    expect(after).toBeLessThan(0.25);
  });

  it('ignores drums, bass and a held chord', () => {
    const a = leadActivity(song(() => false), SR);
    expect(mean(a)).toBeLessThan(0.15);
  });
});
