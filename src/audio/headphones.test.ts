import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, mixGains } from './headphones';

describe('mixGains', () => {
  it('is all cue at one end and all main mix at the other', () => {
    expect(mixGains(0)).toEqual({ cue: 1, master: 0 });
    const end = mixGains(1);
    expect(end.cue).toBeCloseTo(0);
    expect(end.master).toBeCloseTo(1);
  });
  it('keeps the same loudness in the middle (equal power)', () => {
    const m = mixGains(0.5);
    expect(m.cue ** 2 + m.master ** 2).toBeCloseTo(1);
    expect(m.cue).toBeCloseTo(m.master);
  });
  it('clamps the knob', () => {
    expect(mixGains(-1)).toEqual(mixGains(0));
    expect(mixGains(2)).toEqual(mixGains(1));
  });
});

describe('loadSettings', () => {
  it('starts with cueing off when nothing is saved', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.mode).toBe('off');
  });
});
