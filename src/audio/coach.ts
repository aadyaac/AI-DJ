// The transition coach: tells the DJ when to bring in the next track and
// what to do during the blend. Pure logic over plain numbers, so it can be
// unit-tested without Web Audio.

import type { BlendPrefs } from '../library/blendRatings';
import { mixAdvice, parseCamelot, tempoDifference, MAX_TEMPO_CHANGE } from '../music/camelot';
import {
  BEATS_PER_BAR,
  CUT_LEAD_BARS,
  barAt,
  barTime,
  nextPhrase,
  planTransition,
  type BlendStyle,
  type Structure,
  type TransitionPlan,
} from './structure';

export interface DeckView {
  id: 1 | 2;
  title: string | null; // null = nothing loaded
  playing: boolean;
  position: number; // track time, seconds
  rate: number;
  synced: boolean;
  low: number; // LOW EQ knob, -1..1
  bpm: number; // track's own tempo
  camelot: string | null;
  structure: Structure | null;
  steady: boolean; // false if the tempo wanders (live drums), so syncing won't hold
  energyUp?: boolean; // (incoming deck) much more energetic than the one playing
  stems?: boolean; // split into stems and ready
}

// Too far apart in tempo, or a tempo that wanders: cut instead of blending.
export function needsCut(outBpmNow: number, out: { steady: boolean }, inc: { bpm: number; steady: boolean }): boolean {
  return tempoDifference(outBpmNow, inc.bpm) > MAX_TEMPO_CHANGE || !out.steady || !inc.steady;
}

// A blend in progress, from one playing deck into the other.
export interface ActiveTransition {
  from: 1 | 2;
  to: 1 | 2;
  startBar: number; // outgoing track's bar where the blend started
  bars: number;
  swapBar: number; // bars into the blend to swap the bass
  auto: boolean; // the app is doing the crossfader and EQ
  swapped: boolean;
  startX: number; // crossfader position when the blend started
  style: BlendStyle;
  // Bars done so far, counted on the clock (Auto sets it). The old track's
  // own bar count stands still while it loops, so it can't be used then.
  elapsedBars?: number;
}

export type CoachTone = 'idle' | 'plan' | 'soon' | 'go' | 'mix' | 'done' | 'late';

