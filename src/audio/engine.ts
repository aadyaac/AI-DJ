// The mixer: two decks, a crossfader and a master output.

import { Deck, makeLoadedTrack } from './deck';
import playerUrl from './player.worklet.ts?worker&url';
import { computePeaks } from './peaks';
import { syncTo } from './beats';
import { CUT_LEAD_BARS, barAt, planTransition, type TransitionPlan } from './structure';
import { coach, mixTarget, needsCut, type ActiveTransition, type CoachView, type DeckView } from './coach';
import type { TrackAnalysis } from '../types';

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly decks: [Deck, Deck];
  crossfader = 0; // -1 = all deck 1, +1 = all deck 2
  masterVolume = 0.9;
  // The deck others sync to: the one most recently started.
  leader: 1 | 2 = 1;

  // Auto mode: the app starts the next track at the right moment and does
  // the blend (crossfader and bass swap) itself.
  autoMix = false;
  // The blend in progress, if any.
  transition: ActiveTransition | null = null;
  // Tracks played this session, oldest first, with their keys (for picking
  // the next track without repeats).
  history: { id: string; camelot: string; at: number }[] = []; // at = when it started (ms)

  private listeners = new Set<() => void>();
  private version = 0;
  private clockValue = 0;
  private clockPerf = 0;
  private held = new Set<1 | 2>(); // decks being dragged on the waveform
  private coachCache: { at: number; version: number; view: CoachView } | null = null;
  // Loads the audio-thread player the decks play through.
  private readonly ready: Promise<void>;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    // A limiter on the output: two loud tracks playing together in a blend
    // would otherwise clip and distort.
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.2;
    this.master.connect(limiter).connect(this.ctx.destination);
    this.master.gain.value = this.masterVolume;
    const changed = () => this.emit();
    this.decks = [new Deck(1, this.ctx, this.master, changed), new Deck(2, this.ctx, this.master, changed)];
    // Without the worklet (browsers only allow it on secure pages: https, or
    // this computer) the decks fall back to plain playback without key lock.
    this.ready = (this.ctx.audioWorklet ? this.ctx.audioWorklet.addModule(playerUrl) : Promise.reject(new Error('no worklet')))
      .then(() => {
        for (const d of this.decks) d.attachPlayer();
      })
      .catch((error) => console.warn('Key lock unavailable, playing without it:', error));
    this.applyCrossfader(0);
    // Checks transitions and runs Auto mode. 25 ms is well under a beat.
    setInterval(() => this.tick(), 25);
  }

  deck(id: 1 | 2): Deck {
    return this.decks[id - 1];
  }

  other(id: 1 | 2): Deck {
    return this.decks[id === 1 ? 1 : 0];
  }

  async loadTrack(deckId: 1 | 2, trackId: string, title: string, file: Blob, analysis: TrackAnalysis): Promise<void> {
    await this.ready;
    await this.ctx.resume();
    const buffer = await this.ctx.decodeAudioData(await file.arrayBuffer());
    const peaks = computePeaks(buffer);
    this.deck(deckId).load(makeLoadedTrack(trackId, title, analysis, buffer, peaks));
  }

  play(deckId: 1 | 2): void {
    void this.ctx.resume();
    const d = this.deck(deckId);
    if (!d.track || d.playing) return;
    d.finished = false;
    d.play();
    if (!this.history.some((h) => h.id === d.track!.id)) {
      this.history.push({ id: d.track.id, camelot: d.track.analysis.camelot, at: Date.now() });
    }
    // A synced deck lines its beats (and bars) up with the master as it starts.
    if (d.synced) this.align(deckId, true);
    // The master deck is the one others follow. It only changes when the
    // current master stops, so starting a synced deck doesn't take over.
    const current = this.deck(this.leader);
    if (!current.playing || current === d) this.leader = deckId;
    else this.beginTransition(current.id, deckId);
    this.emit();
  }

  pause(deckId: 1 | 2): void {
    this.deck(deckId).pause();
    if (this.leader === deckId && this.other(deckId).playing) this.leader = this.other(deckId).id;
    this.endTransitionIfStopped();
    this.emit();
  }

  togglePlay(deckId: 1 | 2): void {
    if (this.deck(deckId).playing) this.pause(deckId);
    else this.play(deckId);
  }

  cue(deckId: 1 | 2): void {
    this.deck(deckId).cue();
  }

  // SYNC button: turn sync on (match tempo and beats to the other deck, and
  // keep following it) or off.
  toggleSync(deckId: 1 | 2): void {
    const deck = this.deck(deckId);
    if (deck.synced) {
      deck.synced = false;
      this.emit();
      return;
    }
    if (!deck.track || !this.other(deckId).track) return;
    deck.synced = true;
    this.other(deckId).synced = false; // only one deck follows the other
    this.align(deckId, true);
  }

  // Match a deck's tempo (and, if `phase`, its beat positions) to the other deck.
  private align(deckId: 1 | 2, phase: boolean): void {
    const follower = this.deck(deckId);
    const leader = this.other(deckId);
    if (!follower.track || !leader.track || !follower.grid || !leader.grid) return;
    const result = syncTo(
      {
        bpm: leader.track.analysis.bpm,
        rate: leader.rate,
        grid: leader.grid,
        position: leader.position,
        downbeat: leader.track.structure.firstDownbeat,
      },
      {
        bpm: follower.track.analysis.bpm,
        grid: follower.grid,
        position: follower.position,
        downbeat: follower.track.structure.firstDownbeat,
      },
    );
    follower.setRate(result.rate);
    // Beats can only be lined up while both are playing; a stopped synced
    // deck lines up when it starts.
    if (phase && leader.playing && follower.playing && Math.abs(result.seekBy) > 0.002) {
      let target = follower.position + result.seekBy;
      // Never jump before the start of the track: go one bar later instead.
      if (target < 0) target += follower.track.structure.barDuration;
      follower.seek(target);
    }
  }

  // Tempo slider. Moving a synced deck's slider turns its sync off; moving
  // the other deck's slider takes the synced deck along with it.
  setTempo(deckId: 1 | 2, rate: number): void {
    const deck = this.deck(deckId);
    if (deck.synced) deck.synced = false;
    deck.setRate(rate);
    const other = this.other(deckId);
    if (other.synced) this.align(other.id, false);
    this.emit();
  }

  // Crossfader moved by the DJ. Takes over from Auto for the current blend.
  setCrossfader(value: number): void {
    if (this.transition?.auto) this.transition.auto = false;
    this.applyCrossfader(value);
  }

  private applyCrossfader(value: number, notify = true): void {
    const before = this.crossfader;
    this.crossfader = value;
    // Equal-power curve: no dip in volume in the middle.
    const x = ((value + 1) / 2) * (Math.PI / 2);
    const t = this.ctx.currentTime;
    this.decks[0].xfade.gain.setTargetAtTime(Math.cos(x), t, 0.01);
    this.decks[1].xfade.gain.setTargetAtTime(Math.sin(x), t, 0.01);
    // Auto mode moves it every few ms; only redraw the slider when it visibly moves.
    if (notify || Math.abs(Math.round(before * 50) - Math.round(value * 50)) > 0) this.emit();
  }

  setMasterVolume(value: number): void {
    this.masterVolume = value;
    this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
    this.emit();
  }

  // Dragging the waveform: hold the record still (keeping its role as master
  // or in a blend), move it, and let it go again.
  hold(deckId: 1 | 2): boolean {
    const d = this.deck(deckId);
    const wasPlaying = d.playing;
    this.held.add(deckId);
    d.pause();
    return wasPlaying;
  }

  release(deckId: 1 | 2, resume: boolean): void {
    this.held.delete(deckId);
    const d = this.deck(deckId);
    if (resume && d.track) {
      void this.ctx.resume();
      d.play();
      // Line the beats back up: the dragged deck to the other if it's synced,
      // or the synced other deck to it.
      const other = this.other(deckId);
      if (d.synced && other.playing) this.align(deckId, true);
      else if (other.synced && other.playing) this.align(other.id, true);
    } else {
      // Let go while stopped: same as pressing pause.
      if (this.leader === deckId && this.other(deckId).playing) this.leader = this.other(deckId).id;
      this.endTransitionIfStopped();
    }
    this.emit();
  }

  setAutoMix(on: boolean): void {
    this.autoMix = on;
    if (!on && this.transition) this.transition.auto = false;
    // Turned on with nothing playing: start the music.
    if (on && !this.decks.some((d) => d.playing)) {
      const ready = this.decks.filter((d) => !this.needsTrack(d));
      const first = ready.find((d) => d.id === this.leader) ?? ready[0];
      if (first) {
        this.applyCrossfader(first.id === 1 ? -1 : 1);
        this.play(first.id);
      }
    }
    this.emit();
  }

  // A deck that wants a new track: empty, mixed out of, or played to the end.
  needsTrack(d: Deck): boolean {
    return !d.track || d.finished || (!d.playing && d.position >= d.duration - 1);
  }

  // The context time to draw the screen at: the audio clock, as heard
  // through the speakers, smoothed so it advances evenly every frame. The
  // raw clock moves in uneven steps, which made the waveforms judder.
  displayTime(): number {
    const now = performance.now();
    if (now - this.clockPerf < 2) return this.clockValue;
    let measured = this.ctx.currentTime;
    const ts = this.ctx.getOutputTimestamp?.();
    if (ts?.contextTime && ts.performanceTime) {
      measured = ts.contextTime + Math.max(0, now - ts.performanceTime) / 1000;
    }
    let value = measured;
    if (this.ctx.state === 'running' && this.clockPerf) {
      const predicted = this.clockValue + (now - this.clockPerf) / 1000;
      const error = measured - predicted;
      // Small differences are eased in; big ones (a stall) are jumped.
      value = Math.abs(error) > 0.05 ? measured : Math.max(this.clockValue, predicted + error * 0.1);
    }
    this.clockValue = value;
    this.clockPerf = now;
    return value;
  }

  // The deck being mixed out of, and the one coming in.
  pair(): { out: Deck; inc: Deck } {
    if (this.transition) return { out: this.deck(this.transition.from), inc: this.deck(this.transition.to) };
    let out = this.deck(this.leader);
    if (!out.track || (!out.playing && this.other(out.id).playing)) out = this.other(out.id);
    return { out, inc: this.other(out.id) };
  }

  // What the coach tells the DJ right now.
  coachView(): CoachView {
    const t = this.displayTime();
    // Several parts of the screen ask each frame; work it out once.
    if (this.coachCache && this.coachCache.at === t && this.coachCache.version === this.version) return this.coachCache.view;
    const view = (d: Deck): DeckView => ({
      id: d.id,
      // A deck that was just mixed out of counts as empty: load the next track.
      title: d.finished ? null : (d.track?.title ?? null),
      playing: d.playing,
      position: d.positionAt(t),
      rate: d.rate,
      synced: d.synced,
      low: d.eq.low,
      bpm: d.track?.analysis.bpm ?? 0,
      camelot: d.track?.analysis.camelot ?? null,
      structure: d.finished ? null : (d.track?.structure ?? null),
      steady: d.steady,
    });
    const { out, inc } = this.pair();
    const result = coach(out.track ? view(out) : null, view(inc), this.transition, this.autoMix);
    this.coachCache = { at: t, version: this.version, view: result };
    return result;
  }

  // How to mix between two loaded decks right now.
  private planFor(out: Deck, inc: Deck): TransitionPlan | null {
    if (!out.track || !inc.track) return null;
    const cut = needsCut(out.bpm, out, { bpm: inc.track.analysis.bpm, steady: inc.steady });
    return planTransition(out.track.structure, inc.track.structure, { cut });
  }

  private beginTransition(from: 1 | 2, to: 1 | 2): void {
    const out = this.deck(from);
    const inc = this.deck(to);
    if (!out.track || !inc.track) return;
    const plan = this.planFor(out, inc);
    if (!plan) return;
    const bar = barAt(out.track.structure, out.position);
    // Started close to a bar line (as a synced deck does): count from the bar.
    const startBar = Math.abs(bar - Math.round(bar)) < 0.25 ? Math.round(bar) : bar;
    this.transition = {
      from,
      to,
      startBar,
      bars: plan.bars,
      swapBar: plan.bassSwapBar,
      auto: false,
      swapped: false,
      startX: this.crossfader,
      style: plan.style,
    };
  }

  private endTransitionIfStopped(): void {
    const tr = this.transition;
    if (!tr) return;
    const from = this.deck(tr.from);
    const to = this.deck(tr.to);
    if (from.playing && to.playing) return;
    this.transition = null;
    if (to.playing) {
      this.leader = tr.to;
      from.finished = true;
    }
  }

  private tick(): void {
    if (this.held.size) return;
    const leader = this.deck(this.leader);
    const other = this.other(this.leader);
    if (!leader.playing && other.playing) {
      // The master track ended by itself.
      this.leader = other.id;
      this.emit();
    } else if (
      this.autoMix &&
      !leader.playing &&
      !other.playing &&
      leader.track &&
      leader.position >= leader.duration - 0.5 &&
      !this.needsTrack(other)
    ) {
      // The track ran out before Auto could mix (it was turned on too late,
      // or the track was too short): keep the music going.
      leader.finished = true;
      other.seek(other.cuePoint);
      other.synced = false;
      this.applyCrossfader(other.id === 1 ? -1 : 1);
      this.play(other.id);
      return;
    }
    if (this.transition) {
      const before = this.transition;
      this.endTransitionIfStopped();
      if (!this.transition) {
        if (before.auto) this.deck(before.from).setEq('low', 0);
        this.emit();
        return;
      }
      if (this.transition.auto) this.runAutoBlend(this.transition);
      return;
    }
    if (this.autoMix) this.maybeStartAuto();
  }

  // Auto mode, before a blend: start the next track on the mix-out bar.
  private maybeStartAuto(): void {
    const { out, inc } = this.pair();
    if (!out.playing || !out.track || inc.playing || this.needsTrack(inc)) return;
    const s = out.track.structure;
    const plan = this.planFor(out, inc);
    if (!plan) return;
    const bar = barAt(s, out.position);
    const target = mixTarget(s, plan, bar);
    if (target === null) return;
    if (plan.style === 'cut' && bar >= target - CUT_LEAD_BARS && bar < target) {
      // Before a cut: sweep a low-pass filter over the old track, so it
      // fades into the background instead of stopping dead.
      out.setFilter(-0.75 * ((bar - (target - CUT_LEAD_BARS)) / CUT_LEAD_BARS), true);
      return;
    }
    if (bar < target || bar > target + 0.25) return;
    const startX = this.crossfader;
    inc.seek(inc.cuePoint);
    out.synced = false;
    if (plan.style === 'cut') {
      // Too different to sync: play it at its own speed.
      inc.synced = false;
      inc.setRate(1);
    } else {
      inc.synced = true;
      // Bass down until the swap, so two basslines never play at once; on
      // a short blend, the vocals and melody come in gradually too.
      inc.setEq('low', -1);
      if (plan.style === 'short') inc.setEq('mid', -0.6);
    }
    this.play(inc.id);
    if (this.transition) {
      this.transition.auto = true;
      this.transition.startBar = target;
      this.transition.startX = startX;
      this.transition.style = plan.style;
      if (plan.style === 'cut') {
        // Over in one beat.
        this.transition.bars = 0.25;
        this.transition.swapBar = 0;
        this.transition.swapped = true;
      }
      this.emit();
    }
  }

  // Auto mode, during a blend: crossfade, swap the bass halfway, then stop
  // the old track.
  private runAutoBlend(tr: ActiveTransition): void {
    const out = this.deck(tr.from);
    const inc = this.deck(tr.to);
    if (!out.track) return;
    const done = barAt(out.track.structure, out.position) - tr.startBar;
    const p = Math.max(0, Math.min(1, done / tr.bars));
    const inSide = tr.to === 1 ? -1 : 1;
    // Long blends move evenly; short ones ease in and out (an S-curve).
    const shaped = tr.style === 'long' ? p : p * p * (3 - 2 * p);
    this.applyCrossfader(tr.startX + (inSide - tr.startX) * shaped, false);
    if (tr.style === 'short') {
      // Bring the new track's mids (vocals, melody) up over the first half,
      // and take the old one's down over the second.
      inc.setEq('mid', -0.6 * Math.max(0, 1 - p * 2), true);
      out.setEq('mid', -0.6 * Math.max(0, p * 2 - 1), true);
    }
    if (!tr.swapped && done >= tr.swapBar) {
      tr.swapped = true;
      out.setEq('low', -1);
      inc.setEq('low', 0);
    }
    if (p >= 1) {
      out.pause();
      out.finished = true;
      out.setEq('low', 0);
      out.setEq('mid', 0);
      out.setFilter(0);
      inc.setEq('mid', 0);
      inc.synced = false;
      this.applyCrossfader(inSide);
      this.leader = tr.to;
      this.transition = null;
      this.emit();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private emit(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
}
