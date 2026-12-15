import { describe, expect, it } from 'vitest';
import { analyzeStructure, findPhraseStart, planTransition, type Structure } from './structure';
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

  it('gives a flat track no intro or outro', () => {
    const s = analyzeStructure(fakePeaks([[48, 0.8]]), grid, 0);
    expect(s.introBars).toBe(0);
    expect(s.outroBars).toBe(0);
  });

  it('starts bar 0 on the earliest downbeat', () => {
    const g = { anchor: 0.25, period: 0.5 };
    expect(analyzeStructure(fakePeaks([[16, 0.5]]), g, 0.26).firstDownbeat).toBeCloseTo(0.25);
    // A downbeat found later in the track still counts back to the first bar.
    expect(analyzeStructure(fakePeaks([[16, 0.5]]), g, 0.25 + 2 * 5 + 0.01).firstDownbeat).toBeCloseTo(0.25);
    // One found a few ms before the end of the first bar means bar 0 starts right at 0.
    expect(analyzeStructure(fakePeaks([[16, 0.5]]), { anchor: 0.497, period: 0.5 }, 1.997).firstDownbeat).toBeCloseTo(-0.003);
  });

  it('finds phrases that start after a lead-in', () => {
    // 4 quiet bars, then 8-bar phrases alternating loud and quiet.
    const peaks = fakePeaks([[4, 0.3], [8, 1], [8, 0.4], [8, 1], [8, 0.4], [8, 1], [8, 0.3]]);
    const s = analyzeStructure(peaks, grid, 0);
    expect(s.phraseStart).toBe(4);
    expect(s.sections[0]).toEqual({ label: 'intro', startBar: 0, endBar: 4 });
    expect(s.sections[1].startBar).toBe(4);
  });

  it('keeps phrases on bar 0 when nothing says otherwise', () => {
    expect(findPhraseStart(new Array(64).fill(0.5))).toBe(0);
  });
});

function structure(bars: number, introBars: number, outroBars: number, phraseStart = 0): Structure {
  return { firstDownbeat: 0.5, barDuration: 2, bars, phraseStart, intensity: [], sections: [], introBars, outroBars };
}

describe('planTransition', () => {
  it('mixes out where the outro starts, for as long as the incoming intro', () => {
    const p = planTransition(structure(112, 16, 32), structure(100, 16, 16))!;
    expect(p.mixOutBar).toBe(80);
    expect(p.mixOutTime).toBeCloseTo(0.5 + 80 * 2);
    expect(p.bars).toBe(16);
    expect(p.bassSwapBar).toBe(8);
    expect(p.incomingStart).toBe(0.5);
    expect(p.style).toBe('long');
  });

  it('starts the incoming track on its first full phrase', () => {
    const p = planTransition(structure(112, 16, 32), structure(100, 16, 16, 4))!;
    expect(p.incomingStart).toBe(0.5 + 4 * 2);
  });

  it('does a short blend near the end when the old track has no outro', () => {
    const p = planTransition(structure(100, 16, 0), structure(100, 32, 16))!;
    expect(p.style).toBe('short');
    expect(p.bars).toBe(8);
    expect(p.mixOutBar).toBe(80); // leaves room for the blend and a phrase to spare
  });

  it('keeps it to 4 bars when neither track has a quiet end', () => {
    const p = planTransition(structure(100, 0, 0, 2), structure(100, 0, 0))!;
    expect(p.style).toBe('short');
    expect(p.bars).toBe(4);
    expect((p.mixOutBar - 2) % 8).toBe(0); // on one of the outgoing track's phrases
  });

  it('blends for 8 bars into a track with no intro', () => {
    const p = planTransition(structure(112, 16, 16), structure(100, 0, 16))!;
    expect(p.style).toBe('short');
    expect(p.bars).toBe(8);
  });

  it('cuts when asked to', () => {
    const p = planTransition(structure(112, 16, 16), structure(100, 16, 16), { cut: true })!;
    expect(p.style).toBe('cut');
    expect(p.bars).toBe(1);
  });

  it('caps long blends at 32 bars', () => {
    const p = planTransition(structure(200, 16, 64), structure(200, 64, 16))!;
    expect(p.bars).toBe(32);
  });
});
