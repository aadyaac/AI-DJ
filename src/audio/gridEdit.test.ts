import { describe, expect, it } from 'vitest';
import { applyGridEdit, keepGridEdits, tapTempo } from './gridEdit';
import type { TrackAnalysis } from '../types';

function track(bpm = 120, anchor = 0.1, downbeat = 0.6): TrackAnalysis {
  return {
    bpm,
    bpmConfidence: 4,
    beats: [],
    key: 'A',
    scale: 'minor',
    keyStrength: 0.8,
    camelot: '8A',
    energy: 6,
    loudnessDb: -12,
    duration: 200,
    grid: { anchor, period: 60 / bpm },
    downbeat,
  };
}

describe('applyGridEdit', () => {
  it('doubles and halves the tempo, keeping the downbeat', () => {
    const a = track(64, 0.1, 1.0375); // half-time reading of a 128 BPM track (downbeat on its grid)
    const d = applyGridEdit(a, { type: 'scale', factor: 2 });
    expect(d.bpm).toBe(128);
    expect(d.grid!.period).toBeCloseTo(60 / 128, 9);
    // The "one" stays on the same beat (moved to the first bar of the track).
    const bar = (60 / 128) * 4;
    expect(Math.abs(((1.0375 - d.downbeat!) / bar) % 1)).toBeLessThan(1e-9);
    expect(d.gridEdited).toBe(true);
    expect(d.autoGrid!.bpm).toBe(64);
    const h = applyGridEdit(d, { type: 'scale', factor: 0.5 });
    expect(h.bpm).toBe(64);
    // Reset remembers the very first reading, not the previous edit.
    expect(h.autoGrid!.bpm).toBe(64);
  });

  it('moves the grid by milliseconds', () => {
    const a = applyGridEdit(track(), { type: 'shift', seconds: 0.01 });
    expect(a.grid!.anchor).toBeCloseTo(0.11, 9);
    expect(a.downbeat).toBeCloseTo(0.11 + 0.5, 9); // same bar position, ahead by 10 ms
    const back = applyGridEdit(a, { type: 'shift', seconds: -0.2 });
    // Never negative: wraps to the previous beat at the start of the track.
    expect(back.grid!.anchor).toBeGreaterThanOrEqual(0);
    expect(back.grid!.anchor).toBeCloseTo(0.11 - 0.2 + 0.5, 9);
  });

  it('puts the one of the bar where the DJ says', () => {
    const a = applyGridEdit(track(), { type: 'downbeatAt', time: 10.27 });
    const bar = 2; // 4 beats at 120 BPM
    expect(a.downbeat).toBeCloseTo(10.27 % bar, 9);
    expect(a.grid!.anchor).toBeCloseTo(10.27 % 0.5, 9);
    // One beat later.
    const b = applyGridEdit(a, { type: 'barShift', beats: 1 });
    expect(b.downbeat).toBeCloseTo((10.27 % bar) + 0.5, 9);
    expect(b.grid!.anchor).toBeCloseTo(a.grid!.anchor, 9);
  });

  it('sets an exact tempo and resets to the analysis', () => {
    const a = applyGridEdit(track(), { type: 'bpm', bpm: 124.5 });
    expect(a.bpm).toBe(124.5);
    expect(a.grid!.period).toBeCloseTo(60 / 124.5, 9);
    const r = applyGridEdit(a, { type: 'reset' });
    expect(r.bpm).toBe(120);
    expect(r.grid).toEqual({ anchor: 0.1, period: 0.5 });
    expect(r.gridEdited).toBe(false);
    expect(r.autoGrid).toBeUndefined();
  });

  it('refuses silly tempos', () => {
    const a = track(200);
    expect(applyGridEdit(a, { type: 'scale', factor: 2 })).toBe(a);
  });
});

describe('keepGridEdits', () => {
  it('keeps a hand-fixed grid over a new analysis', () => {
    const fixed = applyGridEdit(track(64), { type: 'scale', factor: 2 });
    const fresh = { ...track(64), version: 9, lead: [0.5] };
    const kept = keepGridEdits(fixed, fresh);
    expect(kept.bpm).toBe(128);
    expect(kept.version).toBe(9);
    expect(kept.lead).toEqual([0.5]);
    expect(kept.autoGrid!.bpm).toBe(64);
    expect(keepGridEdits(track(), fresh)).toBe(fresh);
  });
});

describe('tapTempo', () => {
  it('needs four taps and ignores old ones', () => {
    expect(tapTempo([0, 500, 1000])).toBeNull();
    expect(tapTempo([0, 500, 1000, 1500])).toBe(120);
    // A gap of more than two seconds starts over.
    expect(tapTempo([0, 300, 600, 900, 5000, 5469, 5938, 6406, 6875])).toBeCloseTo(128, 0);
  });

  it('evens out sloppy taps', () => {
    const taps = [0, 480, 1010, 1490, 2010, 2500, 2990, 3510];
    expect(tapTempo(taps)).toBeGreaterThan(119);
    expect(tapTempo(taps)).toBeLessThan(121);
  });
});
