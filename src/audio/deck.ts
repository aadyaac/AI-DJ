// One turntable: plays a decoded track at an adjustable speed (with key lock
// on, without changing its pitch), through its own trim, 3-band EQ, filter
// and channel fader. The audio itself is played on the audio thread by the
// deck-player worklet (player.worklet.ts).

import { beatGrid, nearestBeatTime, type BeatGrid } from './beats';
import type { Loop, PlayerCommand, PlayerEvent } from './player.worklet';
import { loadHotCues, saveHotCues } from '../library/hotCues';
import type { Peaks } from './peaks';
import { analyzeStructure, phraseEntry, type Structure } from './structure';
import type { TrackAnalysis } from '../types';
import { STEM_NAMES, type StemName, type StemSet } from './stems';

// Output channels of the deck player: the track (left, right), then the
// vocals, drums and bass stems (left, right each).
export const PLAYER_CHANNELS = 8;

export type StemLevels = Record<StemName, number>;
const ALL_ON: StemLevels = { vocals: 1, drums: 1, bass: 1, other: 1 };

export interface LoadedTrack {
  id: string;
  title: string;
  analysis: TrackAnalysis;
  buffer: AudioBuffer;
  peaks: Peaks;
  grid: BeatGrid;
  structure: Structure;
  file?: Blob; // the original file (for splitting stems with Demucs)
}

// Changes are scheduled this far ahead, so the audio thread can apply them
// at an exact sample (both decks stay in step) instead of whenever its
// message happens to arrive.
const LEAD = 0.02;

// Loudness (average RMS) every track is trimmed to on loading.
const TARGET_LOUDNESS_DB = -13;

// EQ knobs go from -1 (cut, nearly silent) to +1 (boost).
function eqDb(value: number): number {
  return value >= 0 ? value * 6 : value * 26;
}

export type ActiveLoop = Loop & { beats: number };

// Loop sizes the ½ and ×2 buttons step through, in beats.
export const LOOP_SIZES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];

export class Deck {
  readonly trim: GainNode;
  readonly low: BiquadFilterNode;
  readonly mid: BiquadFilterNode;
  readonly high: BiquadFilterNode;
  readonly filter: BiquadFilterNode; // FILTER knob: low-pass one way, high-pass the other
  readonly fader: GainNode;
  readonly xfade: GainNode;
  readonly meter: AnalyserNode;
  // Echo: a send taken before the channel fader, so its repeats ring on
  // after the track is faded out (an "echo out").
  readonly echoSend: GainNode;
  readonly echoDelay: DelayNode;

  track: LoadedTrack | null = null;
  playing = false;
  rate = 1;
  cuePoint = 0;
  quantize = true;
  keyLock = true; // tempo changes keep the pitch (like "master tempo" on a CDJ)
  synced = false; // follows the other deck's tempo and beats
  finished = false; // was mixed out of; wants a new track
  eq = { low: 0, mid: 0, high: 0 };
  filterValue = 0; // -1 (low-pass, muffled) .. 0 (off) .. +1 (high-pass, thin)
  trimValue = 0; // -1..1 => -12..+12 dB
  volume = 0.8; // channel fader 0..1
  loop: ActiveLoop | null = null;
  loopBeats = 4; // size the LOOP button sets
  hotCues: (number | null)[] = loadHotCues('');
  echoOn = false;
  reverbOn = false;
  flangerOn = false;
  gateOn = false;
  // Beat-synced effects: the gate chops on every 1/8 note (the engine
  // schedules it); the flanger sweeps once every two bars.
  readonly gate: GainNode;
  private readonly fxOut: GainNode; // the deck after its effects, before the fader
  private readonly reverbSend: GainNode;
  private readonly flangerWet: GainNode;
  private readonly flangerDry: GainNode;
  private readonly flangerLfo: OscillatorNode;
  cueOn = false; // 🎧: in the headphones
  private readonly cueSend: GainNode;
  // Stems: none, being split (progress 0..1), or playing alongside the track.
  stems: { state: 'none' } | { state: 'splitting'; progress: number; kind: 'quick' | 'hq' } | { state: 'ready'; kind: 'quick' | 'hq' } = { state: 'none' };
  stemLevels: StemLevels = { ...ALL_ON };
  // The player's output: track = other + (vocals + drums + bass), so each
  // stem's level is (its level - other's level) on top of the track at
  // other's level. All at 1 plays the track as it is.
  private readonly trackGain: GainNode;
  private readonly stemGains: GainNode[]; // vocals, drums, bass
  private readonly splitter: ChannelSplitterNode;

