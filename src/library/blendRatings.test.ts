import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, describePrefs, learnPrefs, type BlendRecord } from './blendRatings';
import { analyzeStructure, planTransition } from '../audio/structure';
import { PEAKS_PER_SECOND, type Peaks } from '../audio/peaks';
import type { BlendStyle } from '../audio/structure';

let n = 0;
function blend(style: BlendStyle, rating?: 'up' | 'down', problems?: BlendRecord['problems']): BlendRecord {
  n++;
  return { id: String(n), at: n, from: { id: 'a', title: 'A' }, to: { id: 'b', title: 'B' }, style, bars: 16, stems: false, rating, problems };
}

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
// Both with long quiet ends: normally a long blend.
const dj = () => analyzeStructure(fakePeaks([[16, 0.3], [64, 1], [32, 0.3]]), grid, 0);

describe('learnPrefs', () => {
  it('starts with no preferences', () => {
    expect(learnPrefs([])).toEqual(DEFAULT_PREFS);
    expect(learnPrefs([blend('long'), blend('echo')])).toEqual(DEFAULT_PREFS);
    expect(describePrefs(DEFAULT_PREFS)).toEqual([]);
  });

  it('avoids a style after two clear thumbs down', () => {
    expect(learnPrefs([blend('build', 'down')]).avoid).toEqual([]);
    expect(learnPrefs([blend('build', 'down'), blend('build', 'down')]).avoid).toEqual(['build']);
    // Liked as often as not: kept.
    expect(learnPrefs([blend('build', 'down'), blend('build', 'up'), blend('build', 'down')]).avoid).toEqual([]);
  });

  it('learns lengths and vocals from what was wrong', () => {
    const p = learnPrefs([blend('long', 'down', ['long']), blend('long', 'down', ['long', 'vocals']), blend('short', 'up')]);
    expect(p.lengthBias).toBeLessThanOrEqual(-0.5);
    expect(p.clashLimit).toBeLessThan(0.12);
    expect(describePrefs(p)).toEqual(['Avoids long blends where it can', 'Keeps blends shorter', 'Is stricter about vocals overlapping']);
    const q = learnPrefs([blend('short', 'down', ['short']), blend('short', 'down', ['short'])]);
    expect(q.lengthBias).toBeGreaterThanOrEqual(0.5);
  });
});

describe('planTransition with learned preferences', () => {
  it('follows the ratings', () => {
    expect(planTransition(dj(), dj())!.style).toBe('long');
    const shorter = planTransition(dj(), dj(), { prefs: { ...DEFAULT_PREFS, avoid: ['long'] } })!;
    expect(shorter.style).toBe('short');
    expect(shorter.why).toContain('rated');
    const halved = planTransition(dj(), dj(), { prefs: { ...DEFAULT_PREFS, lengthBias: -1 } })!;
    expect(halved.bars).toBe(planTransition(dj(), dj())!.bars / 2);
  });

  it('skips build-ups the DJ rated down', () => {
    expect(planTransition(dj(), dj(), { energyUp: true })!.style).toBe('build');
    expect(planTransition(dj(), dj(), { energyUp: true, prefs: { ...DEFAULT_PREFS, avoid: ['build'] } })!.style).toBe('long');
  });
});
