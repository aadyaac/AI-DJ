// DJ controllers over Web MIDI (Chrome and Edge on a computer, Chrome on
// Android; not Safari). Plug a controller in, press Learn next to a control
// in the app and move the matching knob, fader, button or wheel. Mappings
// are saved per controller in this browser.

import type { AudioEngine } from '../audio/engine';
import { download } from '../audio/recorder';
import { SAMPLES } from '../audio/sampler';
import {
  actionFor,
  bind,
  bipolar,
  keyOf,
  learnable,
  parseMidi,
  targetInfo,
  unbind,
  type Action,
  type Mapping,
  type TargetId,
} from './mapping';

const STORE = 'ai-dj-midi';
const ENABLED = 'ai-dj-midi-on';
const TEMPO_RANGE = 0.16;

export type MidiStatus = 'off' | 'asking' | 'on' | 'denied' | 'unsupported';

export interface Activity {
  device: string;
  key: string;
  value: number;
  target: TargetId | null;
}

function loadMappings(): Record<string, Mapping> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, Mapping>;
  } catch {
    return {};
  }
}

export class Controllers {
  status: MidiStatus = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator ? 'off' : 'unsupported';
  devices: string[] = [];
  mappings: Record<string, Mapping> = loadMappings();
  learning: TargetId | null = null;
  activity: Activity | null = null;
  private access: MIDIAccess | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private readonly engine: AudioEngine,
    private readonly onMessage: (m: string) => void,
  ) {}

  // Turned on before (permission already given): reconnect quietly.
  resume(): void {
    if (this.status === 'off' && localStorage.getItem(ENABLED)) void this.enable();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  async enable(): Promise<void> {
    if (this.status === 'unsupported' || this.access) return;
    this.status = 'asking';
    this.changed();
    try {
      this.access = await navigator.requestMIDIAccess();
    } catch {
      this.status = 'denied';
      localStorage.removeItem(ENABLED);
      this.changed();
      return;
    }
    this.status = 'on';
    localStorage.setItem(ENABLED, '1');
    this.access.onstatechange = () => this.connectInputs();
    this.connectInputs();
  }

  private connectInputs(): void {
    if (!this.access) return;
    const names: string[] = [];
    this.access.inputs.forEach((input) => {
      const name = input.name ?? input.id;
      names.push(name);
      input.onmidimessage = (e) => e.data && this.handle(name, e.data);
    });
    const added = names.filter((n) => !this.devices.includes(n));
    this.devices = names;
    if (added.length) this.onMessage(`Controller connected: ${added.join(', ')}`);
    this.changed();
  }

  mapping(device: string): Mapping {
    return this.mappings[device] ?? { device, bindings: [] };
  }

  setMapping(device: string, mapping: Mapping): void {
    this.mappings = { ...this.mappings, [device]: mapping };
    localStorage.setItem(STORE, JSON.stringify(this.mappings));
    this.changed();
  }

  learn(target: TargetId | null): void {
    this.learning = this.learning === target ? null : target;
    this.changed();
  }

  forget(device: string, target: TargetId): void {
    this.setMapping(device, unbind(this.mapping(device), target));
  }

  flip(device: string, target: TargetId): void {
    const m = this.mapping(device);
    this.setMapping(device, {
      ...m,
      bindings: m.bindings.map((b) => (b.target === target ? { ...b, invert: !b.invert } : b)),
    });
  }

  handle(device: string, data: ArrayLike<number>): void {
    const msg = parseMidi(data);
    if (!msg) return;
    const key = keyOf(msg);
    if (this.learning) {
      if (!learnable(msg, this.learning)) return;
      this.setMapping(device, bind(this.mapping(device), key, this.learning));
      this.activity = { device, key, value: msg.value, target: this.learning };
      this.learning = null;
      this.changed();
      return;
    }
    const binding = this.mapping(device).bindings.find((b) => b.key === key);
    const hadMode = binding?.jogMode;
    const action = binding ? actionFor(msg, binding) : null;
    // Remember how this jog wheel counts.
    if (binding && binding.jogMode !== hadMode) this.setMapping(device, this.mapping(device));
    const before = this.activity;
    this.activity = { device, key, value: msg.value, target: binding?.target ?? null };
    if (action) this.apply(action);
    // Redraw the panel's activity light at most when the control changes.
    if (!before || before.key !== key || before.target !== this.activity.target) this.changed();
  }

  private apply(a: Action): void {
    const e = this.engine;
    const info = targetInfo(a.target);
    if (!info) return;
    const name = a.target.includes('.') ? a.target.split('.')[1] : a.target;
    const id = info.deck;
    if (a.kind === 'release') return;
    if (a.kind === 'jog') {
      if (id) e.jog(id, a.ticks);
      return;
    }
    if (a.kind === 'set') {
      const v = a.value;
      if (id) {
        const d = e.deck(id);
        switch (name) {
          case 'tempo':
            e.setTempo(id, 1 + bipolar(v) * TEMPO_RANGE);
            break;
          case 'trim':
            d.setTrim(bipolar(v));
            break;
          case 'high':
          case 'mid':
          case 'low':
            d.setEq(name, bipolar(v));
            break;
          case 'filter':
            d.setFilter(bipolar(v));
            break;
          case 'volume':
            d.setVolume(v);
            break;
        }
      } else if (name === 'crossfader') e.setCrossfader(bipolar(v));
      else if (name === 'master') e.setMasterVolume(v);
      else if (name === 'cueMix') e.headphones.setMix(v);
      else if (name === 'phones') e.headphones.setVolume(v);
      return;
    }
    // A button press.
    if (id) {
      const d = e.deck(id);
      switch (name) {
        case 'play':
          e.togglePlay(id);
          break;
        case 'cue':
          e.cue(id);
          break;
        case 'sync':
          e.toggleSync(id);
          break;
        case 'keylock':
          d.setKeyLock(!d.keyLock);
          break;
        case 'loop':
          e.toggleLoop(id);
          break;
        case 'loopHalf':
          e.resizeLoop(id, 0.5);
          break;
        case 'loopDouble':
          e.resizeLoop(id, 2);
          break;
        case 'echo':
        case 'reverb':
        case 'flanger':
        case 'gate':
          e.toggleFx(id, name);
          break;
        case 'stemVocals':
          e.toggleStem(id, 'vocals');
          break;
        case 'stemDrums':
          e.toggleStem(id, 'drums');
          break;
        case 'stemBass':
          e.toggleStem(id, 'bass');
          break;
        case 'stemMelody':
          e.toggleStem(id, 'other');
          break;
        case 'pfl':
          e.toggleCue(id);
          break;
        default:
          if (name.startsWith('hotcue')) e.hotCue(id, Number(name.slice(6)) - 1);
      }
      return;
    }
    if (name.startsWith('sample')) e.triggerSample(SAMPLES[Number(name.slice(6)) - 1].id);
    else if (name === 'auto') e.setAutoMix(!e.autoMix);
    else if (name === 'record') {
      if (e.recorder.recording) void e.stopRecording();
      else e.startRecording();
    } else if (name === 'clip') {
      void e.recorder
        .clip(60)
        .then((c) => {
          download(c.blob, c.name);
          this.onMessage(`Saved the last ${Math.round(c.seconds)} s as ${c.name}`);
        })
        .catch((err: unknown) => this.onMessage(err instanceof Error ? err.message : 'Couldn’t save a clip.'));
    }
  }
}