  private player: AudioWorkletNode | null = null; // created once the worklet has loaded
  // Fallback when the browser won't run the worklet (a phone on a plain
  // http:// address): the browser's own player, without key lock.
  private fallback: AudioBufferSourceNode | null = null;
  private playId = 0;
  private startedAt = 0; // context time when playback (re)started
  private offset = 0; // track position at startedAt

  constructor(
    readonly id: 1 | 2,
    private readonly ctx: AudioContext,
    output: AudioNode,
    private readonly onChange: () => void,
    cueBus?: AudioNode,
  ) {
    this.trim = ctx.createGain();
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 220;
    this.mid = ctx.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1000;
    this.mid.Q.value = 0.8;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 3200;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 22000;
    this.filter.Q.value = 0.9;
    this.fader = ctx.createGain();
    this.xfade = ctx.createGain();
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 1024;
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.echoDelay = ctx.createDelay(4);
    this.echoDelay.delayTime.value = 0.5;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.5;
    // Each repeat a little thinner and darker, like a tape echo.
    const tone = ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 1500;
    tone.Q.value = 0.5;
    const echoReturn = ctx.createGain();
    echoReturn.gain.value = 0.7;

    // trim → EQ → filter → gate (and flanger) → fader → crossfader → out
    this.gate = ctx.createGain();
    this.fxOut = ctx.createGain();
    this.trim
      .connect(this.low)
      .connect(this.mid)
      .connect(this.high)
      .connect(this.filter)
      .connect(this.gate)
      .connect((this.flangerDry = ctx.createGain()))
      .connect(this.fxOut)
      .connect(this.fader)
      .connect(this.xfade)
      .connect(output);
    this.fader.connect(this.meter);

    // Flanger: the deck plus a copy delayed by 1-6 ms, the delay sweeping
    // slowly, so the two comb-filter each other (the "jet plane" sweep).
    const flangerDelay = ctx.createDelay(0.02);
    flangerDelay.delayTime.value = 0.0035;
    this.flangerLfo = ctx.createOscillator();
    this.flangerLfo.frequency.value = 0.25;
    const depth = ctx.createGain();
    depth.gain.value = 0.0025;
    this.flangerLfo.connect(depth).connect(flangerDelay.delayTime);
    this.flangerLfo.start();
    const flangerFeedback = ctx.createGain();
    flangerFeedback.gain.value = 0.55;
    this.flangerWet = ctx.createGain();
    this.flangerWet.gain.value = 0;
    this.gate.connect(flangerDelay).connect(this.flangerWet).connect(this.fxOut);
    flangerDelay.connect(flangerFeedback).connect(flangerDelay);

    // Headphone cue: after the EQ, filter and effects, before the channel
    // fader, so you can hear the deck with its fader down.
    this.cueSend = ctx.createGain();
    this.cueSend.gain.value = 0;
    this.fxOut.connect(this.cueSend);
    if (cueBus) this.cueSend.connect(cueBus);
    // Echo and reverb are sends before the fader: they ring on after the
    // deck is faded out.
    this.fxOut.connect(this.echoSend).connect(this.echoDelay).connect(tone).connect(feedback).connect(this.echoDelay);
    tone.connect(echoReturn).connect(output);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0;
    const reverb = ctx.createConvolver();
    reverb.buffer = reverbImpulse(ctx, 2.8);
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.55;
    this.fxOut.connect(this.reverbSend).connect(reverb).connect(reverbReturn).connect(output);
    this.setVolume(this.volume);

    this.splitter = ctx.createChannelSplitter(PLAYER_CHANNELS);
    const pair = (first: number, gain: GainNode) => {
      const m = ctx.createChannelMerger(2);
      this.splitter.connect(m, first, 0);
      this.splitter.connect(m, first + 1, 1);
      m.connect(gain).connect(this.trim);
      return gain;
    };
    this.trackGain = pair(0, ctx.createGain());
    this.stemGains = [2, 4, 6].map((first) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      return pair(first, g);
    });
  }

  // False if this browser can't run the key lock player.
  get keyLockAvailable(): boolean {
    return this.player !== null;
  }

  // Called by the engine once the player worklet has loaded.
  attachPlayer(): void {
    if (this.player) return;
    const node = new AudioWorkletNode(this.ctx, 'deck-player', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [PLAYER_CHANNELS],
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
    });
    node.port.onmessage = (e: MessageEvent<PlayerEvent>) => {
      if (e.data.type !== 'ended' || e.data.id !== this.playId || !this.playing) return;
      // Reached the end of the track.
      this.playing = false;
      this.offset = this.duration;
      this.onChange();
    };
    node.connect(this.splitter);
    this.player = node;
  }

  private send(cmd: PlayerCommand, transfer: Transferable[] = []): void {
    this.player?.port.postMessage(cmd, transfer);
  }

  get duration(): number {
    return this.track?.buffer.duration ?? 0;
  }

  // Current position in the track, in seconds.
  get position(): number {
    if (!this.playing) return this.offset;
    // Can be a little before `offset` for the moment between asking to play
    // and the audio starting.
    return Math.min(this.duration, this.wrap(this.offset + (this.ctx.currentTime - this.startedAt) * this.rate));
  }

  // In a loop: past its end, the track carries on from its start (the audio
  // thread does exactly the same).
  private wrap(x: number): number {
    const l = this.loop;
    if (!l || x < l.end) return x;
    return l.start + ((x - l.start) % (l.end - l.start));
  }

  // Position at a given context time. The screen uses this with a smoothed
  // clock (see AudioEngine.displayTime) so waveforms move without stutter.
  positionAt(contextTime: number): number {
    if (!this.playing) return this.offset;
    return Math.max(0, Math.min(this.duration, this.wrap(this.offset + (contextTime - this.startedAt) * this.rate)));
  }

  // False if the track's tempo wanders (live drums, old recordings), so a
  // steady beat grid can't keep it in sync with another track.
  get steady(): boolean {
    return (this.track?.analysis.gridSpread ?? 0) <= 25;
  }

  // Tempo as currently playing.
  get bpm(): number {
    return this.track ? this.track.analysis.bpm * this.rate : 0;
  }

  load(track: LoadedTrack): void {
    this.stopSource();
    this.playing = false;
    this.track = track;
    // The audio thread gets its own copy of the samples.
    const channels = Array.from({ length: track.buffer.numberOfChannels }, (_, c) => track.buffer.getChannelData(c).slice());
    this.send({ type: 'load', channels }, channels.map((c) => c.buffer));
    this.finished = false;
    this.loop = null;
    this.stems = { state: 'none' };
    this.setStemLevels({ ...ALL_ON });
    this.hotCues = loadHotCues(track.id);
    this.effectsOff();
    this.setEcho(false);
    this.updateEchoTime();
    // Cue at the start of the first full phrase, which is where DJs start a
    // track so its phrases line up with the one playing.
    this.cuePoint = Math.max(0, phraseEntry(track.structure));
    this.offset = this.cuePoint;
    // Auto-gain: bring every track to about the same loudness, so the next
    // one doesn't come in much louder or quieter.
    this.setTrim(Math.max(-1, Math.min(1, (TARGET_LOUDNESS_DB - track.analysis.loudnessDb) / 12)));
    this.setFilter(0);
    this.onChange();
  }

  // The same audio with a changed analysis (the beat grid was fixed by
  // hand): carries on playing, with the new grid from now on.
  updateTrack(track: LoadedTrack): void {
    if (!this.track || this.track.id !== track.id) return;
    this.track = track;
    this.updateEchoTime();
    this.onChange();
  }

  // `at`: start at that exact context time (Auto starts the next track on
  // the bar line this way); otherwise as soon as possible.
  play(at?: number): void {
    if (!this.track || this.playing) return;
    if (this.offset >= this.duration - 0.05) this.offset = 0;
    this.startSource(at);
    this.playing = true;
    this.onChange();
  }

  pause(): void {
    if (!this.playing) return;
    this.offset = this.positionAt(this.ctx.currentTime + LEAD); // where it will stop
    this.stopSource();
    this.playing = false;
    this.onChange();
  }

  togglePlay(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  // CDJ-style cue: while playing, jump back to the cue point and stop; while
  // stopped, set the cue point here (snapped to the beat if quantize is on).
  cue(): void {
    if (!this.track) return;
    if (this.playing) {
      this.pause();
      this.offset = this.cuePoint;
    } else {
      const here = this.quantize ? nearestBeatTime(this.track.grid, this.position) : this.position;
      this.cuePoint = Math.max(0, Math.min(this.duration, here));
      this.offset = this.cuePoint;
    }
    this.onChange();
  }

  seek(time: number): void {
    if (!this.track) return;
    const t = Math.max(0, Math.min(this.duration - 0.01, time));
    if (this.loop && (t < this.loop.start || t >= this.loop.end)) this.setLoopRange(null);
    if (this.playing) {
      // `t` is where the track should be now; playback restarts LEAD later,
      // a little further on.
      this.offset = t + LEAD * this.rate;
      this.startSource(); // replaces what's playing
    } else {
      this.offset = t;
    }
    this.onChange();
  }

  setRate(rate: number): void {
    if (this.playing) {
      const at = this.ctx.currentTime + LEAD;
      this.offset = this.positionAt(at);
      this.startedAt = at;
      this.send({ type: 'rate', at, rate });
      this.fallback?.playbackRate.setValueAtTime(rate, at);
    }
    this.rate = rate;
    this.updateEchoTime();
    this.onChange();
  }

  setKeyLock(on: boolean): void {
    this.keyLock = on;
    if (this.playing) this.send({ type: 'keylock', at: this.ctx.currentTime + LEAD, on });
    this.onChange();
  }

  setQuantize(on: boolean): void {
    this.quantize = on;
    this.onChange();
  }

  // `when` (context time) makes the change happen at that exact moment,
  // sharply: the bass swap lands right on the downbeat.
  setEq(band: 'low' | 'mid' | 'high', value: number, quiet = false, when?: number): void {
    this.eq[band] = value;
    const param = this[band].gain;
    if (when !== undefined) {
      param.cancelScheduledValues(when);
      param.setTargetAtTime(eqDb(value), when, 0.003);
    } else {
      param.setTargetAtTime(eqDb(value), this.ctx.currentTime, 0.01);
    }
    if (!quiet) this.onChange();
  }

  // ---- Loops ----

  // Beat at or before `time`.
  private beatBefore(time: number): number {
    const g = this.track!.grid;
    return g.anchor + Math.floor((time - g.anchor) / g.period + 1e-6) * g.period;
  }

  // LOOP button: loop `beats` beats from the current beat, or leave the loop.
  toggleLoop(beats = this.loopBeats): void {
    if (!this.track) return;
    if (this.loop) {
      this.setLoopRange(null);
      return;
    }
    const at = this.ctx.currentTime + LEAD;
    const here = this.positionAt(at);
    const start = this.quantize ? this.beatBefore(here) : here;
    this.loopBeats = beats;
    this.setLoopRange({ start, end: start + beats * this.track.grid.period, beats });
  }

  // ½ and ×2: change the loop size (and the loop playing, keeping its start).
  resizeLoop(factor: 0.5 | 2): void {
    const i = LOOP_SIZES.indexOf(this.loopBeats);
    const next = LOOP_SIZES[Math.max(0, Math.min(LOOP_SIZES.length - 1, (i < 0 ? 4 : i) + (factor === 2 ? 1 : -1)))];
    this.loopBeats = next;
    if (this.loop && this.track) {
      this.setLoopRange({ start: this.loop.start, end: this.loop.start + next * this.track.grid.period, beats: next });
    } else {
      this.onChange();
    }
  }

  // Loop between two track times, from now on; null to leave the loop and
  // play on from wherever it is.
  setLoopRange(loop: ActiveLoop | null): void {
    if (!this.track) return;
    if (this.playing) {
      const at = this.ctx.currentTime + LEAD;
      let pos = this.positionAt(at);
      // Shrunk past where it's playing: jump back into the new, shorter loop.
      if (loop && pos >= loop.end) pos = loop.start + ((pos - loop.start) % (loop.end - loop.start));
      this.offset = pos;
      this.startedAt = at;
      this.loop = loop;
      this.send({ type: 'loop', at, loop: loop && { start: loop.start, end: loop.end } });
      const src = this.fallback;
      if (src) {
        if (loop) {
          src.loopStart = loop.start;
          src.loopEnd = loop.end;
        }
        src.loop = !!loop;
      }
    } else {
      this.loop = loop;
    }
    this.onChange();
  }

  // ---- Hot cues ----

  // Store a hot cue here (on the beat, with quantize on).
  setHotCue(i: number, time = this.position): void {
    if (!this.track) return;
    const t = this.quantize ? nearestBeatTime(this.track.grid, time) : time;
    this.hotCues = this.hotCues.map((c, k) => (k === i ? Math.max(0, Math.min(this.duration - 0.05, t)) : c));
    saveHotCues(this.track.id, this.hotCues);
    this.onChange();
  }

  clearHotCue(i: number): void {
    if (!this.track) return;
    this.hotCues = this.hotCues.map((c, k) => (k === i ? null : c));
    saveHotCues(this.track.id, this.hotCues);
    this.onChange();
  }

  // Where to jump for hot cue `i`. With quantize on and the track playing,
  // it keeps the same place within the beat, so the beat carries on without
  // a stumble (and a synced deck stays in sync).
  hotCueTarget(i: number): number | null {
    const cue = this.hotCues[i];
    if (cue === null || cue === undefined || !this.track) return null;
    if (!this.playing || !this.quantize) return cue;
    const here = this.position;
    return cue + (here - this.beatBefore(here));
  }

  // ---- Stems ----

  // False if this browser can't play stems (no audio-thread player).
  get stemsAvailable(): boolean {
    return this.player !== null;
  }

  // Stems for the loaded track (made by the engine), or null to drop them.
  setStems(set: StemSet | null): void {
    if (!this.player) return;
    const channels = set?.channels ?? null;
    this.send({ type: 'stems', channels }, channels ? channels.map((c) => c.buffer) : []);
    this.stems = set ? { state: 'ready', kind: set.kind } : { state: 'none' };
    this.setStemLevels(this.stemLevels);
  }

  // Levels 0..1 for each stem. `when`: switch at that exact context time
  // (Auto swaps the vocals on the downbeat); otherwise smoothly, now.
  setStemLevels(levels: Partial<StemLevels>, when?: number, glide = 0.01): void {
    this.stemLevels = { ...this.stemLevels, ...levels };
    const l = this.stemLevels;
    const ready = this.stems.state === 'ready';
    const t = when ?? this.ctx.currentTime;
    const set = (g: GainNode, v: number) => {
      if (when !== undefined) g.gain.cancelScheduledValues(t);
      g.gain.setTargetAtTime(v, t, when !== undefined ? Math.min(glide, 0.005) : glide);
    };
    // Without stems the track plays as it is.
    set(this.trackGain, ready ? l.other : 1);
    STEM_NAMES.slice(0, 3).forEach((name, i) => set(this.stemGains[i], ready ? l[name] - l.other : 0));
    this.onChange();
  }

  toggleStem(name: StemName): void {
    this.setStemLevels({ [name]: this.stemLevels[name] > 0.5 ? 0 : 1 });
  }

  // One metronome click at context time `when` (higher on the "one").
  click(when: number, one: boolean): void {
    const osc = this.ctx.createOscillator();
    osc.frequency.value = one ? 2000 : 1200;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(one ? 0.5 : 0.3, when + 0.001);
    env.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
    osc.connect(env).connect(this.filter);
    osc.start(when);
    osc.stop(when + 0.05);
  }

  // ---- Echo ----

  setCue(on: boolean): void {
    this.cueOn = on;
    this.cueSend.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.005);
    this.onChange();
  }

  setEcho(on: boolean, when?: number): void {
    this.echoOn = on;
    const t = when ?? this.ctx.currentTime;
    this.echoSend.gain.cancelScheduledValues(t);
    this.echoSend.gain.setTargetAtTime(on ? 1 : 0, t, 0.005);
    this.onChange();
  }

  // Repeats once a beat, at the tempo playing; the flanger sweeps once
  // every two bars.
  private updateEchoTime(): void {
    if (!this.track) return;
    const beat = this.track.grid.period / this.rate;
    this.echoDelay.delayTime.setTargetAtTime(Math.min(3.9, beat), this.ctx.currentTime, 0.05);
    this.flangerLfo.frequency.setTargetAtTime(1 / (beat * 8), this.ctx.currentTime, 0.05);
  }

  setReverb(on: boolean): void {
    this.reverbOn = on;
    this.reverbSend.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.02);
    this.onChange();
  }

  setFlanger(on: boolean): void {
    this.flangerOn = on;
    // Dry and delayed copies about equally loud (the deepest sweep), and
    // the two together no louder than the deck alone.
    this.flangerWet.gain.setTargetAtTime(on ? 0.45 : 0, this.ctx.currentTime, 0.02);
    this.flangerDry.gain.setTargetAtTime(on ? 0.6 : 1, this.ctx.currentTime, 0.02);
    this.onChange();
  }

  // The engine opens and closes the gate in time with the beat.
  setGate(on: boolean): void {
    this.gateOn = on;
    if (!on) {
      this.gate.gain.cancelScheduledValues(this.ctx.currentTime);
      this.gate.gain.setTargetAtTime(1, this.ctx.currentTime, 0.005);
    }
    this.onChange();
  }

  // Effects off (a new track, or Auto handing over).
  effectsOff(): void {
    if (this.echoOn) this.setEcho(false);
    if (this.reverbOn) this.setReverb(false);
    if (this.flangerOn) this.setFlanger(false);
    if (this.gateOn) this.setGate(false);
  }

  setFilter(value: number, quiet = false, when?: number): void {
    this.filterValue = value;
    const t = when ?? this.ctx.currentTime;
    const tau = when === undefined ? 0.01 : 0.003;
    const freq = this.filter.frequency;
    if (when !== undefined) freq.cancelScheduledValues(t);
    // The filter type can't be scheduled; it switches when the knob crosses
    // the middle, where the filter is wide open and the switch is silent.
    if (value < -0.02) {
      this.filter.type = 'lowpass';
      // 20 kHz down to about 150 Hz.
      freq.setTargetAtTime(20000 * Math.pow(150 / 20000, -value), t, tau);
    } else if (value > 0.02) {
      this.filter.type = 'highpass';
      // 20 Hz up to about 6 kHz.
      freq.setTargetAtTime(20 * Math.pow(6000 / 20, value), t, tau);
    } else if (this.filter.type === 'highpass') {
      freq.setTargetAtTime(10, t, tau);
    } else {
      freq.setTargetAtTime(22000, t, tau);
    }
    if (!quiet) this.onChange();
  }

  setTrim(value: number): void {
    this.trimValue = value;
    this.trim.gain.setTargetAtTime(10 ** ((value * 12) / 20), this.ctx.currentTime, 0.01);
    this.onChange();
  }

  setVolume(value: number): void {
    this.volume = value;
    // Squared curve feels more natural on a fader than a straight line.
    this.fader.gain.setTargetAtTime(value * value, this.ctx.currentTime, 0.01);
    this.onChange();
  }

  get grid(): BeatGrid | null {
    return this.track ? this.track.grid : null;
  }

  private startSource(when?: number): void {
    if (!this.track) return;
    const at = Math.max(this.ctx.currentTime + LEAD, when ?? 0);
    this.startedAt = at;
    this.playId++;
    if (this.player) {
      const loop = this.loop && { start: this.loop.start, end: this.loop.end };
      this.send({ type: 'play', at, position: this.offset, rate: this.rate, keyLock: this.keyLock, id: this.playId, loop });
      return;
    }
    this.stopFallback(at);
    const src = this.ctx.createBufferSource();
    src.buffer = this.track.buffer;
    src.playbackRate.value = this.rate;
    if (this.loop) {
      src.loop = true;
      src.loopStart = this.loop.start;
      src.loopEnd = this.loop.end;
    }
    src.connect(this.trim);
    const id = this.playId;
    src.onended = () => {
      if (this.fallback !== src || this.playId !== id || !this.playing) return;
      this.fallback = null;
      this.playing = false;
      this.offset = this.duration;
      this.onChange();
    };
    src.start(at, Math.max(0, this.offset));
    this.fallback = src;
  }

  private stopSource(): void {
    const at = this.ctx.currentTime + LEAD;
    this.send({ type: 'stop', at });
    this.stopFallback(at);
  }

  private stopFallback(at: number): void {
    const src = this.fallback;
    if (!src) return;
    this.fallback = null;
    src.onended = null;
    try {
      src.stop(at);
    } catch {
      // already stopped
    }
  }
}

export function makeLoadedTrack(
  id: string,
  title: string,
  analysis: TrackAnalysis,
  buffer: AudioBuffer,
  peaks: Peaks,
): LoadedTrack {
  const grid = analysis.grid ?? beatGrid(analysis.bpm, analysis.beats);
  const downbeat = analysis.downbeat ?? analysis.beats.find((b) => b >= 0) ?? grid.anchor;
  return { id, title, analysis, buffer, peaks, grid, structure: analyzeStructure(peaks, grid, downbeat, analysis.lead) };
}

// A room for the reverb: two seconds or so of decaying noise, a little
// different left and right so it sounds wide.
function reverbImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.round(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let seed = c ? 0x9e3779b9 : 0x7f4a7c15;
    for (let i = 0; i < length; i++) {
      // A small fixed random generator, so every load sounds the same.
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const noise = ((seed >>> 0) / 0xffffffff) * 2 - 1;
      const t = i / ctx.sampleRate;
      // Quick build-up, then an exponential tail.
      d[i] = noise * Math.min(1, t / 0.01) * Math.exp(-t * 2.6);
    }
  }
  return b;
}
