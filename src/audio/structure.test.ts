import { describe, expect, it } from 'vitest';
import { analyzeStructure, findPhraseStart, planTransition, vocalClash, type Structure } from './structure';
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
  return { firstDownbeat: 0.5, barDuration: 2, bars, phraseStart, intensity: [], lead: [], sections: [], introBars, outroBars };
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
    expect(p.style).toBe('echo');
    expect(p.synced).toBe(false);
    expect(p.bars).toBe(0.25);
  });

  it('caps long blends at 32 bars', () => {
    const p = planTransition(structure(200, 16, 64), structure(200, 64, 16))!;
    expect(p.bars).toBe(32);
  });
});

function withLead(s: Structure, lead: number[], intensity?: number[]): Structure {
  return { ...s, lead, intensity: intensity ?? new Array(s.bars).fill(0.8) };
}
const sing = (bars: number, from: number, to: number) => Array.from({ length: bars }, (_, i) => (i >= from && i < to ? 1 : 0));

describe('vocalClash', () => {
  it('is the share of the blend where both tracks have vocals', () => {
    expect(vocalClash([1, 1, 1, 1], 0, [1, 0, 1, 0], 0, 4)).toBeCloseTo(0.5);
    expect(vocalClash([1, 1, 1, 1], 2, [0, 0, 1, 1], 0, 2)).toBe(0);
    expect(vocalClash([], 0, [1], 0, 4)).toBe(0);
  });
});

describe('planTransition with vocals', () => {
  it('keeps the usual blend when only one track sings', () => {
    const out = withLead(structure(112, 16, 32), sing(112, 0, 112));
    const inc = withLead(structure(100, 16, 16), sing(100, 0, 0));
    const p = planTransition(out, inc)!;
    expect(p.style).toBe('long');
    expect(p.midSwap).toBe(false);
  });

  it('shortens or moves the blend so the vocals do not overlap', () => {
    // The old track sings until bar 88; the new one starts singing at bar 8.
    const out = withLead(structure(112, 16, 32), sing(112, 0, 88));
    const inc = withLead(structure(100, 16, 16), sing(100, 8, 100));
    const p = planTransition(out, inc)!;
    expect(vocalClash(out.lead, p.mixOutBar, inc.lead, 0, p.bars)).toBeLessThanOrEqual(0.12);
    expect(['long', 'short']).toContain(p.style);
  });

  it('loops a bar without vocals when the vocals would overlap anyway', () => {
    // Both sing everywhere except the old track's bars 76-77.
    const lead = sing(112, 0, 112);
    lead[76] = 0;
    lead[77] = 0;
    const out = withLead(structure(112, 16, 32), lead);
    const inc = withLead(structure(100, 16, 16), sing(100, 0, 100));
    const p = planTransition(out, inc)!;
    expect(p.style).toBe('loop');
    expect(p.loopBar).toBe(77);
    expect(p.mixOutBar).toBe(78);
  });

  it('echoes out when nothing keeps the vocals apart', () => {
    const out = withLead(structure(112, 16, 32), sing(112, 0, 112));
    const inc = withLead(structure(100, 16, 16), sing(100, 0, 100));
    const p = planTransition(out, inc)!;
    expect(p.style).toBe('echo');
    expect(p.synced).toBe(true);
  });

  it('swaps the mids sharply when a little overlap is left', () => {
    const out = withLead(structure(112, 16, 32), sing(112, 0, 82));
    const inc = withLead(structure(100, 16, 16), sing(100, 0, 0).map((_, i) => (i === 1 ? 1 : 0)));
    const p = planTransition(out, inc)!;
    expect(p.style).toBe('long');
    expect(p.midSwap).toBe(true);
  });
});

describe('planTransition into a bigger track', () => {
  it('builds up and drops on the downbeat', () => {
    const p = planTransition(structure(112, 16, 32), structure(100, 32, 16), { energyUp: true })!;
    expect(p.style).toBe('build');
    expect(p.bars).toBe(16);
    expect(p.bassSwapBar).toBe(16);
  });
  it('blends normally when the next track has no intro to build with', () => {
    const p = planTransition(structure(112, 16, 32), structure(100, 0, 16), { energyUp: true })!;
    expect(p.style).toBe('short');
  });
});
