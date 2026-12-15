import { describe, expect, it } from 'vitest';
import { adaptLocal, energyCurve, localPlan, mergeAdapted, nextStep, requestedEnergy, requestedMinutes, type PlanTrack, type SetPlan } from './setPlan';
import type { TrackAnalysis } from '../types';

function track(id: string, bpm: number, camelot: string, energy: number): PlanTrack {
  const analysis: TrackAnalysis = {
    bpm, bpmConfidence: 4, beats: [], key: 'A', scale: 'minor', keyStrength: 0.8, camelot, energy, loudnessDb: -8, duration: 210,
  };
  return { id, title: id, analysis };
}

describe('energyCurve', () => {
  it('follows the order the vibe describes', () => {
    const c = energyCurve('start chill, peak in the middle, end mellow');
    expect(c(0)).toBe(3);
    expect(c(0.5)).toBe(9);
    expect(c(1)).toBe(3);
  });
  it('builds up', () => {
    const c = energyCurve('slowly build it up');
    expect(c(0)).toBeLessThan(c(1));
  });
  it('defaults to a steady middle', () => {
    expect(energyCurve('something nice')(0.3)).toBe(6);
  });
});

describe('localPlan', () => {
  const library = [
    track('calm1', 120, '8A', 2),
    track('calm2', 121, '9A', 3),
    track('mid', 122, '9A', 6),
    track('peak1', 124, '10A', 9),
    track('peak2', 125, '10A', 10),
  ];

  it('rises from chill to a peak', () => {
    const plan = localPlan('chill warm up then party peak', null, library);
    const energies = plan.steps.map((s) => library.find((t) => t.id === s.trackId)!.analysis.energy);
    expect(energies[0]).toBeLessThanOrEqual(3);
    expect(energies[energies.length - 1]).toBeGreaterThanOrEqual(9);
    expect(plan.steps[0].energyTarget).toBeLessThan(plan.steps[plan.steps.length - 1].energyTarget);
    expect(plan.source).toBe('local');
  });

  it('fits the set length', () => {
    // 210 s tracks with 30 s blends: 3 min each, so 9 minutes is 3 tracks.
    expect(localPlan('chill', 9, library).steps).toHaveLength(3);
  });

  it('groups mixable tracks when energies are equal', () => {
    // Two families that mix within themselves but not with each other.
    const flat = [track('a1', 120, '8A', 5), track('b1', 100, '3B', 5), track('a2', 121, '9A', 5), track('b2', 101, '4B', 5)];
    const ids = localPlan('steady groove', null, flat).steps.map((s) => s.trackId);
    const family = (id: string) => id[0];
    const changes = ids.slice(1).filter((id, i) => family(id) !== family(ids[i])).length;
    expect(changes).toBe(1);
  });

  it('uses each track once', () => {
    const ids = localPlan('peak', null, library).steps.map((s) => s.trackId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('nextStep', () => {
  const plan: SetPlan = {
    vibe: '', minutes: null, summary: '', source: 'local', createdAt: 0,
    steps: ['a', 'b', 'c', 'd'].map((trackId) => ({ trackId, why: '', energyTarget: 5 })),
  };
  it('continues after the playing track', () => {
    expect(nextStep(plan, 'b', new Set(['a', 'b']))?.step.trackId).toBe('c');
  });
  it('skips played and skipped steps', () => {
    expect(nextStep(plan, 'a', new Set(['a', 'b']), new Set(['c']))?.step.trackId).toBe('d');
  });
  it('starts at the first unplayed step when off-plan', () => {
    expect(nextStep(plan, 'zzz', new Set(['a']))?.step.trackId).toBe('b');
  });
  it('ends when the plan is done', () => {
    expect(nextStep(plan, 'd', new Set(['a', 'b', 'c', 'd']))).toBeNull();
  });
});

describe('adapting mid-set', () => {
  const lib = [
    track('a', 120, '8A', 3),
    track('b', 121, '9A', 4),
    track('c', 122, '9A', 6),
    track('d', 124, '10A', 8),
    track('e', 125, '10A', 9),
    track('f', 123, '9A', 5),
  ];
  const plan: SetPlan = {
    vibe: 'steady groove', minutes: null, summary: '', source: 'local', createdAt: 0,
    steps: ['a', 'b', 'c', 'd', 'e', 'f'].map((trackId) => ({ trackId, why: 'old', energyTarget: 5 })),
  };

  it('reads what the DJ asks for', () => {
    expect(requestedEnergy('The crowd wants more energy', 5)).toBe(8);
    expect(requestedEnergy('bring it down a bit', 7)).toBe(4);
    expect(requestedEnergy('keep this vibe', 6)).toBe(6);
    expect(requestedEnergy('play some vocals', 6)).toBeNull();
    expect(requestedMinutes('only 30 minutes left')).toBe(30);
    expect(requestedMinutes('we have an hour')).toBe(60);
  });

  it('raises the energy from where the set is', () => {
    const now = lib[2]; // energy 6
    const rest = lib.filter((t) => !['a', 'b', 'c'].includes(t.id));
    const update = adaptLocal(plan, 'more energy please', rest, now, null);
    const first = lib.find((t) => t.id === update.steps[0].trackId)!;
    expect(first.analysis.energy).toBeGreaterThanOrEqual(8);
    expect(update.summary).toMatch(/raising/);
  });

  it('brings it down', () => {
    const now = lib[4]; // energy 9
    const rest = lib.filter((t) => ['a', 'b', 'c', 'f'].includes(t.id));
    const update = adaptLocal(plan, 'bring it down', rest, now, null);
    const energies = update.steps.map((s) => lib.find((t) => t.id === s.trackId)!.analysis.energy);
    expect(Math.max(...energies.slice(-2))).toBeLessThanOrEqual(6);
  });

  it('keeps what has played and replaces the rest', () => {
    const merged = mergeAdapted(
      plan,
      ['a', 'c'],
      { summary: 'new', steps: [{ trackId: 'e', why: 'new', energyTarget: 9 }, { trackId: 'c', why: 'dup', energyTarget: 9 }] },
      'more energy',
      'claude',
      () => 5,
    );
    expect(merged.steps.map((s) => s.trackId)).toEqual(['a', 'c', 'e']);
    expect(merged.steps[0].why).toBe('old');
    expect(merged.adjustments?.[0].feedback).toBe('more energy');
    expect(nextStep(merged, 'c', new Set(['a', 'c']))?.step.trackId).toBe('e');
  });
});