export interface CoachView {
  tone: CoachTone;
  headline: string;
  detail: string;
  tips: string[];
  countdown: number | null; // beats left (4, 3, 2, 1) in the last bar
  progress: { value: number; swapAt: number } | null; // during a blend
  // Where to mix out, in the outgoing track (for the waveform markers).
  marker: { deck: 1 | 2; start: number; end: number } | null;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// Bar to start the next track on: the planned mix-out bar, or if that has
// passed (by more than a bar), the next phrase. Null if the track is about
// to end.
export function mixTarget(out: Structure, plan: TransitionPlan, barNow: number): number | null {
  // A cut between tempos that can't be synced filters the old track out for
  // two bars first, so it needs that much warning.
  const lead = plan.style === 'echo' && !plan.synced ? CUT_LEAD_BARS : 0;
  if (barNow < plan.mixOutBar + (lead ? 0.25 : 1)) return plan.mixOutBar;
  const next = nextPhrase(out, barNow + lead);
  if (next + Math.min(plan.bars, BEATS_PER_BAR) > out.bars) {
    // No whole phrase left: any bar will do, as long as there's room to mix.
    const bar = Math.ceil(barNow + lead);
    return bar + 1 <= out.bars ? bar : null;
  }
  return next;
}

// How the blend will go, in a few words.
export function styleWords(plan: TransitionPlan): string {
  const swap = plan.stemSwap ? 'swapping the bass, and the vocals with stems' : plan.midSwap ? 'swapping the bass and vocals' : 'swapping the bass';
  switch (plan.style) {
    case 'echo':
      return plan.synced
        ? 'echo the old track out on its last beat and drop the new one on the bar'
        : 'filter the old track out for 2 bars, echo it out and drop the new one on the bar';
    case 'loop':
      return `loop a bar of the old track without vocals and blend the new one in over ${plan.bars} bars, ${swap} halfway`;
    case 'build':
      return `bring the new track in thin and build for ${plan.bars} bars, then drop it on the downbeat`;
    case 'short':
      return `quick ${plan.bars}-bar blend, ${swap} halfway`;
    default:
      return `blend for ${plan.bars} bars, ${swap} halfway`;
  }
}

function pairTips(out: DeckView, inc: DeckView, auto: boolean): string[] {
  const tips: string[] = [];
  const advice = mixAdvice(
    { bpm: out.bpm * out.rate, camelot: out.camelot ? parseCamelot(out.camelot) : null },
    { bpm: inc.bpm, camelot: inc.camelot ? parseCamelot(inc.camelot) : null },
  );
  if (advice.tempoChange > MAX_TEMPO_CHANGE) {
    tips.push(
      `The tempos are far apart (${Math.round(out.bpm * out.rate)} vs ${Math.round(inc.bpm)} BPM). A quick cut on the downbeat will sound better than a long blend.`,
    );
  } else if (!inc.synced && !auto) {
    tips.push(`Press SYNC on Deck ${inc.id} so the beats and bars line up.`);
  }
  if (advice.keyMatch === 'none' && out.camelot && inc.camelot) {
    tips.push(`The keys clash (${out.camelot} → ${inc.camelot}), so keep the blend short.`);
  }
  return tips;
}

export function coach(
  out: DeckView | null,
  inc: DeckView | null,
  active: ActiveTransition | null,
  auto: boolean,
  prefs?: BlendPrefs,
): CoachView {
  const base: CoachView = { tone: 'idle', headline: '', detail: '', tips: [], countdown: null, progress: null, marker: null };
  if (!out || !out.title || !out.structure) {
    return { ...base, headline: 'Load a track onto a deck to start', detail: 'Use the 1 and 2 buttons in your collection below.' };
  }
  const s = out.structure;
  const barNow = barAt(s, out.position);
  const beatsPerSecond = (1 / (s.barDuration / BEATS_PER_BAR)) * out.rate;

  // A blend in progress.
  if (active && inc && inc.playing && out.playing) {
    const done = active.elapsedBars ?? barNow - active.startBar;
    const value = Math.max(0, done / active.bars);
    const swapAt = active.swapBar / active.bars;
    const toSwap = active.swapBar - done;
    const left = active.bars - done;
    const progress = { value: Math.min(1, value), swapAt };
    const marker = { deck: out.id, start: barTime(s, active.startBar), end: barTime(s, active.startBar + active.bars) };
    const view = { ...base, tone: 'mix' as CoachTone, progress, marker };
    const countdown = (barsLeft: number) =>
      barsLeft > 0 && barsLeft <= 1 ? Math.ceil(barsLeft * BEATS_PER_BAR - 1e-6) : null;
    if (toSwap > 0) {
      return {
        ...view,
        headline: active.auto ? `Auto-mixing into Deck ${inc.id}` : `Blend in Deck ${inc.id}`,
        detail: active.auto
          ? `Bass swap in ${plural(Math.ceil(toSwap), 'bar')}.`
          : `Slowly bring the crossfader toward the middle. Bass swap in ${plural(Math.ceil(toSwap), 'bar')}.`,
        tips: !active.auto && inc.low > -0.5 ? [`Keep Deck ${inc.id}'s LOW turned down until the swap.`] : [],
        countdown: countdown(toSwap),
      };
    }
    if (toSwap > -1 && !active.auto) {
      return {
        ...view,
        tone: 'go',
        headline: 'Swap the bass now',
        detail: `LOW down on Deck ${out.id}, LOW up on Deck ${inc.id}.`,
      };
    }
    if (left > 0) {
      return {
        ...view,
        headline: active.auto ? `Fading out Deck ${out.id}` : `Fade out Deck ${out.id}`,
        detail: active.auto
          ? `${plural(Math.ceil(left), 'bar')} to go.`
          : `Move the crossfader over to Deck ${inc.id}. ${plural(Math.ceil(left), 'bar')} to go.`,
        tips: !active.auto && inc.low < -0.5 ? [`Deck ${inc.id}'s LOW is still down: bring it back up.`] : [],
        countdown: countdown(left),
      };
    }
    return {
      ...view,
      tone: 'done',
      headline: `Mix done: stop Deck ${out.id}`,
      detail: `Deck ${inc.id} is carrying the floor. Load the next track onto Deck ${out.id}.`,
    };
  }

  if (inc && inc.playing && out.playing) {
    return {
      ...base,
      tone: 'mix',
      headline: 'Both decks are playing',
      detail: 'Use the crossfader to choose what people hear, then stop the one you are leaving.',
    };
  }

  const cut = inc?.title ? needsCut(out.bpm * out.rate, out, inc) : false;
  const plan = planTransition(s, inc?.structure ?? null, { cut, energyUp: inc?.energyUp, stems: !!out.stems && !!inc?.stems, prefs });
  if (!plan) return { ...base, headline: `Deck ${out.id}'s track is very short`, detail: 'Mix whenever you like.' };
  const target = mixTarget(s, plan, out.playing ? barNow : 0);
  const marker =
    target === null ? null : { deck: out.id, start: barTime(s, target), end: barTime(s, Math.min(s.bars, target + plan.bars)) };

  if (!out.playing) {
    return {
      ...base,
      headline: `Press play on Deck ${out.id} to start`,
      detail: inc?.title
        ? `I'll count you in when it's time to bring in Deck ${inc.id}. Best mix-out point: ${formatClock(barTime(s, plan.mixOutBar))}.`
        : `Then load the next track onto Deck ${out.id === 1 ? 2 : 1}.`,
      marker,
    };
  }

  const otherId: 1 | 2 = out.id === 1 ? 2 : 1;
  if (target === null) {
    const remaining = (s.firstDownbeat + s.bars * s.barDuration - out.position) / out.rate;
    return {
      ...base,
      tone: 'late',
      headline: inc?.title ? `Deck ${out.id} is nearly over: start Deck ${otherId} now` : `Deck ${out.id} is nearly over`,
      detail: inc?.title
        ? `About ${formatClock(remaining)} left. Start Deck ${otherId} on the next downbeat and cut over quickly.`
        : `About ${formatClock(remaining)} left. Load something onto Deck ${otherId}.`,
    };
  }

  const targetTime = barTime(s, target);
  const secondsLeft = (targetTime - out.position) / out.rate;
  const beatsLeft = secondsLeft * beatsPerSecond;
  const barsLeft = Math.ceil(beatsLeft / BEATS_PER_BAR - 1e-6);
  const late = target !== plan.mixOutBar;

  if (!inc?.title) {
    return {
      ...base,
      tone: secondsLeft < 30 ? 'soon' : 'plan',
      headline: `Load the next track onto Deck ${otherId}`,
      detail: `${late ? 'Next phrase to mix on' : 'Best time to mix out'}: ${formatClock(targetTime)} (in ${formatClock(secondsLeft)}).`,
      marker,
    };
  }

  const tips = pairTips(out, inc, auto);
  if (auto) {
    tips.unshift(
      cut
        ? `Auto is on: ${!out.steady || !inc.steady ? "one tempo wanders, so syncing won't hold" : 'the tempos are too far apart to blend'}. It will filter Deck ${out.id} out, echo it away and drop Deck ${inc.id} on the bar.`
        : `Auto is on: Deck ${inc.id} will start by itself, synced. Plan: ${styleWords(plan)} (${plan.why}).`,
    );
  } else if (!cut) {
    if (plan.style === 'short') {
      tips.push(`One of these tracks has no quiet intro or outro, so keep the blend short (${plan.bars} bars) to avoid two vocals at once.`);
    } else if (plan.style === 'loop' && plan.loopBar !== null) {
      tips.push(`Vocals would overlap: press LOOP (4 beats) on Deck ${out.id} at ${formatClock(barTime(s, plan.loopBar))}, then bring Deck ${inc.id} in over the loop.`);
    } else if (plan.style === 'echo') {
      tips.push(`Both tracks have vocals all the way through: turn on ECHO on Deck ${out.id} on the last beat, then cut to Deck ${inc.id} on the downbeat.`);
    } else if (plan.style === 'build') {
      tips.push(`Big step up in energy: bring Deck ${inc.id} in with its FILTER turned right (thin), open it up as you go, and cut over on the downbeat.`);
    }
    if (plan.stemSwap) tips.push(`Both decks have stems: keep Deck ${inc.id}'s VOCALS muted until the swap, then mute Deck ${out.id}'s and unmute Deck ${inc.id}'s.`);
    else if (plan.midSwap && plan.style !== 'echo') tips.push(`Both have vocals in the blend: keep Deck ${inc.id}'s MID down until the swap.`);
  }
  if (!auto && !cut && inc.low > -0.5) tips.push(`Turn Deck ${inc.id}'s LOW down before you start, so the basslines don't clash.`);

  if (beatsLeft <= 0) {
    return {
      ...base,
      tone: 'go',
      headline: auto ? `Starting Deck ${inc.id}…` : `GO: press play on Deck ${inc.id}`,
      detail: plan.style === 'echo' ? 'Drop it on this bar and cut straight over.' : `${styleWords(plan)[0].toUpperCase()}${styleWords(plan).slice(1)}.`,
      tips,
      marker,
    };
  }
  return {
    ...base,
    tone: beatsLeft <= BEATS_PER_BAR ? 'soon' : secondsLeft < 30 ? 'soon' : 'plan',
    headline:
      beatsLeft <= BEATS_PER_BAR
        ? `Get ready to start Deck ${inc.id}`
        : `Start Deck ${inc.id} in ${plural(barsLeft, 'bar')}`,
    detail: `${late ? 'Missed the outro, so the next phrase is at' : 'Mix out at'} ${formatClock(targetTime)}, in ${formatClock(secondsLeft)}. ${
      plan.style === 'echo'
        ? 'Echo out and cut over on the bar.'
        : plan.style === 'loop'
          ? `Loop, then a ${plan.bars}-bar blend.`
          : plan.style === 'build'
            ? `Build for ${plan.bars} bars, then drop.`
            : plan.style === 'short'
              ? `Quick ${plan.bars}-bar blend.`
              : `Blend for ${plan.bars} bars.`
    }`,
    tips,
    countdown: beatsLeft <= BEATS_PER_BAR ? Math.ceil(beatsLeft - 1e-6) : null,
    marker,
  };
}
