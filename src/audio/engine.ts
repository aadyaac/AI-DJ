// The mixer: two decks, a crossfader and a master output.

import { Deck, makeLoadedTrack } from './deck';
import playerUrl from './player.worklet.ts?worker&url';
import { MixRecorder } from './recorder';
import { Headphones } from './headphones';
import { computePeaks } from './peaks';
import { syncTo } from './beats';
import { BEATS_PER_BAR, CUT_LEAD_BARS, barAt, barTime, planTransition, type TransitionPlan } from './structure';
import { coach, mixTarget, needsCut, type ActiveTransition, type CoachView, type DeckView } from './coach';
import type { TrackAnalysis } from '../types';
import { applyGridEdit, type GridEdit } from './gridEdit';
import { Sampler, type SampleId } from './sampler';
import { learnPrefs, loadBlends, saveBlends, type BlendPrefs, type BlendProblem, type BlendRecord } from '../library/blendRatings';
import { demucsAvailable, hasSavedStems, hqStems, quickStems } from './stemSplitter';

// Jog wheel, stopped: seconds moved per tick of the wheel.
const JOG_SECONDS = 0.01;

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly recorder: MixRecorder;
  readonly headphones: Headphones;
  readonly sampler: Sampler;
  private bends = new Map<1 | 2, { base: number; timer: number }>();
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
  // The Auto blend in progress, timed on the audio clock.
  private auto: {
    plan: TransitionPlan;
    startTime: number; // context time the new track started
    barSeconds: number; // one bar at the tempo playing
    swapDone: boolean;
  } | null = null;
  // Echo out: the echo is switched on a beat before the cut (target bar).
  private echoArmed: number | null = null;
  // Auto's blends, rated by the DJ, and what Auto learned from the ratings.
  blends: BlendRecord[] = loadBlends();
  blendPrefs: BlendPrefs = learnPrefs(this.blends);
  // The blend that just finished, waiting for a rating.
  lastBlend: BlendRecord | null = null;
  // Messages for the DJ (shown at the top of the screen).
  onMessage: ((text: string) => void) | null = null;
  // Split every track into stems as it loads while Auto is on, so blends
  // can swap the vocals cleanly. Off on phones (stems take a lot of memory).
  autoStems = !(typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches);
  // Told when the DJ fixes a track's beat grid, so the library saves it.
  onTrackEdited: ((trackId: string, analysis: TrackAnalysis) => void) | null = null;
  // Decks with the beat-grid click on, and the last beat each has clicked.
  readonly metronome = new Map<1 | 2, number>();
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
    this.master.connect(limiter);
    this.headphones = new Headphones(this.ctx, limiter, () => this.emit());
    this.recorder = new MixRecorder(this.ctx, limiter, () => this.emit());
    this.master.gain.value = this.masterVolume;
    this.sampler = new Sampler(this.ctx, this.master, () => this.emit());
    const changed = () => this.emit();
    const cue = this.headphones.cueBus;
    this.decks = [new Deck(1, this.ctx, this.master, changed, cue), new Deck(2, this.ctx, this.master, changed, cue)];
    // Without the worklet (browsers only allow it on secure pages: https, or
    // this computer) the decks fall back to plain playback without key lock.
    this.ready = (this.ctx.audioWorklet ? this.ctx.audioWorklet.addModule(playerUrl) : Promise.reject(new Error('no worklet')))
      .then(() => {
        for (const d of this.decks) d.attachPlayer();
        this.recorder.attachTap();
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
    this.deck(deckId).load({ ...makeLoadedTrack(trackId, title, analysis, buffer, peaks), file });
    if (this.autoMix && this.autoStems) void this.splitStems(deckId);
  }

  // Split the track on a deck into stems: with Demucs if this computer has
  // it (or the track was split with it before), otherwise the quick split.
  async splitStems(deckId: 1 | 2, quick = false): Promise<void> {
    const d = this.deck(deckId);
    const t = d.track;
    if (!t || !d.stemsAvailable || d.stems.state !== 'none') return;
    const hq = !quick && !!t.file && ((await hasSavedStems(t.id)) || (await demucsAvailable()));
    if (d.track !== t || d.stems.state !== 'none') return;
    d.stems = { state: 'splitting', progress: 0, kind: hq ? 'hq' : 'quick' };
    this.emit();
    const progress = (p: number) => {
      if (d.track?.id !== t.id || d.stems.state !== 'splitting') return;
      d.stems = { ...d.stems, progress: p };
      this.emit();
    };
    const quickSplit = () => quickStems(t.buffer, t.analysis.lead, progress);
    try {
      let set;
      if (hq) {
        try {
          set = await hqStems(this.ctx, t.id, t.file!, t.buffer.length, progress);
        } catch (error) {
          this.onMessage?.(`Demucs couldn’t split “${t.title}” (${error instanceof Error ? error.message : error}). Using quick stems.`);
          if (d.track?.id === t.id) d.stems = { state: 'splitting', progress: 0, kind: 'quick' };
          set = await quickSplit();
        }
      } else {
        set = await quickSplit();
      }
      // Another track was loaded meanwhile.
      if (d.track?.id !== t.id) return;
      d.setStems(set);
    } catch (error) {
      if (d.track?.id === t.id) d.stems = { state: 'none' };
      this.onMessage?.(`Couldn’t split “${t.title}” into stems: ${error instanceof Error ? error.message : error}`);
    }
    this.emit();
  }

  toggleStem(deckId: 1 | 2, name: 'vocals' | 'drums' | 'bass' | 'other'): void {
    const d = this.deck(deckId);
    if (d.stems.state === 'ready') d.toggleStem(name);
  }

  // Fix the beat grid of the track on a deck. It keeps playing; a synced
  // deck lines up again with the corrected beats.
  editGrid(deckId: 1 | 2, edit: GridEdit): void {
    const d = this.deck(deckId);
    const t = d.track;
    if (!t) return;
    const analysis = applyGridEdit(t.analysis, edit);
    if (analysis === t.analysis) return;
    d.updateTrack({ ...makeLoadedTrack(t.id, t.title, analysis, t.buffer, t.peaks), file: t.file });
    if (this.metronome.has(deckId)) this.metronome.set(deckId, -Infinity);
    // The same track on the other deck gets the fix too.
    const o = this.other(deckId);
    if (o.track?.id === t.id) o.updateTrack({ ...makeLoadedTrack(t.id, t.title, analysis, o.track.buffer, o.track.peaks), file: o.track.file });
    if (d.synced) this.align(deckId, true);
    else if (o.synced) this.align(o.id, true);
    this.onTrackEdited?.(t.id, analysis);
    this.emit();
  }

  // A click on every beat of the deck's grid (higher on the "one"), to check
  // the grid by ear. It plays through the deck, so it follows its fader and
  // headphone cue.
  setMetronome(deckId: 1 | 2, on: boolean): void {
    if (on) this.metronome.set(deckId, -Infinity);
    else this.metronome.delete(deckId);
    this.emit();
  }

  private clicks(): void {
    const now = this.ctx.currentTime;
    for (const [id, last] of this.metronome) {
      const d = this.deck(id);
      const t = d.track;
      if (!t || !d.playing) continue;
      const g = t.grid;
      const pos = d.positionAt(now);
      // Beats in the next 120 ms. After a jump back (a seek or a loop
      // coming round) count again from here.
      let lastBeat = Math.floor((pos - g.anchor) / g.period) < last - 1 ? -Infinity : last;
      for (let k = Math.ceil((pos - g.anchor) / g.period); ; k++) {
        const beatTime = g.anchor + k * g.period;
        const when = now + (beatTime - pos) / d.rate;
        if (when > now + 0.12) break;
        if (k <= lastBeat || when < now) continue;
        if (d.loop && beatTime >= d.loop.end) break;
        const bars = (beatTime - t.structure.firstDownbeat) / t.structure.barDuration;
        d.click(when, Math.abs(bars - Math.round(bars)) < 0.01);
        lastBeat = k;
      }
      this.metronome.set(id, lastBeat);
    }
  }

  // `at`: start at that context time. `align`: line a synced deck's beats
  // up with the other one (Auto starts it already lined up).
  play(deckId: 1 | 2, at?: number, align = true): void {
    void this.ctx.resume();
    const d = this.deck(deckId);
    if (!d.track || d.playing) return;
    d.finished = false;
    d.play(at);
    this.recorder.markTrack(d.track.title);
    if (!this.history.some((h) => h.id === d.track!.id)) {
      this.history.push({ id: d.track.id, camelot: d.track.analysis.camelot, at: Date.now() });
    }
    // A synced deck lines its beats (and bars) up with the master as it starts.
    if (d.synced && align) this.align(deckId, true);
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
    // A new tempo replaces any jog nudge in progress.
    const bend = this.bends.get(deckId);
    if (bend) {
      clearTimeout(bend.timer);
      this.bends.delete(deckId);
    }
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

  // `when`: move it at that exact context time, sharply (a cut on the beat).
  private applyCrossfader(value: number, notify = true, when?: number): void {
    const before = this.crossfader;
    this.crossfader = value;
    // Equal-power curve: no dip in volume in the middle.
    const x = ((value + 1) / 2) * (Math.PI / 2);
    const t = when ?? this.ctx.currentTime;
    for (const [deck, gain] of [
      [this.decks[0], Math.cos(x)],
      [this.decks[1], Math.sin(x)],
    ] as const) {
      if (when !== undefined) deck.xfade.gain.cancelScheduledValues(t);
      deck.xfade.gain.setTargetAtTime(gain, t, when !== undefined ? 0.003 : 0.01);
    }
    // Auto mode moves it every few ms; only redraw the slider when it visibly moves.
    if (notify || Math.abs(Math.round(before * 50) - Math.round(value * 50)) > 0) this.emit();
  }

  // Hot cue pad: jump to it (and play), or store one here if it's empty.
  hotCue(deckId: 1 | 2, i: number): void {
    const d = this.deck(deckId);
    if (!d.track) return;
    const target = d.hotCueTarget(i);
    if (target === null) {
      d.setHotCue(i);
      return;
    }
    d.seek(target);
    if (!d.playing) this.play(deckId, undefined, false);
  }

  // Jog wheel: while playing, bend the tempo for a moment to nudge the beats
  // into line (the tempo goes back once the wheel stops); while stopped,
  // move through the track.
  jog(deckId: 1 | 2, ticks: number): void {
    const d = this.deck(deckId);
    if (!d.track || !ticks) return;
    if (!d.playing) {
      d.seek(d.position + ticks * JOG_SECONDS);
      return;
    }
    let bend = this.bends.get(deckId);
    if (bend) clearTimeout(bend.timer);
    else bend = { base: d.rate, timer: 0 };
    this.bends.set(deckId, bend);
    const b = bend;
    d.setRate(b.base * (1 + Math.max(-0.08, Math.min(0.08, ticks * 0.01))));
    b.timer = window.setTimeout(() => {
      this.bends.delete(deckId);
      d.setRate(b.base);
    }, 90);
  }

  // REC: start recording the mix, listing what's already playing.
  startRecording(): void {
    this.recorder.start();
    const playing = this.decks.filter((d) => d.playing && d.track);
    // The one you can hear most first.
    playing.sort((a, b) => b.xfade.gain.value - a.xfade.gain.value);
    for (const d of playing) this.recorder.markTrack(d.track!.title);
  }

  stopRecording() {
    return this.recorder.stop();
  }

  clearHotCue(deckId: 1 | 2, i: number): void {
    this.deck(deckId).clearHotCue(i);
  }

  toggleLoop(deckId: 1 | 2): void {
    this.deck(deckId).toggleLoop();
  }

  resizeLoop(deckId: 1 | 2, factor: 0.5 | 2): void {
    this.deck(deckId).resizeLoop(factor);
  }

  // 🎧: hear a deck in the headphones.
  toggleCue(deckId: 1 | 2): void {
    const d = this.deck(deckId);
    d.setCue(!d.cueOn);
  }

  toggleEcho(deckId: 1 | 2): void {
    const d = this.deck(deckId);
    d.setEcho(!d.echoOn);
  }

  // Sampler pad: timed sounds follow the track playing.
  triggerSample(id: SampleId): void {
    void this.ctx.resume();
    const d = this.deck(this.leader);
    const t = d.track;
    if (t && d.playing) {
      const now = this.ctx.currentTime;
      const pos = d.positionAt(now);
      const s = t.structure;
      const nextBar = now + (barTime(s, Math.ceil(barAt(s, pos) - 0.02)) - pos) / d.rate;
      this.sampler.trigger(id, t.grid.period / d.rate, nextBar);
    } else {
      this.sampler.trigger(id);
    }
  }

  // FX pads: echo, reverb, flanger, gate.
  toggleFx(deckId: 1 | 2, fx: 'echo' | 'reverb' | 'flanger' | 'gate'): void {
    const d = this.deck(deckId);
    if (fx === 'echo') d.setEcho(!d.echoOn);
    else if (fx === 'reverb') d.setReverb(!d.reverbOn);
    else if (fx === 'flanger') d.setFlanger(!d.flangerOn);
    else {
      this.gates.set(deckId, -Infinity);
      d.setGate(!d.gateOn);
    }
  }

  // The gate: open for the first half of every 1/8 note, nearly shut for
  // the second, on the deck's beat grid. Scheduled a little ahead, like the
  // metronome.
  private readonly gates = new Map<1 | 2, number>();
  private chops(): void {
    const now = this.ctx.currentTime;
    for (const d of this.decks) {
      const t = d.track;
      if (!d.gateOn || !t || !d.playing) continue;
      const step = t.grid.period / 2;
      const pos = d.positionAt(now);
      const last = this.gates.get(d.id) ?? -Infinity;
      let done = Math.floor((pos - t.grid.anchor) / step) < last - 1 ? -Infinity : last;
      for (let k = Math.floor((pos - t.grid.anchor) / step); ; k++) {
        const at = now + (t.grid.anchor + k * step - pos) / d.rate;
        if (at > now + 0.12) break;
        if (k <= done) continue;
        const g = d.gate.gain;
        const open = Math.max(now, at);
        g.setTargetAtTime(1, open, 0.002);
        g.setTargetAtTime(0.08, open + step / d.rate / 2, 0.004);
        done = k;
      }
      this.gates.set(d.id, done);
    }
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
    if (on && this.autoStems) for (const d of this.decks) if (d.track && !d.finished) void this.splitStems(d.id);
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
      stems: d.stems.state === 'ready',
    });
    const { out, inc } = this.pair();
    if (this.transition && this.auto) this.transition.elapsedBars = (t - this.auto.startTime) / this.auto.barSeconds;
    const incView = { ...view(inc), energyUp: this.energyUp(out, inc) };
    const result = coach(out.track ? view(out) : null, incView, this.transition, this.autoMix, this.blendPrefs);
    this.coachCache = { at: t, version: this.version, view: result };
    return result;
  }

  // How to mix between two loaded decks right now.
  private planFor(out: Deck, inc: Deck): TransitionPlan | null {
    if (!out.track || !inc.track) return null;
    const cut = needsCut(out.bpm, out, { bpm: inc.track.analysis.bpm, steady: inc.steady });
    const stems = out.stems.state === 'ready' && inc.stems.state === 'ready';
    return planTransition(out.track.structure, inc.track.structure, { cut, energyUp: this.energyUp(out, inc), stems, prefs: this.blendPrefs });
  }

  // The next track is much more energetic than the one playing.
  private energyUp(out: Deck, inc: Deck): boolean {
    return !!out.track && !!inc.track && inc.track.analysis.energy - out.track.analysis.energy >= 2;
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
    if (this.metronome.size) this.clicks();
    if (this.decks.some((d) => d.gateOn)) this.chops();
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
        if (before.auto) {
          this.resetDeck(this.deck(before.from));
          // Stopped before the swap: the new track's vocals come back.
          this.deck(before.to).setStemLevels({ vocals: 1 });
        }
        this.auto = null;
        this.emit();
        return;
      }
      if (this.transition.auto) this.runAutoBlend(this.transition);
      return;
    }
    if (this.autoMix) this.maybeStartAuto();
  }

  // Auto mode, before a blend: get ready, and start the next track exactly
  // on the mix-out bar.
  private maybeStartAuto(): void {
    const { out, inc } = this.pair();
    if (!out.playing || !out.track || !inc.track || inc.playing || this.needsTrack(inc)) return;
    const s = out.track.structure;
    let plan = this.planFor(out, inc);
    if (!plan) return;
    const now = this.ctx.currentTime;
    const pos = out.positionAt(now);
    const bar = barAt(s, pos);
    const target = mixTarget(s, plan, bar);
    if (target === null) return;
    // Missed the planned bar to loop: blend normally on the next phrase.
    if (plan.style === 'loop' && target !== plan.mixOutBar && !out.loop) plan = { ...plan, style: 'short', loopBar: null };

    // Loop out: repeat a bar without vocals once the old track reaches it.
    if (plan.style === 'loop' && plan.loopBar !== null && !out.loop && bar >= plan.loopBar && bar < plan.loopBar + 0.5) {
      out.setLoopRange({ start: barTime(s, plan.loopBar), end: barTime(s, plan.loopBar + 1), beats: 4 });
    }
    // Tempos too far apart: sweep a low-pass filter over the old track for
    // two bars, so it fades into the background instead of stopping dead.
    if (plan.style === 'echo' && !plan.synced && bar >= target - CUT_LEAD_BARS && bar < target) {
      out.setFilter(-0.75 * ((bar - (target - CUT_LEAD_BARS)) / CUT_LEAD_BARS), true);
    }

    // When the target bar starts, on the audio clock. While looping, the
    // track is "at" the target bar each time the loop comes round.
    const startAt = out.loop ? now + (out.loop.end - pos) / out.rate : now + (barTime(s, target) - pos) / out.rate;
    const beat = (s.barDuration / BEATS_PER_BAR) / out.rate;
    // Echo out: switch the echo on for the old track's last beat.
    if (plan.style === 'echo' && this.echoArmed !== target && startAt - now < beat + 0.1) {
      this.echoArmed = target;
      out.setEcho(true, Math.max(now, startAt - beat));
    }
    // Schedule the start a few ticks ahead, or start now if a tick came late
    // (up to a quarter of a bar after the line).
    if (startAt - now > 0.06) return;
    if (startAt < now - s.barDuration / BEATS_PER_BAR / out.rate) return;
    const at = Math.max(startAt, now + 0.03);

    const startX = this.crossfader;
    out.synced = false;
    inc.synced = plan.synced;
    if (plan.synced && inc.grid && out.grid) {
      const r = syncTo(
        { bpm: out.track.analysis.bpm, rate: out.rate, grid: out.grid, position: pos },
        { bpm: inc.track.analysis.bpm, grid: inc.grid, position: inc.cuePoint },
      );
      inc.setRate(r.rate);
    } else {
      inc.setRate(1);
    }
    // Where the new track should be at `at`: its cue (a phrase start) when
    // the line is crossed, a little further on if this tick came late.
    let inPos = inc.cuePoint + (at - startAt) * inc.rate;
    if (plan.synced && inc.grid && out.grid) {
      // Bar lines can sit a few ms off the beat grid; line up the beats exactly.
      const fix = syncTo(
        { bpm: out.track.analysis.bpm, rate: out.rate, grid: out.grid, position: out.positionAt(at) },
        { bpm: inc.track.analysis.bpm, grid: inc.grid, position: inPos },
      );
      if (Math.abs(fix.seekBy) < 0.05) inPos += fix.seekBy;
    }
    // The first beat can come a hair after the file starts: start the
    // track that much later rather than early.
    let playAt = at;
    if (inPos < 0) {
      playAt = at - inPos / inc.rate;
      inPos = 0;
    }
    inc.seek(inPos);
    const inSide = inc.id === 1 ? -1 : 1;
    switch (plan.style) {
      case 'echo':
        // Cut on the bar line: the echo of the old track's last beat rings on.
        this.applyCrossfader(inSide, true, at);
        out.setEcho(false, at);
        break;
      case 'build':
        // In thin and without bass; it builds until the drop.
        inc.setEq('low', -1);
        inc.setFilter(0.65);
        if (plan.midSwap) inc.setEq('mid', -1);
        break;
      default:
        // Bass down until the swap, so two basslines never play at once.
        inc.setEq('low', -1);
        if (plan.midSwap) inc.setEq('mid', -1);
        else if (plan.style !== 'long' && !plan.stemSwap) inc.setEq('mid', -0.6);
    }
    // With stems: the new track's vocals wait for the swap.
    if (plan.stemSwap) inc.setStemLevels({ vocals: 0 });
    this.play(inc.id, playAt, false);
    this.echoArmed = null;
    if (!this.transition) return;
    this.auto = { plan, startTime: at, barSeconds: s.barDuration / out.rate, swapDone: plan.style === 'echo' };
    Object.assign(this.transition, {
      auto: true,
      startBar: target,
      startX,
      style: plan.style,
      bars: plan.bars,
      swapBar: plan.bassSwapBar,
      swapped: plan.style === 'echo',
      elapsedBars: 0,
    });
    this.emit();
  }

  // Auto mode, during a blend: move the crossfader, swap the bass (and
  // vocals) exactly on the planned downbeat, then stop the old track.
  private runAutoBlend(tr: ActiveTransition): void {
    const out = this.deck(tr.from);
    const inc = this.deck(tr.to);
    const a = this.auto;
    if (!out.track || !a) return;
    const now = this.ctx.currentTime;
    const done = (now - a.startTime) / a.barSeconds;
    tr.elapsedBars = done;
    const p = Math.max(0, Math.min(1, done / tr.bars));
    const inSide = tr.to === 1 ? -1 : 1;
    const style = a.plan.style;

    if (style === 'long') {
      // Long blends move evenly.
      this.applyCrossfader(tr.startX + (inSide - tr.startX) * p, false);
    } else if (style === 'short' || style === 'loop') {
      // Short ones ease in and out (an S-curve).
      this.applyCrossfader(tr.startX + (inSide - tr.startX) * (p * p * (3 - 2 * p)), false);
      if (!a.plan.midSwap && !a.plan.stemSwap) {
        // The new track's mids (vocals, melody) come up over the first half,
        // and the old one's go down over the second.
        inc.setEq('mid', -0.6 * Math.max(0, 1 - p * 2), true);
        out.setEq('mid', -0.6 * Math.max(0, p * 2 - 1), true);
      }
    } else if (style === 'build') {
      // Up to the middle by three quarters of the way, opening the filter.
      this.applyCrossfader(tr.startX + (0 - tr.startX) * Math.min(1, p / 0.75), false);
      inc.setFilter(0.65 - 0.45 * p, true);
    }

    // The swap, scheduled for its exact downbeat a moment ahead.
    const swapTime = a.startTime + tr.swapBar * a.barSeconds;
    if (!a.swapDone && swapTime - now < 0.08) {
      a.swapDone = true;
      tr.swapped = true;
      const when = Math.max(now + 0.005, swapTime);
      out.setEq('low', -1, true, when);
      inc.setEq('low', 0, true, when);
      if (a.plan.midSwap) {
        out.setEq('mid', -1, true, when);
        inc.setEq('mid', 0, true, when);
      }
      if (a.plan.stemSwap) {
        out.setStemLevels({ vocals: 0 }, when);
        inc.setStemLevels({ vocals: 1 }, when);
      }
      if (style === 'build') {
        // The drop: everything to the new track at once.
        inc.setFilter(0, true, when);
        this.applyCrossfader(inSide, false, when);
      }
      this.emit();
    }

    // Echo: over a beat after the cut, once the old track is silent.
    const end = style === 'echo' ? a.startTime + a.barSeconds / BEATS_PER_BAR : a.startTime + tr.bars * a.barSeconds;
    if (now >= end) {
      this.noteBlend(out, inc, a.plan, a.startTime);
      out.pause();
      out.finished = true;
      out.setLoopRange(null);
      this.resetDeck(out);
      inc.setEq('mid', 0);
      inc.setFilter(0);
      inc.synced = false;
      this.applyCrossfader(inSide);
      this.leader = tr.to;
      this.transition = null;
      this.auto = null;
      this.emit();
    }
  }

  // Keeps a record of a finished Auto blend, to be rated.
  private noteBlend(out: Deck, inc: Deck, plan: TransitionPlan, startTime: number): void {
    if (!out.track || !inc.track) return;
    const record: BlendRecord = {
      id: crypto.randomUUID(),
      at: Date.now(),
      from: { id: out.track.id, title: out.track.title },
      to: { id: inc.track.id, title: inc.track.title },
      style: plan.style,
      bars: plan.bars,
      stems: plan.stemSwap,
    };
    if (this.recorder.recording) {
      record.recordingAt = Math.max(0, Math.round(this.recorder.seconds - (this.ctx.currentTime - startTime)));
    }
    this.blends = [...this.blends, record].slice(-500);
    saveBlends(this.blends);
    this.lastBlend = record;
  }

  // 👍 / 👎 on a blend, and what was wrong with it. Auto's next blends
  // follow the ratings.
  rateBlend(id: string, rating: 'up' | 'down' | null, problems: BlendProblem[] = []): void {
    this.blends = this.blends.map((b) => (b.id === id ? { ...b, rating: rating ?? undefined, problems: rating === 'down' ? problems : undefined } : b));
    saveBlends(this.blends);
    if (this.lastBlend?.id === id) this.lastBlend = this.blends.find((b) => b.id === id) ?? null;
    this.blendPrefs = learnPrefs(this.blends);
    this.emit();
  }

  // Forget every rating.
  resetBlendRatings(): void {
    this.blends = this.blends.map(({ rating: _r, problems: _p, ...b }) => b);
    saveBlends(this.blends);
    this.blendPrefs = learnPrefs(this.blends);
    this.emit();
  }

  // Back to neutral after Auto has used a deck's EQ, filter and echo (the
  // echo's repeats still ring out).
  private resetDeck(d: Deck): void {
    d.setEq('low', 0);
    d.setEq('mid', 0);
    d.setFilter(0);
    d.effectsOff();
    d.setStemLevels({ vocals: 1, drums: 1, bass: 1, other: 1 });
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
