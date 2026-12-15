// The mixer: two decks, a crossfader and a master output.

import { Deck, makeLoadedTrack } from './deck';
import { computePeaks } from './peaks';
import { syncTo } from './beats';
import type { TrackAnalysis } from '../types';

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly decks: [Deck, Deck];
  crossfader = 0; // -1 = all deck 1, +1 = all deck 2
  masterVolume = 0.9;
  // The deck others sync to: the one most recently started.
  leader: 1 | 2 = 1;

  private listeners = new Set<() => void>();
  private version = 0;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.master.gain.value = this.masterVolume;
    const changed = () => this.emit();
    this.decks = [new Deck(1, this.ctx, this.master, changed), new Deck(2, this.ctx, this.master, changed)];
    this.setCrossfader(0);
  }

  deck(id: 1 | 2): Deck {
    return this.decks[id - 1];
  }

  other(id: 1 | 2): Deck {
    return this.decks[id === 1 ? 1 : 0];
  }

  async loadTrack(deckId: 1 | 2, trackId: string, title: string, file: Blob, analysis: TrackAnalysis): Promise<void> {
    await this.ctx.resume();
    const buffer = await this.ctx.decodeAudioData(await file.arrayBuffer());
    const peaks = computePeaks(buffer);
    this.deck(deckId).load(makeLoadedTrack(trackId, title, analysis, buffer, peaks));
  }

  togglePlay(deckId: 1 | 2): void {
    void this.ctx.resume();
    const d = this.deck(deckId);
    d.togglePlay();
    // A synced deck lines its beats up with the master as it starts.
    if (d.playing && d.synced) this.align(deckId, true);
    // The master deck is the one others follow. It only changes when the
    // current master stops, so starting a synced deck doesn't take over.
    const current = this.deck(this.leader);
    if (d.playing && (!current.playing || current === d)) this.leader = deckId;
    if (!d.playing && this.leader === deckId && this.other(deckId).playing) this.leader = deckId === 1 ? 2 : 1;
    this.emit();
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
      { bpm: leader.track.analysis.bpm, rate: leader.rate, grid: leader.grid, position: leader.position },
      { bpm: follower.track.analysis.bpm, grid: follower.grid, position: follower.position },
    );
    follower.setRate(result.rate);
    // Beats can only be lined up while both are playing; a stopped synced
    // deck lines up when it starts.
    if (phase && leader.playing && follower.playing && Math.abs(result.seekBy) > 0.002) {
      follower.seek(follower.position + result.seekBy);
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

  setCrossfader(value: number): void {
    this.crossfader = value;
    // Equal-power curve: no dip in volume in the middle.
    const x = ((value + 1) / 2) * (Math.PI / 2);
    const t = this.ctx.currentTime;
    this.decks[0].xfade.gain.setTargetAtTime(Math.cos(x), t, 0.01);
    this.decks[1].xfade.gain.setTargetAtTime(Math.sin(x), t, 0.01);
    this.emit();
  }

  setMasterVolume(value: number): void {
    this.masterVolume = value;
    this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
    this.emit();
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
