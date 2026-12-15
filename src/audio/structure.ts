// Song structure: splits a track into 8-bar phrases, rates how intense each
// one is, and labels the sections DJs care about (intro, drop, breakdown,
// outro). Songs in dance and pop music are built from 8/16/32-bar phrases,
// so transitions sound best when they start on a phrase boundary.

import { nearestBeatTime, type BeatGrid } from './beats';
import { PEAKS_PER_SECOND, type Peaks } from './peaks';

export const BEATS_PER_BAR = 4;
export const PHRASE_BARS = 8;

export type SectionLabel = 'intro' | 'drop' | 'break' | 'outro' | 'main';

export interface Section {
  label: SectionLabel;
  startBar: number; // inclusive
  endBar: number; // exclusive
}

export interface Structure {
  firstDownbeat: number; // track time of bar 0, seconds
  barDuration: number; // seconds at normal speed
  bars: number; // whole bars in the track
  // Bar where the first full 8-bar phrase starts (0-7). Songs often open
  // with a few bars of lead-in, so phrases don't always start at bar 0.
  phraseStart: number;
  intensity: number[]; // 0..1 per bar
  sections: Section[];
  introBars: number; // low-energy bars at the start (0 if it starts at full energy)
  outroBars: number; // low-energy bars at the end
}

export function barTime(s: Structure, bar: number): number {
  return s.firstDownbeat + bar * s.barDuration;
}

export function barAt(s: Structure, time: number): number {
  return (time - s.firstDownbeat) / s.barDuration;
}

// Intensity per bar: loudness, weighted towards bass (drops have kick and
// bass; breakdowns and intros usually don't).
function barIntensities(peaks: Peaks, firstDownbeat: number, barDuration: number, bars: number): number[] {
  const loud: number[] = [];
  const bass: number[] = [];
  for (let b = 0; b < bars; b++) {
    const i0 = Math.floor((firstDownbeat + b * barDuration) * PEAKS_PER_SECOND);
    const i1 = Math.max(i0 + 1, Math.floor((firstDownbeat + (b + 1) * barDuration) * PEAKS_PER_SECOND));
    let l = 0;
    let lo = 0;
    let n = 0;
    for (let i = Math.max(0, i0); i < Math.min(peaks.amp.length, i1); i++) {
      l += peaks.amp[i];
      lo += peaks.amp[i] * (1 - peaks.brightness[i]);
      n++;
    }
    loud.push(n ? l / n : 0);
    bass.push(n ? lo / n : 0);
  }
  const maxL = Math.max(1e-6, ...loud);
  const maxB = Math.max(1e-6, ...bass);
  return loud.map((l, i) => 0.6 * (l / maxL) + 0.4 * (bass[i] / maxB));
}

// Which bar (0-7) the 8-bar phrases line up with: sections change on phrase
// boundaries, so the offset where the intensity jumps most often wins.
export function findPhraseStart(intensity: number[]): number {
  if (intensity.length < PHRASE_BARS * 3) return 0;
  const mean = (a: number, b: number) => {
    const slice = intensity.slice(Math.max(0, a), Math.max(0, b));
    return slice.length ? slice.reduce((x, y) => x + y, 0) / slice.length : 0;
  };
  const score = new Array(PHRASE_BARS).fill(0);
  for (let b = 2; b < intensity.length - 2; b++) {
    score[b % PHRASE_BARS] += Math.abs(mean(b, b + 2) - mean(b - 2, b));
  }
  let best = 0;
  // Prefer bar 0 unless another offset is clearly better.
  for (let o = 1; o < PHRASE_BARS; o++) if (score[o] > score[best] * 1.2 && score[o] > score[0] * 1.2) best = o;
  return best;
}

// `downbeat` is the time of any "one" of the bar; bar 0 is the earliest bar
// that starts at or after the beginning of the track.
export function analyzeStructure(peaks: Peaks, grid: BeatGrid, downbeat: number): Structure {
  const barDuration = grid.period * BEATS_PER_BAR;
  const snapped = nearestBeatTime(grid, Math.max(0, downbeat));
  // A bar that starts a hair before the track does (a few ms) still counts as bar 0.
  const firstDownbeat = snapped - Math.floor(snapped / barDuration + 0.03) * barDuration;
  const bars = Math.max(0, Math.floor((peaks.duration - firstDownbeat) / barDuration));
  const intensity = barIntensities(peaks, firstDownbeat, barDuration, bars);
  const phraseStart = findPhraseStart(intensity);

  // Average intensity per 8-bar phrase (a lead-in before the first phrase
  // counts as one); a short last phrase joins the one before.
  const phrases: { start: number; end: number; level: number }[] = [];
  const starts = phraseStart > 0 ? [0] : [];
  for (let start = phraseStart; start < bars; start += PHRASE_BARS) starts.push(start);
  starts.forEach((start, i) => {
    const end = Math.min(bars, starts[i + 1] ?? bars);
    if (end - start < PHRASE_BARS / 2 && phrases.length && i === starts.length - 1) {
      phrases[phrases.length - 1].end = end;
      return;
    }
    const slice = intensity.slice(start, end);
    phrases.push({ start, end, level: slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length) });
  });

  const empty: Structure = { firstDownbeat, barDuration, bars, phraseStart, intensity, sections: [], introBars: 0, outroBars: 0 };
  if (!phrases.length) return empty;

  const levels = phrases.map((p) => p.level);
  const hi = Math.max(...levels);
  const lo = Math.min(...levels);
  // A flat track (no clear quiet parts) has no intro or outro to mix over.
  const high = hi - lo < 0.15 ? phrases.map(() => true) : levels.map((l) => l >= lo + (hi - lo) * 0.55);

  const firstHigh = high.indexOf(true);
  const lastHigh = high.lastIndexOf(true);
  const labelOf = (i: number): SectionLabel => {
    if (firstHigh === -1) return 'main';
    if (i < firstHigh) return 'intro';
    if (i > lastHigh) return 'outro';
    return high[i] ? (hi - lo < 0.15 ? 'main' : 'drop') : 'break';
  };

  const sections: Section[] = [];
  phrases.forEach((p, i) => {
    const label = labelOf(i);
    const last = sections[sections.length - 1];
    if (last && last.label === label) last.endBar = p.end;
    else sections.push({ label, startBar: p.start, endBar: p.end });
  });

  const intro = sections[0]?.label === 'intro' ? sections[0].endBar - sections[0].startBar : 0;
  const lastSection = sections[sections.length - 1];
  const outro = lastSection?.label === 'outro' ? lastSection.endBar - lastSection.startBar : 0;
  return { ...empty, sections, introBars: intro, outroBars: outro };
}

