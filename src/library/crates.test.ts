import { describe, expect, it } from 'vitest';
import { deleteCrate, dropTrack, makeCrate, renameCrate, toggleInCrate } from './crates';
import { recordPlay, setMinutes, tracklistText, SET_GAP_MS, type SetEntry } from './sets';

describe('crates', () => {
  it('makes, fills, renames and deletes crates', () => {
    let { crates, crate } = makeCrate([], '  Warm-up  ');
    expect(crate.name).toBe('Warm-up');
    const second = makeCrate(crates, 'warm-up', ['a', 'a', 'b']);
    expect(second.crate.name).toBe('warm-up 2');
    expect(second.crate.trackIds).toEqual(['a', 'b']);
    crates = second.crates;
    crates = toggleInCrate(crates, crate.id, 't1');
    crates = toggleInCrate(crates, crate.id, 't2');
    expect(crates[0].trackIds).toEqual(['t1', 't2']);
    crates = toggleInCrate(crates, crate.id, 't1');
    expect(crates[0].trackIds).toEqual(['t2']);
    crates = dropTrack(crates, 'b');
    expect(crates[1].trackIds).toEqual(['a']);
    crates = renameCrate(crates, crate.id, 'Opening');
    expect(crates[0].name).toBe('Opening');
    expect(renameCrate(crates, crate.id, '   ')).toBe(crates);
    expect(deleteCrate(crates, crate.id).map((c) => c.name)).toEqual(['warm-up 2']);
  });
});

describe('set history', () => {
  const entry = (trackId: string, at: number, duration = 180): SetEntry => ({ trackId, title: trackId.toUpperCase(), at, bpm: 124, camelot: '8A', duration });
  const t0 = Date.UTC(2026, 11, 16, 21, 0, 0);

  it('groups plays into sets, starting a new one after a long break', () => {
    let sets = recordPlay([], entry('a', t0));
    sets = recordPlay(sets, entry('b', t0 + 150_000));
    sets = recordPlay(sets, entry('b', t0 + 160_000)); // the same track again: once
    sets = recordPlay(sets, entry('c', t0 + 300_000));
    expect(sets).toHaveLength(1);
    expect(sets[0].tracks.map((t) => t.trackId)).toEqual(['a', 'b', 'c']);
    // c ends at +480 s; a play more than 30 minutes after that is a new set.
    sets = recordPlay(sets, entry('d', t0 + 480_000 + SET_GAP_MS + 1000));
    expect(sets).toHaveLength(2);
    expect(sets[1].tracks.map((t) => t.trackId)).toEqual(['d']);
  });

  it('writes a tracklist with times from the start', () => {
    let sets = recordPlay([], entry('a', t0));
    sets = recordPlay(sets, entry('b', t0 + 155_000, 3600)); // a long track: no break
    sets = recordPlay(sets, entry('c', t0 + 3_725_000));
    const text = tracklistText(sets[0]);
    expect(text.split('\n').slice(2, 5)).toEqual(['00:00 A', '02:35 B', '1:02:05 C']);
    expect(setMinutes(sets[0])).toBe(65);
  });
});
