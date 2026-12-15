import { describe, expect, it } from 'vitest';
import { beatGrid, beatPosition, nearestBeatTime, syncTo } from './beats';

describe('beatGrid', () => {
  it('finds the grid from detected beats', () => {
    const beats = Array.from({ length: 32 }, (_, i) => 0.25 + i * 0.5); // 120 BPM, first beat at 0.25 s
    const g = beatGrid(120, beats);
    expect(g.period).toBeCloseTo(0.5);
    expect(g.anchor).toBeCloseTo(0.25);
  });

  it('ignores a few misplaced beats', () => {
    const beats = Array.from({ length: 40 }, (_, i) => 0.1 + i * 0.5);
    beats[5] += 0.2;
    beats[17] -= 0.15;
    expect(beatGrid(120, beats).anchor).toBeCloseTo(0.1, 1);
  });

  it('handles an anchor near the period boundary', () => {
    const beats = Array.from({ length: 20 }, (_, i) => 0.49 + i * 0.5);
    const a = beatGrid(120, beats).anchor;
    expect(Math.min(Math.abs(a - 0.49), Math.abs(a + 0.01))).toBeLessThan(0.01);
  });
});

describe('beat positions', () => {
  const g = { anchor: 0.2, period: 0.5 };
  it('counts beats and snaps to the nearest one', () => {
    expect(beatPosition(g, 1.2)).toBeCloseTo(2);
    expect(nearestBeatTime(g, 1.33)).toBeCloseTo(1.2);
  });
});

describe('syncTo', () => {
  it('matches tempo', () => {
    const r = syncTo(
      { bpm: 128, rate: 1, grid: { anchor: 0, period: 60 / 128 }, position: 10 },
      { bpm: 124, grid: { anchor: 0, period: 60 / 124 }, position: 5 },
    );
    expect(r.rate).toBeCloseTo(128 / 124);
    expect(r.ratio).toBe(1);
  });

  it('follows the leader when it is sped up', () => {
    const r = syncTo(
      { bpm: 120, rate: 1.05, grid: { anchor: 0, period: 0.5 }, position: 0 },
      { bpm: 120, grid: { anchor: 0, period: 0.5 }, position: 0 },
    );
    expect(r.rate).toBeCloseTo(1.05);
  });

  it('uses double time when that is the smaller change', () => {
    const r = syncTo(
      { bpm: 140, rate: 1, grid: { anchor: 0, period: 60 / 140 }, position: 0 },
      { bpm: 72, grid: { anchor: 0, period: 60 / 72 }, position: 0 },
    );
    expect(r.ratio).toBe(0.5);
    expect(r.rate).toBeCloseTo(70 / 72);
  });

  it('moves the follower onto the beat', () => {
    // Leader is a quarter beat past a beat; follower is exactly on a beat.
    const period = 0.5;
    const r = syncTo(
      { bpm: 120, rate: 1, grid: { anchor: 0, period }, position: 10.125 },
      { bpm: 120, grid: { anchor: 0.1, period }, position: 3.1 },
    );
    expect(r.seekBy).toBeCloseTo(0.125);
  });

  it('takes the shorter way round', () => {
    const r = syncTo(
      { bpm: 120, rate: 1, grid: { anchor: 0, period: 0.5 }, position: 0.45 }, // 0.9 of a beat
      { bpm: 120, grid: { anchor: 0, period: 0.5 }, position: 0.05 }, // 0.1 of a beat
    );
    expect(r.seekBy).toBeCloseTo(-0.1);
  });
});

describe('syncTo with bars', () => {
  const grid = { anchor: 0, period: 0.5 };
  it('lines up bars, not just beats', () => {
    // Leader is on beat 3 of a bar; follower is on beat 1 of a bar.
    const r = syncTo(
      { bpm: 120, rate: 1, grid, position: 10 + 1.0, downbeat: 0 },
      { bpm: 120, grid, position: 4, downbeat: 0 },
    );
    expect(r.seekBy).toBeCloseTo(1.0); // two beats forward
  });
  it('falls back to beats for half/double time', () => {
    const r = syncTo(
      { bpm: 120, rate: 1, grid, position: 11, downbeat: 0 },
      { bpm: 60, grid: { anchor: 0, period: 1 }, position: 4, downbeat: 0 },
    );
    expect(r.ratio).toBe(0.5);
    expect(Math.abs(r.seekBy)).toBeLessThan(0.5);
  });
});
