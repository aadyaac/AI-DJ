// Picks the next track: the one from the collection that will mix best
// after what's playing now, the way a DJ thinks about it:
//   - key: same or neighbouring key on the Camelot wheel sounds good
//   - tempo: close enough to sync without a noticeable speed change
//   - energy: keep the floor going, ideally nudging it up a little
//   - variety: don't repeat songs, and don't stay in one key forever

import { keyMatch, parseCamelot, tempoDifference, MAX_TEMPO_CHANGE, type KeyMatch } from './camelot';
import type { TrackAnalysis } from '../types';

export interface Candidate {
  id: string;
  title: string;
  analysis: TrackAnalysis;
}

export interface NowPlaying {
  id: string;
  analysis: TrackAnalysis;
  bpmNow: number; // tempo as it's playing (after the tempo slider)
}

export interface Pick {
  id: string;
  title: string;
  score: number; // 0..1
  reason: string; // short explanation for the screen
  keyMatch: KeyMatch;
  tempoChange: number; // fraction
  energyChange: number;
}

const KEY_SCORE: Record<KeyMatch, number> = { same: 1, adjacent: 0.9, relative: 0.85, none: 0 };
const KEY_WORDS: Record<KeyMatch, string> = {
  same: 'same key',
  adjacent: 'neighbouring key',
  relative: 'relative key',
  none: 'key clash',
};

// How much to nudge the energy up from track to track. Small, so a set
// builds over several songs instead of jumping.
const ENERGY_STEP = 0.5;

export function scoreNext(now: NowPlaying, c: Candidate, recentKeys: string[] = []): Pick {
  const a = now.analysis;
  const b = c.analysis;
  const from = parseCamelot(a.camelot);
  const to = parseCamelot(b.camelot);
  const km: KeyMatch = from && to ? keyMatch(from, to) : 'none';
  const tempoChange = tempoDifference(now.bpmNow, b.bpm);
  const energyChange = b.energy - a.energy;

  const key = KEY_SCORE[km];
  // Full marks up to 2%, falling to half at the 6% limit, and low beyond.
  const tempo =
    tempoChange <= 0.02
      ? 1
      : tempoChange <= MAX_TEMPO_CHANGE
        ? 1 - ((tempoChange - 0.02) / (MAX_TEMPO_CHANGE - 0.02)) * 0.5
        : Math.max(0, 0.3 - (tempoChange - MAX_TEMPO_CHANGE) * 3);
  const energy = Math.max(0, 1 - Math.abs(energyChange - ENERGY_STEP) / 5);
  // A little variety: staying in exactly the same key for a third track in a row loses a bit.
  const samey = km === 'same' && recentKeys.filter((k) => k === b.camelot).length >= 2 ? 0.1 : 0;

  const score = Math.max(0, 0.45 * key + 0.35 * tempo + 0.2 * energy - samey);

  const pct = (tempoChange * 100).toFixed(1);
  const energyWords =
    energyChange > 0 ? `energy up (${a.energy}→${b.energy})` : energyChange < 0 ? `energy down (${a.energy}→${b.energy})` : 'same energy';
  const tempoWords = tempoChange <= MAX_TEMPO_CHANGE ? `${pct}% tempo change` : `tempo far apart (${pct}%)`;
  return {
    id: c.id,
    title: c.title,
    score,
    reason: `${KEY_WORDS[km]} (${a.camelot}→${b.camelot}), ${tempoWords}, ${energyWords}`,
    keyMatch: km,
    tempoChange,
    energyChange,
  };
}

// How good a pick is, in a word or two.
export function matchWord(score: number): string {
  if (score >= 0.8) return 'Great match';
  if (score >= 0.6) return 'Good match';
  if (score >= 0.4) return 'OK match';
  return 'Weak match';
}

// Candidates ranked best first. Tracks in `exclude` (on the decks, skipped)
// never appear; tracks in `played` only appear once everything else has
// been played.
export function rankNext(
  now: NowPlaying,
  candidates: Candidate[],
  options: { played?: Set<string>; exclude?: Set<string>; recentKeys?: string[] } = {},
): Pick[] {
  const exclude = options.exclude ?? new Set<string>();
  const played = options.played ?? new Set<string>();
  const pool = candidates.filter((c) => c.id !== now.id && !exclude.has(c.id));
  const fresh = pool.filter((c) => !played.has(c.id));
  return (fresh.length ? fresh : pool)
    .map((c) => scoreNext(now, c, options.recentKeys))
    .sort((x, y) => y.score - x.score);
}
