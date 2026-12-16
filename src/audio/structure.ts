// Song structure: splits a track into 8-bar phrases, rates how intense each
// one is, and labels the sections DJs care about (intro, drop, breakdown,
// outro). Songs in dance and pop music are built from 8/16/32-bar phrases,
// so transitions sound best when they start on a phrase boundary.

import { DEFAULT_PREFS, type BlendPrefs } from '../library/blendRatings';
import { nearestBeatTime, type BeatGrid } from './beats';
import { PEAKS_PER_SECOND, type Peaks } from './peaks';
import { LEAD_RATE } from '../analysis/vocals';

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
  // Vocals or lead melody per bar, 0..1 (empty if the analysis predates it).
  lead: number[];
}

// Average of the vocal/lead activity (LEAD_RATE values a second) per bar.
function barLead(lead: number[] | undefined, firstDownbeat: number, barDuration: number, bars: number): number[] {
  if (!lead?.length) return [];
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    const i0 = Math.max(0, Math.floor((firstDownbeat + b * barDuration) * LEAD_RATE));
    const i1 = Math.min(lead.length, Math.max(i0 + 1, Math.floor((firstDownbeat + (b + 1) * barDuration) * LEAD_RATE)));
    let sum = 0;
    for (let i = i0; i < i1; i++) sum += lead[i];
    out.push(i1 > i0 ? sum / (i1 - i0) : 0);
  }
  return out;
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
export function analyzeStructure(peaks: Peaks, grid: BeatGrid, downbeat: number, lead?: number[]): Structure {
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

  const empty: Structure = {
    firstDownbeat,
    barDuration,
    bars,
    phraseStart,
    intensity,
    sections: [],
    introBars: 0,
    outroBars: 0,
    lead: barLead(lead, firstDownbeat, barDuration, bars),
  };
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
//          slow blend over them, swapping the bass on a phrase boundary
//   short: one or both start or end at full energy (most pop and hip-hop):
//          a short blend, so two vocals or basslines never play over each
//          other for long
//   build: the next track is much more energetic: it comes in thin (high-
//          pass filtered) and builds, then everything swaps on the downbeat
//          like a drop
//   loop:  the old track's vocals would run into the new one's: it loops a
//          bar without vocals while the new track comes in over it
//   echo:  the old track echoes out on its last beat and the new one drops
//          on the bar: for tempos too far apart to sync (with a filter
//          sweep first), or vocals that can't be kept apart any other way
export type BlendStyle = 'long' | 'short' | 'build' | 'loop' | 'echo';

export interface TransitionPlan {
  mixOutBar: number; // bar of the outgoing track where the incoming one starts
  mixOutTime: number; // the same, as outgoing track time (seconds)
  bars: number; // length of the blend
  bassSwapBar: number; // bars into the blend to swap the bass
  incomingStart: number; // incoming track time to start from (its first phrase)
  style: BlendStyle;
  synced: boolean; // false: the tempos can't be matched, the new track plays at its own speed
  // Both tracks have vocals in the blend: the new track's mids (where
  // vocals sit) stay down until the swap, then the two swap sharply.
  midSwap: boolean;
  // Both tracks have stems: the new track's vocals stay muted until the
  // swap, then the vocals swap on the downbeat, so the blend can be as long
  // as the tracks allow.
  stemSwap: boolean;
  loopBar: number | null; // 'loop': the outgoing bar to repeat (mixOutBar is the bar after it)
  why: string; // the reason for the style, in a few words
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

type Incoming = Pick<Structure, 'introBars' | 'firstDownbeat' | 'phraseStart' | 'barDuration'> & { lead?: number[] };

// How much two tracks' vocals overlap over a blend: the average, bar by bar,
// of both being active at once (0 = never, 1 = both singing all the way).
export function vocalClash(outLead: number[], from: number, inLead: number[], entry: number, bars: number): number {
  if (!outLead.length || !inLead.length || bars <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < bars; i++) sum += (outLead[from + i] ?? 0) * (inLead[entry + i] ?? 0);
  return sum / bars;
}

// Above DEFAULT_PREFS.clashLimit (0.12), two vocals would be heard over each other.
const QUIET = 0.3; // a bar with lead below this has no vocals to speak of

// When and how to mix from `outgoing` into `incoming`. With no incoming
// track yet, it assumes a 16-bar blend.
export function planTransition(
  outgoing: Structure,
  incoming: Incoming | null,
  options: { cut?: boolean; energyUp?: boolean; stems?: boolean; prefs?: BlendPrefs } = {},
): TransitionPlan | null {
  const prefs = options.prefs ?? DEFAULT_PREFS;
  const avoid = new Set(prefs.avoid);
  const clashLimit = prefs.clashLimit;
  if (outgoing.bars < PHRASE_BARS) return null;
  const o = outgoing.phraseStart ?? 0;
  const hasOutro = outgoing.outroBars >= PHRASE_BARS;
  const hasIntro = incoming ? incoming.introBars >= PHRASE_BARS : true;
  const entry = incoming?.phraseStart ?? 0;
  const outLead = outgoing.lead ?? [];
  const inLead = incoming?.lead ?? [];

  const make = (style: BlendStyle, mixOutBar: number, bars: number, why: string, extra: Partial<TransitionPlan> = {}): TransitionPlan => {
    const b = Math.max(style === 'echo' ? 0.25 : 1, Math.min(bars, outgoing.bars - mixOutBar));
    const midSwap = (style === 'long' || style === 'short' || style === 'build') && vocalClash(outLead, mixOutBar, inLead, entry, b) > 0.03;
    return {
      mixOutBar,
      mixOutTime: barTime(outgoing, mixOutBar),
      bars: b,
      bassSwapBar: style === 'echo' ? 0 : style === 'build' ? b : Math.max(1, Math.round(b / 2)),
      incomingStart: incoming ? phraseEntry(incoming) : 0,
      style,
      synced: !options.cut,
      midSwap: midSwap && !options.stems,
      stemSwap: !!options.stems && style !== 'echo' && style !== 'loop',
      loopBar: null,
      why,
      ...extra,
    };
  };

  // Where to mix out for a blend of `bars`: where the outro starts; with no
  // outro, on the last phrase boundary that leaves room for the blend and a
  // little to spare (cutting the very end of a song is normal; running out
  // of song mid-blend isn't).
  const mixOutFor = (bars: number): number => {
    if (hasOutro) return outgoing.bars - outgoing.outroBars;
    const latest = outgoing.bars - Math.max(bars, 4) - 8;
    const bar = o + Math.floor((latest - o) / PHRASE_BARS) * PHRASE_BARS;
    return bar < o ? Math.max(0, outgoing.bars - bars - 4) : bar;
  };

  if (options.cut) {
    return make('echo', mixOutFor(4), 0.25, 'the tempos are too far apart to blend');
  }

  // The usual choice from the tracks' shapes.
  let style: BlendStyle = hasOutro && hasIntro ? 'long' : 'short';
  let bars: number;
  if (style === 'short') bars = hasOutro || hasIntro ? 8 : 4;
  else bars = Math.min(32, outgoing.outroBars, incoming ? Math.max(PHRASE_BARS, incoming.introBars) : 16);
  if (bars >= PHRASE_BARS) bars = Math.floor(bars / PHRASE_BARS) * PHRASE_BARS;
  let why = style === 'long' ? 'both tracks have long, quiet ends' : 'one of the tracks starts or ends at full energy';

  // A big step up in energy: build into it and drop it on the downbeat.
  if (options.energyUp && incoming && incoming.introBars >= PHRASE_BARS && !avoid.has('build')) {
    style = 'build';
    bars = Math.min(16, Math.floor(incoming.introBars / PHRASE_BARS) * PHRASE_BARS);
    why = 'the next track is much more energetic';
  }

  // What the DJ's ratings say.
  if (style === 'long' && avoid.has('long') && !avoid.has('short')) {
    style = 'short';
    bars = 8;
    why = 'you rated long blends down';
  } else if (style === 'short' && avoid.has('short') && !avoid.has('long') && (hasOutro || hasIntro)) {
    style = 'long';
    bars = PHRASE_BARS * 2;
    why = 'you rated short blends down';
  }
  if (style !== 'build') {
    // Shorter or longer, within what the tracks allow (long blends need
    // quiet ends to blend over).
    const room = style === 'long' ? Math.min(32, Math.max(outgoing.outroBars, PHRASE_BARS)) : hasOutro || hasIntro ? 16 : 8;
    if (prefs.lengthBias <= -0.5 && bars > 4) {
      bars = Math.max(4, bars / 2);
      why += ' (kept short: you rated blends too long)';
    } else if (prefs.lengthBias >= 0.5 && bars * 2 <= room) {
      bars *= 2;
      why += ' (made longer: you rated blends too short)';
    }
  }
  const mixOut = mixOutFor(bars);
  if (!incoming || vocalClash(outLead, mixOut, inLead, entry, bars) <= clashLimit) return make(style, mixOut, bars, why);
  // With stems the vocals can be swapped cleanly, however much they overlap.
  if (options.stems) return make(style, mixOut, bars, `${why}; the vocals swap on the downbeat (stems)`);

  // The vocals would clash. Try a shorter blend, or mixing a phrase earlier
  // or later, before anything more drastic.
  const options2: { bar: number; bars: number; cost: number }[] = [];
  for (const shift of [0, -PHRASE_BARS, PHRASE_BARS, -2 * PHRASE_BARS]) {
    for (let b = bars; b >= 4; b = b > PHRASE_BARS ? b - PHRASE_BARS : b / 2) {
      const bar = mixOut + shift;
      if (bar < o || bar + b > outgoing.bars) continue;
      const clash = vocalClash(outLead, bar, inLead, entry, b);
      if (clash <= clashLimit) options2.push({ bar, bars: b, cost: Math.abs(shift) / PHRASE_BARS + (bars - b) / bars + clash });
    }
  }
  options2.sort((a, b) => a.cost - b.cost);
  if (options2.length) {
    const best = options2[0];
    let s2: BlendStyle = style === 'build' ? 'build' : best.bars >= 16 ? 'long' : 'short';
    if (avoid.has(s2) && s2 !== 'build') s2 = s2 === 'long' ? 'short' : 'long';
    return make(s2, best.bar, best.bars, 'kept short or moved so the vocals don\'t overlap');
  }

  // Loop a bar of the old track that has no vocals (the most recent one in
  // the phrase before the mix point), and bring the new track in over it.
  for (let bar = mixOut - 1; !avoid.has('loop') && bar >= Math.max(o, mixOut - PHRASE_BARS); bar--) {
    if ((outLead[bar] ?? 1) < QUIET && (outgoing.intensity[bar] ?? 0) > 0.3) {
      const b = Math.min(8, Math.max(4, bars));
      return make('loop', bar + 1, b, 'the vocals would overlap, so the old track loops a bar without vocals', { loopBar: bar });
    }
  }

  // Nothing else keeps the vocals apart: echo out and drop the new track
  // (or, if the DJ doesn't like echo-outs, a very short blend).
  if (avoid.has('echo')) return make('short', mixOut, 4, 'both tracks have vocals; kept to 4 bars (you rated echo-outs down)');
  return make('echo', mixOut, 0.25, 'both tracks have vocals all the way through');
}
