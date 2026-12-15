import { describe, expect, it } from 'vitest';
import { analyzeStructure, planTransition, type Structure } from './structure';
import { PEAKS_PER_SECOND, type Peaks } from './peaks';

// Builds waveform data for a 120 BPM track (2 s per bar) from a list of
// [bars, loudness] sections. Quiet sections are also "bright" (no bass).
function fakePeaks(sections: [number, number][]): Peaks {
  const amp: number[] = [];
  const brightness: number[] = [];
  for (const [bars, level] of sections) {
    for (let i = 0; i < bars * 2 * PEAKS_PER_SECOND; i++) {
      amp.push(level);
      brightness.push(level > 0.6 ? 0.2 : 0.7);
    }
  }
  return { amp: Float32Array.from(amp), brightness: Float32Array.from(brightness), duration: amp.length / PEAKS_PER_SECOND };
}

const grid = { anchor: 0, period: 0.5 };

describe('analyzeStructure', () => {
  it('labels intro, drops, breakdown and outro', () => {
    const peaks = fakePeaks([
      [16, 0.3], // intro
      [32, 1.0], // drop
      [16, 0.35], // breakdown
      [32, 1.0], // drop
      [16, 0.3], // outro
    ]);
    const s = analyzeStructure(peaks, grid, 0);
    expect(s.bars).toBe(112);
    expect(s.sections.map((x) => [x.label, x.startBar, x.endBar])).toEqual([
      ['intro', 0, 16],
      ['drop', 16, 48],
      ['break', 48, 64],
      ['drop', 64, 96],
      ['outro', 96, 112],
    ]);
    expect(s.introBars).toBe(16);
    expect(s.outroBars).toBe(16);
  });

  it('handles a track that starts at full energy', () => {
    const s = analyzeStructure(fakePeaks([[32, 1], [8, 0.3]]), grid, 0);
    expect(s.introBars).toBe(0);
    expect(s.sections[0].label).toBe('drop');
    expect(s.outroBars).toBe(8);
  });

  it('falls back to a standard layout for a flat track', () => {
    const s = analyzeStructure(fakePeaks([[48, 0.8]]), grid, 0);
    expect(s.introBars).toBe(8);
    expect(s.outroBars).toBe(16);
  });

  it('starts bar 0 on the first beat', () => {
    const s = analyzeStructure(fakePeaks([[16, 0.5]]), { anchor: 0.25, period: 0.5 }, 0.26);
    expect(s.firstDownbeat).toBeCloseTo(0.25);
  });
});

function structure(bars: number, introBars: number, outroBars: number): Structure {
  return { firstDownbeat: 0.5, barDuration: 2, bars, intensity: [], sections: [], introBars, outroBars };
}

describe('planTransition', () => {
  it('mixes out where the outro starts, for as long as the incoming intro', () => {
    const p = planTransition(structure(112, 16, 32), structure(100, 16, 16))!;
    expect(p.mixOutBar).toBe(80);
    expect(p.mixOutTime).toBeCloseTo(0.5 + 80 * 2);
    expect(p.bars).toBe(16);
    expect(p.bassSwapBar).toBe(8);
    expect(p.incomingStart).toBe(0.5);
  });

  it('uses 16 bars before the end when there is no quiet outro', () => {
    const p = planTransition(structure(100, 16, 0), structure(100, 32, 16))!;
    expect(p.mixOutBar).toBe(80);
    expect(p.bars).toBe(16); // only 20 bars left; rounded to a phrase
  });

  it('blends for at least 8 bars even if the incoming track has no intro', () => {
    const p = planTransition(structure(112, 16, 16), structure(100, 0, 16))!;
    expect(p.bars).toBe(8);
  });

  it('caps long blends at 32 bars', () => {
    const p = planTransition(structure(200, 16, 64), structure(200, 64, 16))!;
    expect(p.bars).toBe(32);
  });
});
