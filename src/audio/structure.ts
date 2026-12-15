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

export function analyzeStructure(peaks: Peaks, grid: BeatGrid, firstBeat: number): Structure {
  const firstDownbeat = Math.max(0, nearestBeatTime(grid, Math.max(0, firstBeat)));
  const barDuration = grid.period * BEATS_PER_BAR;
  const bars = Math.max(0, Math.floor((peaks.duration - firstDownbeat) / barDuration));
  const intensity = barIntensities(peaks, firstDownbeat, barDuration, bars);

  // Average intensity per 8-bar phrase; a short last phrase joins the one before.
  const phrases: { start: number; end: number; level: number }[] = [];
  for (let start = 0; start < bars; start += PHRASE_BARS) {
    const end = Math.min(bars, start + PHRASE_BARS);
    if (end - start < PHRASE_BARS / 2 && phrases.length) {
      phrases[phrases.length - 1].end = end;
      continue;
    }
    const slice = intensity.slice(start, end);
    phrases.push({ start, end, level: slice.reduce((a, b) => a + b, 0) / slice.length });
  }

  const empty: Structure = { firstDownbeat, barDuration, bars, intensity, sections: [], introBars: 0, outroBars: 0 };
  if (!phrases.length) return empty;

  const levels = phrases.map((p) => p.level);
  const hi = Math.max(...levels);
  const lo = Math.min(...levels);
  let high: boolean[];
  if (hi - lo < 0.15) {
    // Flat track (no clear quiet parts): call the first phrase the intro and
    // the last two the outro, which is how most DJ edits are laid out.
    high = phrases.map((_, i) => i > 0 && i < phrases.length - 2);
  } else {
    const threshold = lo + (hi - lo) * 0.55;
    high = levels.map((l) => l >= threshold);
  }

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

export interface TransitionPlan {
  mixOutBar: number; // bar of the outgoing track where the incoming one starts
  mixOutTime: number; // the same, as outgoing track time (seconds)
  bars: number; // length of the blend
  bassSwapBar: number; // bars into the blend to swap the bass
  incomingStart: number; // incoming track time to start from (its first downbeat)
}

// When and how to mix from `outgoing` into `incoming`: start when the
// outgoing track's outro begins (or 16 bars before its end if it has no
// quiet outro), and blend for as long as both the outro and the incoming
// intro allow, between 8 and 32 bars. With no incoming track yet, it
// assumes a 16-bar blend.
export function planTransition(
  outgoing: Structure,
  incoming: Pick<Structure, 'introBars' | 'firstDownbeat'> | null,
): TransitionPlan | null {
  if (outgoing.bars < PHRASE_BARS) return null;
  let mixOutBar: number;
  if (outgoing.outroBars >= PHRASE_BARS) {
    mixOutBar = outgoing.bars - outgoing.outroBars;
  } else {
    mixOutBar = Math.max(0, Math.floor((outgoing.bars - 16) / PHRASE_BARS) * PHRASE_BARS);
  }
  const available = outgoing.bars - mixOutBar;
  const introWanted = incoming ? Math.max(PHRASE_BARS, incoming.introBars) : 16;
  let bars = Math.min(available, introWanted, 32);
  if (bars >= PHRASE_BARS) bars = Math.floor(bars / PHRASE_BARS) * PHRASE_BARS;
  bars = Math.max(1, bars);
  return {
    mixOutBar,
    mixOutTime: barTime(outgoing, mixOutBar),
    bars,
    bassSwapBar: Math.max(1, Math.round(bars / 2)),
    incomingStart: incoming ? incoming.firstDownbeat : 0,
  };
}
