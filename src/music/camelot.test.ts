import { describe, expect, it } from 'vitest';
import {
  formatCamelot,
  keyMatch,
  keyName,
  mixAdvice,
  parseCamelot,
  tempoDifference,
  toCamelot,
} from './camelot';

const code = (s: string) => parseCamelot(s)!;

describe('toCamelot', () => {
  it.each([
    ['C', 'major', '8B'],
    ['A', 'minor', '8A'],
    ['G', 'major', '9B'],
    ['E', 'minor', '9A'],
    ['B', 'major', '1B'],
    ['G#', 'minor', '1A'],
    ['Ab', 'minor', '1A'],
    ['F#', 'major', '2B'],
    ['Gb', 'major', '2B'],
    ['Eb', 'minor', '2A'],
    ['D#', 'minor', '2A'],
    ['F', 'major', '7B'],
    ['D', 'minor', '7A'],
    ['Bb', 'major', '6B'],
    ['C', 'minor', '5A'],
    ['C#', 'minor', '12A'],
    ['E', 'major', '12B'],
  ] as const)('%s %s is %s', (key, scale, want) => {
    expect(formatCamelot(toCamelot(key, scale)!)).toBe(want);
  });

  it('covers all 24 keys exactly once', () => {
    const keys = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    const codes = new Set<string>();
    for (const k of keys) {
      codes.add(formatCamelot(toCamelot(k, 'major')!));
      codes.add(formatCamelot(toCamelot(k, 'minor')!));
    }
    expect(codes.size).toBe(24);
  });

  it('rejects unknown keys', () => {
    expect(toCamelot('H', 'major')).toBeNull();
  });
});

describe('keyName', () => {
  it('uses the usual spelling for each scale', () => {
    expect(keyName('Eb', 'major')).toBe('E♭ major');
    expect(keyName('G#', 'minor')).toBe('G♯ minor');
    expect(keyName('Ab', 'major')).toBe('A♭ major');
  });
});

describe('keyMatch', () => {
  it('finds neighbours on the wheel', () => {
    expect(keyMatch(code('8A'), code('8A'))).toBe('same');
    expect(keyMatch(code('8A'), code('9A'))).toBe('adjacent');
    expect(keyMatch(code('8A'), code('7A'))).toBe('adjacent');
    expect(keyMatch(code('12B'), code('1B'))).toBe('adjacent'); // wraps around
    expect(keyMatch(code('8A'), code('8B'))).toBe('relative');
    expect(keyMatch(code('8A'), code('9B'))).toBe('none');
    expect(keyMatch(code('8A'), code('10A'))).toBe('none');
  });
});

describe('tempoDifference', () => {
  it('measures the change needed as a fraction', () => {
    expect(tempoDifference(128, 128)).toBe(0);
    expect(tempoDifference(128, 124)).toBeCloseTo(4 / 128);
  });

  it('allows half and double time', () => {
    expect(tempoDifference(140, 70)).toBe(0);
    expect(tempoDifference(87, 174)).toBe(0);
  });
});

describe('mixAdvice', () => {
  it('rates pairs by key and tempo', () => {
    const a = { bpm: 126, camelot: code('8A') };
    expect(mixAdvice(a, { bpm: 128, camelot: code('9A') }).rating).toBe('great');
    expect(mixAdvice(a, { bpm: 100, camelot: code('8B') }).rating).toBe('key');
    expect(mixAdvice(a, { bpm: 124, camelot: code('3B') }).rating).toBe('tempo');
    expect(mixAdvice(a, { bpm: 95, camelot: code('3B') }).rating).toBe('poor');
  });

  it('treats an unknown key as not matching', () => {
    expect(mixAdvice({ bpm: 120, camelot: null }, { bpm: 120, camelot: code('1A') }).rating).toBe('tempo');
  });
});
