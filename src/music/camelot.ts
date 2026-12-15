// Key and tempo compatibility, the way DJs judge whether two tracks mix well.
//
// The Camelot wheel numbers the 24 keys 1-12 around a circle, with "A" for
// minor and "B" for major. Neighbours on the wheel sound good together:
// the same code, one step either way with the same letter, or the same
// number with the other letter (relative major/minor).

export type Scale = 'major' | 'minor';

export interface CamelotCode {
  number: number; // 1..12
  letter: 'A' | 'B'; // A = minor, B = major
}

// Pitch classes, with both sharp and flat spellings accepted.
const PITCH_CLASS: Record<string, number> = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11,
};

// Camelot number for each pitch class: major keys (B) and minor keys (A).
const MAJOR_CAMELOT = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // C, Db, D, Eb, E, F, F#, G, Ab, A, Bb, B
const MINOR_CAMELOT = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10]; // Cm, C#m, Dm, Ebm, Em, Fm, F#m, Gm, G#m, Am, Bbm, Bm

const MAJOR_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];

export function toCamelot(key: string, scale: Scale): CamelotCode | null {
  const pc = PITCH_CLASS[key.trim()];
  if (pc === undefined) return null;
  return scale === 'major'
    ? { number: MAJOR_CAMELOT[pc], letter: 'B' }
    : { number: MINOR_CAMELOT[pc], letter: 'A' };
}

export function formatCamelot(code: CamelotCode): string {
  return `${code.number}${code.letter}`;
}

export function parseCamelot(text: string): CamelotCode | null {
  const m = /^(1[0-2]|[1-9])([AB])$/i.exec(text.trim());
  return m ? { number: Number(m[1]), letter: m[2].toUpperCase() as 'A' | 'B' } : null;
}

// Readable key name, e.g. "A minor" or "E♭ major".
export function keyName(key: string, scale: Scale): string {
  const pc = PITCH_CLASS[key.trim()];
  if (pc === undefined) return `${key} ${scale}`;
  return `${(scale === 'major' ? MAJOR_NAMES : MINOR_NAMES)[pc]} ${scale}`;
}

export type KeyMatch = 'same' | 'adjacent' | 'relative' | 'none';

export function keyMatch(a: CamelotCode, b: CamelotCode): KeyMatch {
  if (a.number === b.number && a.letter === b.letter) return 'same';
  if (a.number === b.number) return 'relative';
  if (a.letter === b.letter) {
    const diff = Math.abs(a.number - b.number);
    if (diff === 1 || diff === 11) return 'adjacent';
  }
  return 'none';
}

// The tempo change needed to play `to` at the speed of `from`, as a
// fraction (0.03 = 3% faster or slower). Half and double time count too:
// a 70 BPM track can be mixed with a 140 BPM one.
export function tempoDifference(fromBpm: number, toBpm: number): number {
  let best = Infinity;
  for (const factor of [0.5, 1, 2]) {
    best = Math.min(best, Math.abs(toBpm * factor - fromBpm) / fromBpm);
  }
  return best;
}

// Most tracks still sound natural when sped up or slowed down by up to
// about 6%; past that, vocals and instruments start to sound off.
export const MAX_TEMPO_CHANGE = 0.06;

export type MixRating = 'great' | 'key' | 'tempo' | 'poor';

export interface MixAdvice {
  rating: MixRating;
  keyMatch: KeyMatch;
  tempoChange: number; // fraction
}

export function mixAdvice(
  from: { bpm: number; camelot: CamelotCode | null },
  to: { bpm: number; camelot: CamelotCode | null },
): MixAdvice {
  const km = from.camelot && to.camelot ? keyMatch(from.camelot, to.camelot) : 'none';
  const tempoChange = tempoDifference(from.bpm, to.bpm);
  const keyOk = km !== 'none';
  const tempoOk = tempoChange <= MAX_TEMPO_CHANGE;
  const rating: MixRating = keyOk && tempoOk ? 'great' : keyOk ? 'key' : tempoOk ? 'tempo' : 'poor';
  return { rating, keyMatch: km, tempoChange };
}

// A colour for each position on the wheel (like the coloured key labels in
// DJ software): hue goes around the circle, majors a little lighter.
export function camelotColor(code: CamelotCode): string {
  const hue = ((code.number - 1) * 30 + 150) % 360;
  return code.letter === 'B' ? `hsl(${hue} 70% 62%)` : `hsl(${hue} 65% 48%)`;
}
