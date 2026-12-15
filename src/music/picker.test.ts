import { describe, expect, it } from 'vitest';
import { rankNext, scoreNext, type Candidate } from './picker';
import type { TrackAnalysis } from '../types';

function analysis(bpm: number, camelot: string, energy: number): TrackAnalysis {
  return { bpm, bpmConfidence: 4, beats: [], key: 'A', scale: 'minor', keyStrength: 0.8, camelot, energy, loudnessDb: -8, duration: 200 };
}
const track = (id: string, bpm: number, camelot: string, energy: number): Candidate => ({
  id,
  title: id,
  analysis: analysis(bpm, camelot, energy),
});
const now = { id: 'now', analysis: analysis(124, '8A', 6), bpmNow: 124 };

describe('rankNext', () => {
  it('prefers a compatible key and tempo', () => {
    const ranked = rankNext(now, [
      track('clash', 124, '3B', 6),
      track('far', 100, '8A', 6),
      track('good', 125, '9A', 7),
    ]);
    expect(ranked.map((p) => p.id)).toEqual(['good', 'far', 'clash']);
  });

  it('prefers a small energy lift over a big jump', () => {
    const ranked = rankNext(now, [track('jump', 124, '8A', 10), track('lift', 124, '8A', 7)]);
    expect(ranked[0].id).toBe('lift');
  });

  it('skips played and excluded tracks', () => {
    const ranked = rankNext(now, [track('a', 124, '8A', 6), track('b', 124, '8A', 6), track('c', 124, '3B', 2)], {
      played: new Set(['a']),
      exclude: new Set(['b']),
    });
    expect(ranked.map((p) => p.id)).toEqual(['c']);
  });

  it('allows played tracks again once everything has been played', () => {
    const ranked = rankNext(now, [track('a', 124, '8A', 6)], { played: new Set(['a']) });
    expect(ranked.map((p) => p.id)).toEqual(['a']);
  });

  it('never suggests the track that is playing', () => {
    expect(rankNext(now, [track('now', 124, '8A', 6)])).toEqual([]);
  });

  it('counts half and double time as matching tempo', () => {
    expect(scoreNext(now, track('half', 62, '8A', 6)).tempoChange).toBeCloseTo(0);
  });

  it('explains the choice', () => {
    expect(scoreNext(now, track('x', 126.48, '9A', 7)).reason).toBe(
      'neighbouring key (8A→9A), 2.0% tempo change, energy up (6→7)',
    );
  });
});