// How the next track comes in:
//   long:  both tracks have quiet DJ-style ends (outro, intro): a long,
//          slow blend over them, swapping the bass halfway
//   short: one or both start or end at full energy (most pop and hip-hop):
//          a short blend, so two vocals or basslines never play over each
//          other for long
//   cut:   the tempos are too far apart to sync, or a tempo wanders: filter
//          the old track out over two bars and drop the new one on the bar
export type BlendStyle = 'long' | 'short' | 'cut';

export interface TransitionPlan {
  mixOutBar: number; // bar of the outgoing track where the incoming one starts
  mixOutTime: number; // the same, as outgoing track time (seconds)
  bars: number; // length of the blend
  bassSwapBar: number; // bars into the blend to swap the bass
  incomingStart: number; // incoming track time to start from (its first phrase)
  style: BlendStyle;
}

// Bars to filter the old track out over before a cut.
export const CUT_LEAD_BARS = 2;

// The first phrase boundary at or after `bar`.
export function nextPhrase(s: Pick<Structure, 'phraseStart'>, bar: number): number {
  const o = s.phraseStart ?? 0;
  return o + Math.max(0, Math.ceil((bar - o) / PHRASE_BARS - 1e-6)) * PHRASE_BARS;
}

// Where to start a track that's coming in: its first full phrase, so its
// phrases line up with the outgoing track's.
export function phraseEntry(s: Pick<Structure, 'phraseStart' | 'firstDownbeat' | 'barDuration'>): number {
  return s.firstDownbeat + (s.phraseStart ?? 0) * s.barDuration;
}

// When and how to mix from `outgoing` into `incoming`. With no incoming
// track yet, it assumes a 16-bar blend.
export function planTransition(
  outgoing: Structure,
  incoming: Pick<Structure, 'introBars' | 'firstDownbeat' | 'phraseStart' | 'barDuration'> | null,
  options: { cut?: boolean } = {},
): TransitionPlan | null {
  if (outgoing.bars < PHRASE_BARS) return null;
  const o = outgoing.phraseStart ?? 0;
  const hasOutro = outgoing.outroBars >= PHRASE_BARS;
  const hasIntro = incoming ? incoming.introBars >= PHRASE_BARS : true;
  const style: BlendStyle = options.cut ? 'cut' : hasOutro && hasIntro ? 'long' : 'short';

  let bars: number;
  if (style === 'cut') bars = 1;
  else if (style === 'short') bars = hasOutro || hasIntro ? 8 : 4;
  else bars = Math.min(32, outgoing.outroBars, incoming ? Math.max(PHRASE_BARS, incoming.introBars) : 16);
  if (bars >= PHRASE_BARS) bars = Math.floor(bars / PHRASE_BARS) * PHRASE_BARS;

  // Mix out where the outro starts; with no outro, on the last phrase
  // boundary that leaves room for the blend and a little to spare (cutting
  // the very end of a song is normal; running out of song mid-blend isn't).
  let mixOutBar: number;
  if (hasOutro) {
    mixOutBar = outgoing.bars - outgoing.outroBars;
  } else {
    const latest = outgoing.bars - Math.max(bars, 4) - 8;
    mixOutBar = o + Math.floor((latest - o) / PHRASE_BARS) * PHRASE_BARS;
    if (mixOutBar < o) mixOutBar = Math.max(0, outgoing.bars - bars - 4);
  }
  bars = Math.max(1, Math.min(bars, outgoing.bars - mixOutBar));
  return {
    mixOutBar,
    mixOutTime: barTime(outgoing, mixOutBar),
    bars,
    bassSwapBar: style === 'cut' ? 0 : Math.max(1, Math.round(bars / 2)),
    incomingStart: incoming ? phraseEntry(incoming) : 0,
    style,
  };
}
