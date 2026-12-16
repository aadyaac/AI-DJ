// Runs on the audio thread: plays one deck's track through the Stretcher.
// The deck sends commands stamped with the context time they should happen
// at, and they're applied at that exact sample, so beat-synced decks stay
// locked together.

import { Stretcher } from './stretch';
import './tap.worklet'; // the mix tap lives in the same module

export type PlayerCommand =
  | { type: 'load'; channels: Float32Array[] }
  | { type: 'stems'; channels: Int16Array[] | null } // vocals, drums, bass (L, R each) on outputs 2-7
  | { type: 'play'; at: number; position: number; rate: number; keyLock: boolean; id: number; loop: Loop | null }
  | { type: 'stop'; at: number }
  | { type: 'rate'; at: number; rate: number }
  | { type: 'keylock'; at: number; on: boolean }
  | { type: 'loop'; at: number; loop: Loop | null };

// Loop points in track time (seconds).
export interface Loop {
  start: number;
  end: number;
}

export type PlayerEvent = { type: 'ended'; id: number };

// Types for the audio worklet global scope (not in the DOM typings).
declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

type Timed = Exclude<PlayerCommand, { type: 'load' } | { type: 'stems' }>;

class DeckPlayer extends AudioWorkletProcessor {
  private stretcher: Stretcher | null = null;
  private playing = false;
  private playId = 0;
  private queue: Timed[] = [];

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<PlayerCommand>) => {
      const cmd = e.data;
      if (cmd.type === 'load') {
        this.stretcher = new Stretcher(cmd.channels);
        this.playing = false;
        this.queue = [];
      } else if (cmd.type === 'stems') {
        this.stretcher?.setStems(cmd.channels);
      } else {
        this.queue.push(cmd);
        this.queue.sort((a, b) => a.at - b.at);
      }
    };
  }

  private apply(cmd: Timed, frame: number): void {
    const s = this.stretcher;
    if (!s) return;
    // A command that arrived late is applied now, as if it had been on time.
    const late = Math.max(0, frame - Math.round(cmd.at * sampleRate));
    switch (cmd.type) {
      case 'play':
        s.setLoop(null);
        s.start(cmd.position * sampleRate, cmd.rate, cmd.keyLock);
        if (cmd.loop) s.setLoop({ start: cmd.loop.start * sampleRate, end: cmd.loop.end * sampleRate });
        if (late) s.skip(late);
        this.playing = true;
        this.playId = cmd.id;
        break;
      case 'stop':
        this.playing = false;
        break;
      case 'rate':
        s.setRate(cmd.rate);
        break;
      case 'keylock':
        s.setKeyLock(cmd.on);
        break;
      case 'loop':
        s.setLoop(cmd.loop && { start: cmd.loop.start * sampleRate, end: cmd.loop.end * sampleRate });
        break;
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const size = out[0].length;
    let done = 0;
    while (done < size) {
      const frame = currentFrame + done;
      // Apply every command due by this sample.
      while (this.queue.length && Math.round(this.queue[0].at * sampleRate) <= frame) {
        this.apply(this.queue.shift()!, frame);
      }
      // Play up to the next command in this block, or the end of the block.
      let until = size;
      if (this.queue.length) {
        const next = Math.round(this.queue[0].at * sampleRate) - currentFrame;
        if (next < size) until = next;
      }
      const n = until - done;
      if (this.playing && this.stretcher) {
        if (!this.stretcher.render(out, n, done)) {
          this.playing = false;
          this.port.postMessage({ type: 'ended', id: this.playId } satisfies PlayerEvent);
        }
      } else {
        for (const ch of out) ch.fill(0, done, until);
      }
      done = until;
    }
    return true;
  }
}

registerProcessor('deck-player', DeckPlayer);
