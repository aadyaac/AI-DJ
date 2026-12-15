// One turntable: plays a decoded track at an adjustable speed, through its
// own trim, 3-band EQ and channel fader.

import { beatGrid, nearestBeatTime, type BeatGrid } from './beats';
import type { Peaks } from './peaks';
import { analyzeStructure, phraseEntry, type Structure } from './structure';
import type { TrackAnalysis } from '../types';

export interface LoadedTrack {
  id: string;
  title: string;
  analysis: TrackAnalysis;
  buffer: AudioBuffer;
  peaks: Peaks;
  grid: BeatGrid;
  structure: Structure;
}

// Loudness (average RMS) every track is trimmed to on loading.
const TARGET_LOUDNESS_DB = -13;

// EQ knobs go from -1 (cut, nearly silent) to +1 (boost).
function eqDb(value: number): number {
  return value >= 0 ? value * 6 : value * 26;
}

export class Deck {
  readonly trim: GainNode;
  readonly low: BiquadFilterNode;
  readonly mid: BiquadFilterNode;
  readonly high: BiquadFilterNode;
  readonly filter: BiquadFilterNode; // FILTER knob: low-pass one way, high-pass the other
  readonly fader: GainNode;
  readonly xfade: GainNode;
  readonly meter: AnalyserNode;

  track: LoadedTrack | null = null;
  playing = false;
  rate = 1;
  cuePoint = 0;
  quantize = true;
  synced = false; // follows the other deck's tempo and beats
  finished = false; // was mixed out of; wants a new track
  eq = { low: 0, mid: 0, high: 0 };
  filterValue = 0; // -1 (low-pass, muffled) .. 0 (off) .. +1 (high-pass, thin)
  trimValue = 0; // -1..1 => -12..+12 dB
  volume = 0.8; // channel fader 0..1

  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0; // context time when playback (re)started
  private offset = 0; // track position at startedAt

  constructor(
    readonly id: 1 | 2,
    private readonly ctx: AudioContext,
    output: AudioNode,
    private readonly onChange: () => void,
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

    this.trim
      .connect(this.low)
      .connect(this.mid)
      .connect(this.high)
      .connect(this.filter)
      .connect(this.fader)
      .connect(this.xfade)
      .connect(output);
    this.fader.connect(this.meter);
    this.setVolume(this.volume);
  }

  get duration(): number {
    return this.track?.buffer.duration ?? 0;
  }

  // Current position in the track, in seconds.
  get position(): number {
    if (!this.playing) return this.offset;
    return Math.min(this.duration, this.offset + (this.ctx.currentTime - this.startedAt) * this.rate);
  }

  // Position at a given context time. The screen uses this with a smoothed
  // clock (see AudioEngine.displayTime) so waveforms move without stutter.
  positionAt(contextTime: number): number {
    if (!this.playing) return this.offset;
    return Math.max(0, Math.min(this.duration, this.offset + (contextTime - this.startedAt) * this.rate));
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
    this.finished = false;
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

  play(): void {
    if (!this.track || this.playing) return;
    if (this.offset >= this.duration - 0.05) this.offset = 0;
    this.startSource();
    this.playing = true;
    this.onChange();
  }

  pause(): void {
    if (!this.playing) return;
    this.offset = this.position;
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
    if (this.playing) {
      this.stopSource();
      this.offset = t;
      this.startSource();
    } else {
      this.offset = t;
    }
    this.onChange();
  }

  setRate(rate: number): void {
    if (this.playing) {
      this.offset = this.position;
      this.startedAt = this.ctx.currentTime;
    }
    this.rate = rate;
    this.source?.playbackRate.setValueAtTime(rate, this.ctx.currentTime);
    this.onChange();
  }

  setQuantize(on: boolean): void {
    this.quantize = on;
    this.onChange();
  }

  setEq(band: 'low' | 'mid' | 'high', value: number, quiet = false): void {
    this.eq[band] = value;
    this[band].gain.setTargetAtTime(eqDb(value), this.ctx.currentTime, 0.01);
    if (!quiet) this.onChange();
  }

  setFilter(value: number, quiet = false): void {
    this.filterValue = value;
    const t = this.ctx.currentTime;
    if (value < -0.02) {
      this.filter.type = 'lowpass';
      // 20 kHz down to about 150 Hz.
      this.filter.frequency.setTargetAtTime(20000 * Math.pow(150 / 20000, -value), t, 0.01);
    } else if (value > 0.02) {
      this.filter.type = 'highpass';
      // 20 Hz up to about 6 kHz.
      this.filter.frequency.setTargetAtTime(20 * Math.pow(6000 / 20, value), t, 0.01);
    } else {
      this.filter.type = 'lowpass';
      this.filter.frequency.setTargetAtTime(22000, t, 0.01);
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

  private startSource(): void {
    if (!this.track) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.track.buffer;
    src.playbackRate.value = this.rate;
    src.connect(this.trim);
    src.onended = () => {
      if (this.source !== src) return;
      // Reached the end of the track.
      this.source = null;
      this.playing = false;
      this.offset = this.duration;
      this.onChange();
    };
    this.startedAt = this.ctx.currentTime;
    src.start(0, this.offset);
    this.source = src;
  }

  private stopSource(): void {
    if (!this.source) return;
    const src = this.source;
    this.source = null;
    src.onended = null;
    try {
      src.stop();
    } catch {
      // already stopped
    }
    src.disconnect();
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
  return { id, title, analysis, buffer, peaks, grid, structure: analyzeStructure(peaks, grid, downbeat) };
}
