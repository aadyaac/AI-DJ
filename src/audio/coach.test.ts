import { describe, expect, it } from 'vitest';
import { coach, mixTarget, type ActiveTransition, type DeckView } from './coach';
import type { Structure } from './structure';

// 120 BPM: 2 s per bar, 112 bars, 16-bar intro and outro.
const s: Structure = {
  firstDownbeat: 0,
  barDuration: 2,
  bars: 112,
  phraseStart: 0,
  intensity: [],
  lead: [],
  sections: [],
  introBars: 16,
  outroBars: 16,
};

function deck(id: 1 | 2, patch: Partial<DeckView> = {}): DeckView {
  return {
    id,
    title: `Track ${id}`,
    playing: false,
    position: 0,
    rate: 1,
    synced: true,
    low: -1,
    bpm: 120,
    camelot: '8A',
    structure: s,
    steady: true,
    ...patch,
  };
}

describe('coach', () => {
  it('asks for a track when nothing is loaded', () => {
    expect(coach(null, deck(2, { title: null, structure: null }), null, false).headline).toMatch(/Load a track/);
  });

  it('counts bars down to the mix-out point', () => {
    // Outro starts at bar 96 = 192 s. At 160 s there are 16 bars to go.
    const v = coach(deck(1, { playing: true, position: 160 }), deck(2), null, false);
    expect(v.headline).toBe('Start Deck 2 in 16 bars');
    expect(v.marker).toEqual({ deck: 1, start: 192, end: 224 });
    expect(v.countdown).toBeNull();
  });

  it('counts the last four beats, then says go', () => {
    const soon = coach(deck(1, { playing: true, position: 192 - 1.2 }), deck(2), null, false);
    expect(soon.countdown).toBe(3);
    const go = coach(deck(1, { playing: true, position: 192.3 }), deck(2), null, false);
    expect(go.tone).toBe('go');
    expect(go.headline).toMatch(/press play on Deck 2/);
  });

  it('moves to the next phrase after missing the mix-out point', () => {
    const v = coach(deck(1, { playing: true, position: 196 }), deck(2), null, false);
    expect(v.detail).toMatch(/next phrase/);
    expect(v.marker?.start).toBe(208); // bar 104
  });

  it('reminds you to sync and to cut the bass', () => {
    const v = coach(deck(1, { playing: true, position: 100 }), deck(2, { synced: false, low: 0 }), null, false);
    expect(v.tips.join(' ')).toMatch(/SYNC on Deck 2/);
    expect(v.tips.join(' ')).toMatch(/LOW down/);
  });

  it('warns about tempo and key clashes', () => {
    const v = coach(deck(1, { playing: true, position: 100 }), deck(2, { bpm: 100, camelot: '3B' }), null, false);
    expect(v.tips.join(' ')).toMatch(/tempos are far apart/);
    expect(v.tips.join(' ')).toMatch(/keys clash/);
  });

  it('walks through the blend', () => {
    const tr: ActiveTransition = { from: 1, to: 2, startBar: 96, bars: 16, swapBar: 8, auto: false, swapped: false, startX: -1, style: 'long' };
    const out = (bar: number) => deck(1, { playing: true, position: bar * 2 });
    const inc = deck(2, { playing: true, position: 10 });
    expect(coach(out(98), inc, tr, false).headline).toBe('Blend in Deck 2');
    expect(coach(out(98), inc, tr, false).progress?.value).toBeCloseTo(2 / 16);
    expect(coach(out(104.5), inc, tr, false).headline).toBe('Swap the bass now');
    expect(coach(out(108), inc, tr, false).headline).toBe('Fade out Deck 1');
    expect(coach(out(113), inc, tr, false).tone).toBe('done');
  });
});

describe('mixTarget', () => {
  const plan = { mixOutBar: 96, mixOutTime: 192, bars: 16, bassSwapBar: 8, incomingStart: 0, style: 'long' as const, synced: true, midSwap: false, stemSwap: false, loopBar: null, why: '' };
  it('uses the planned bar until a bar after it', () => {
    expect(mixTarget(s, plan, 50)).toBe(96);
    expect(mixTarget(s, plan, 96.9)).toBe(96);
    expect(mixTarget(s, plan, 97.1)).toBe(104);
  });
  it('takes any bar with room left once no phrase is left, then gives up', () => {
    expect(mixTarget(s, plan, 109.3)).toBe(110);
    expect(mixTarget(s, plan, 111.5)).toBeNull();
  });
  it('warns two bars early for a cut', () => {
    const cut = { ...plan, bars: 0.25, style: 'echo' as const, synced: false };
    expect(mixTarget(s, cut, 94.5)).toBe(96);
    expect(mixTarget(s, cut, 95.5)).toBe(96);
    expect(mixTarget(s, cut, 97.5)).toBe(104);
  });
  it('lines up with phrases that start after a lead-in', () => {
    expect(mixTarget({ ...s, phraseStart: 4 }, plan, 98)).toBe(100);
  });
});

describe('coach with tracks that cannot be synced', () => {
  it('plans a cut when a tempo wanders', () => {
    const v = coach(deck(1, { playing: true, position: 100 }), deck(2, { steady: false }), null, true);
    expect(v.tips[0]).toMatch(/wanders/);
  });
});
