// The sampler: four DJ sounds to play over the mix. They're synthesized
// here, not recordings, so there's nothing to license:
//   HORN   an air horn (three short blasts)
//   SIREN  a dub siren, sweeping up and down for two bars
//   RISER  white noise rising over four bars, ending on the downbeat
//   ZAP    a laser zap
// Tap a pad to play it; tap again while it plays to stop it. Timed sounds
// follow the tempo of the track playing.

export const SAMPLES = [
  { id: 'horn', label: 'HORN', color: '#ff7a59' },
  { id: 'siren', label: 'SIREN', color: '#ffd166' },
  { id: 'riser', label: 'RISER', color: '#b388ff' },
  { id: 'zap', label: 'ZAP', color: '#4dd8ff' },
] as const;

export type SampleId = (typeof SAMPLES)[number]['id'];

interface Playing {
  stop: (when: number) => void;
  ends: number; // context time
}

export class Sampler {
  readonly output: GainNode;
  private readonly playing = new Map<SampleId, Playing>();
  private noise: AudioBuffer | null = null;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    private readonly onChange: () => void,
  ) {
    this.output = ctx.createGain();
    this.output.gain.value = 0.5;
    this.output.connect(destination);
  }

  isPlaying(id: SampleId): boolean {
    const p = this.playing.get(id);
    return !!p && p.ends > this.ctx.currentTime;
  }

  // `beat`: seconds per beat of the music playing (for timed sounds);
  // `nextBar`: when the next bar starts, if a track is playing.
  trigger(id: SampleId, beat = 0.5, nextBar?: number): void {
    const now = this.ctx.currentTime;
    if (this.isPlaying(id)) {
      this.playing.get(id)!.stop(now);
      this.playing.delete(id);
      this.onChange();
      return;
    }
    const p =
      id === 'horn' ? this.horn(now) : id === 'siren' ? this.siren(now, beat) : id === 'riser' ? this.riser(now, beat, nextBar) : this.zap(now);
    this.playing.set(id, p);
    this.onChange();
    // Light the pad until the sound ends.
    setTimeout(() => {
      if (this.playing.get(id) === p) this.playing.delete(id);
      this.onChange();
    }, (p.ends - now) * 1000 + 50);
  }

  private voice(): { gain: GainNode; nodes: AudioScheduledSourceNode[]; stop: (when: number) => void } {
    const gain = this.ctx.createGain();
    gain.connect(this.output);
    const nodes: AudioScheduledSourceNode[] = [];
    return {
      gain,
      nodes,
      stop: (when) => {
        gain.gain.cancelScheduledValues(when);
        gain.gain.setTargetAtTime(0, when, 0.02);
        for (const n of nodes) n.stop(when + 0.2);
      },
    };
  }

  // Three blasts of a bright, slightly out-of-tune brass chord.
  private horn(t0: number): Playing {
    const v = this.voice();
    const tone = this.ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 1400;
    tone.Q.value = 0.7;
    const drive = this.ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 1024 }, (_, i) => Math.tanh(((i / 1023) * 2 - 1) * 3));
    const pre = this.ctx.createGain();
    pre.connect(drive).connect(tone).connect(v.gain);
    const blasts = [
      [0, 0.12],
      [0.17, 0.12],
      [0.34, 0.65],
    ];
    const end = t0 + 1.05;
    for (const f of [440, 443.5, 554, 557]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.92, t0);
      for (const [start] of blasts) {
        o.frequency.setValueAtTime(f * 0.92, t0 + start);
        o.frequency.exponentialRampToValueAtTime(f, t0 + start + 0.05);
      }
      o.connect(pre);
      o.start(t0);
      o.stop(end);
      v.nodes.push(o);
    }
    pre.gain.value = 0.25;
    const g = v.gain.gain;
    g.setValueAtTime(0, t0);
    for (const [start, len] of blasts) {
      g.setTargetAtTime(0.9, t0 + start, 0.005);
      g.setTargetAtTime(0, t0 + start + len, 0.02);
    }
    return { stop: v.stop, ends: end };
  }

  // Up and down, once a beat, for two bars.
  private siren(t0: number, beat: number): Playing {
    const v = this.voice();
    const o = this.ctx.createOscillator();
    o.type = 'square';
    const lfo = this.ctx.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.value = 1 / beat;
    const depth = this.ctx.createGain();
    depth.gain.value = 300;
    o.frequency.value = 700;
    lfo.connect(depth).connect(o.frequency);
    const soft = this.ctx.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 2500;
    o.connect(soft).connect(v.gain);
    const len = beat * 8;
    const g = v.gain.gain;
    g.setValueAtTime(0, t0);
    g.setTargetAtTime(0.3, t0, 0.01);
    g.setTargetAtTime(0, t0 + len - 0.1, 0.05);
    for (const n of [o, lfo]) {
      n.start(t0);
      n.stop(t0 + len + 0.3);
      v.nodes.push(n);
    }
    return { stop: v.stop, ends: t0 + len };
  }

  // Noise through a rising filter, getting louder, for four bars (or up to
  // the next bar line after that, so it lands on a downbeat).
  private riser(t0: number, beat: number, nextBar?: number): Playing {
    const v = this.voice();
    if (!this.noise) {
      const n = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = n;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.5;
    let len = beat * 16;
    if (nextBar !== undefined && nextBar > t0) len = nextBar - t0 + Math.ceil((len - (nextBar - t0)) / (beat * 4) - 1e-6) * beat * 4;
    bp.frequency.setValueAtTime(300, t0);
    bp.frequency.exponentialRampToValueAtTime(9000, t0 + len);
    src.connect(bp).connect(v.gain);
    const g = v.gain.gain;
    g.setValueAtTime(0.08, t0);
    g.exponentialRampToValueAtTime(0.7, t0 + len);
    g.setTargetAtTime(0, t0 + len, 0.01);
    src.start(t0);
    src.stop(t0 + len + 0.2);
    v.nodes.push(src);
    return { stop: v.stop, ends: t0 + len };
  }

  // A falling "pew".
  private zap(t0: number): Playing {
    const v = this.voice();
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(2400, t0);
    o.frequency.exponentialRampToValueAtTime(120, t0 + 0.35);
    o.connect(v.gain);
    const g = v.gain.gain;
    g.setValueAtTime(0.6, t0);
    g.exponentialRampToValueAtTime(0.001, t0 + 0.4);
    o.start(t0);
    o.stop(t0 + 0.45);
    v.nodes.push(o);
    return { stop: v.stop, ends: t0 + 0.4 };
  }
}
