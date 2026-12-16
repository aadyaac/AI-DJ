// DJ controller mappings: which knob, fader, button or jog wheel on a MIDI
// controller drives which control in the app. Pure functions, no Web MIDI,
// so they can be tested; controller.ts connects them to the browser.

export type DeckTarget =
  | 'play'
  | 'cue'
  | 'sync'
  | 'keylock'
  | 'hotcue1'
  | 'hotcue2'
  | 'hotcue3'
  | 'hotcue4'
  | 'loop'
  | 'loopHalf'
  | 'loopDouble'
  | 'echo'
  | 'reverb'
  | 'flanger'
  | 'gate'
  | 'stemVocals'
  | 'stemDrums'
  | 'stemBass'
  | 'stemMelody'
  | 'pfl'
  | 'tempo'
  | 'jog'
  | 'trim'
  | 'high'
  | 'mid'
  | 'low'
  | 'filter'
  | 'volume';

export type GlobalTarget =
  | 'crossfader'
  | 'master'
  | 'cueMix'
  | 'phones'
  | 'auto'
  | 'record'
  | 'clip'
  | 'sample1'
  | 'sample2'
  | 'sample3'
  | 'sample4';

export type TargetId = `${1 | 2}.${DeckTarget}` | GlobalTarget;

type Kind = 'button' | 'absolute' | 'jog';

const DECK_TARGETS: { id: DeckTarget; label: string; kind: Kind }[] = [
  { id: 'play', label: 'Play / pause', kind: 'button' },
  { id: 'cue', label: 'Cue', kind: 'button' },
  { id: 'sync', label: 'Sync', kind: 'button' },
  { id: 'keylock', label: 'Key lock', kind: 'button' },
  { id: 'hotcue1', label: 'Hot cue 1', kind: 'button' },
  { id: 'hotcue2', label: 'Hot cue 2', kind: 'button' },
  { id: 'hotcue3', label: 'Hot cue 3', kind: 'button' },
  { id: 'hotcue4', label: 'Hot cue 4', kind: 'button' },
  { id: 'loop', label: 'Loop on/off', kind: 'button' },
  { id: 'loopHalf', label: 'Loop ½', kind: 'button' },
  { id: 'loopDouble', label: 'Loop ×2', kind: 'button' },
  { id: 'echo', label: 'Echo', kind: 'button' },
  { id: 'reverb', label: 'Reverb', kind: 'button' },
  { id: 'flanger', label: 'Flanger', kind: 'button' },
  { id: 'gate', label: 'Gate', kind: 'button' },
  { id: 'stemVocals', label: 'Stem: vocals on/off', kind: 'button' },
  { id: 'stemDrums', label: 'Stem: drums on/off', kind: 'button' },
  { id: 'stemBass', label: 'Stem: bass on/off', kind: 'button' },
  { id: 'stemMelody', label: 'Stem: melody on/off', kind: 'button' },
  { id: 'pfl', label: 'Headphones 🎧', kind: 'button' },
  { id: 'jog', label: 'Jog wheel', kind: 'jog' },
  { id: 'tempo', label: 'Tempo fader', kind: 'absolute' },
  { id: 'trim', label: 'Trim', kind: 'absolute' },
  { id: 'high', label: 'EQ high', kind: 'absolute' },
  { id: 'mid', label: 'EQ mid', kind: 'absolute' },
  { id: 'low', label: 'EQ low', kind: 'absolute' },
  { id: 'filter', label: 'Filter', kind: 'absolute' },
  { id: 'volume', label: 'Channel fader', kind: 'absolute' },
];

const GLOBAL_TARGETS: { id: GlobalTarget; label: string; kind: Kind }[] = [
  { id: 'crossfader', label: 'Crossfader', kind: 'absolute' },
  { id: 'master', label: 'Master volume', kind: 'absolute' },
  { id: 'cueMix', label: 'Headphones cue/mix', kind: 'absolute' },
  { id: 'phones', label: 'Headphones level', kind: 'absolute' },
  { id: 'auto', label: 'Auto on/off', kind: 'button' },
  { id: 'record', label: 'Record on/off', kind: 'button' },
  { id: 'clip', label: 'Save a clip', kind: 'button' },
  { id: 'sample1', label: 'Sampler: horn', kind: 'button' },
  { id: 'sample2', label: 'Sampler: siren', kind: 'button' },
  { id: 'sample3', label: 'Sampler: riser', kind: 'button' },
  { id: 'sample4', label: 'Sampler: zap', kind: 'button' },
];

export interface TargetInfo {
  id: TargetId;
  label: string;
  kind: Kind;
  deck: 1 | 2 | null;
}

export const TARGETS: TargetInfo[] = [
  ...([1, 2] as const).flatMap((deck) =>
    DECK_TARGETS.map((t) => ({ id: `${deck}.${t.id}` as TargetId, label: t.label, kind: t.kind, deck })),
  ),
  ...GLOBAL_TARGETS.map((t) => ({ ...t, deck: null })),
];

const BY_ID = new Map(TARGETS.map((t) => [t.id, t]));

export function targetInfo(id: TargetId): TargetInfo | undefined {
  return BY_ID.get(id);
}

// ---- MIDI messages ----

export interface MidiMessage {
  type: 'note' | 'cc';
  channel: number; // 0..15
  number: number; // note or controller number
  value: number; // 0..127 (velocity; 0 for a note off)
}

export function parseMidi(data: ArrayLike<number>): MidiMessage | null {
  if (data.length < 3) return null;
  const status = data[0] & 0xf0;
  const channel = data[0] & 0x0f;
  if (status === 0x90) return { type: 'note', channel, number: data[1], value: data[2] };
  if (status === 0x80) return { type: 'note', channel, number: data[1], value: 0 };
  if (status === 0xb0) return { type: 'cc', channel, number: data[1], value: data[2] };
  return null;
}

// What identifies a control on the controller: "note:0:11", "cc:1:19".
export function keyOf(m: Pick<MidiMessage, 'type' | 'channel' | 'number'>): string {
  return `${m.type}:${m.channel}:${m.number}`;
}

export function describeKey(key: string): string {
  const [type, channel, number] = key.split(':');
  return `${type === 'note' ? 'Note' : 'CC'} ${number} · ch ${Number(channel) + 1}`;
}

// ---- Mappings ----

// Jog wheels send how far they turned, not where they are, in one of two
// ways: 'twos' (1 = one tick forward, 127 = one back) or 'offset'
// (65 = one forward, 63 = one back).
export type JogMode = 'twos' | 'offset';

export interface Binding {
  key: string;
  target: TargetId;
  invert?: boolean;
  jogMode?: JogMode;
}

export interface Mapping {
  device: string;
  bindings: Binding[];
}

// Bind a control to a target. Each control drives one target, and each
// target is driven by one control.
export function bind(mapping: Mapping, key: string, target: TargetId): Mapping {
  const bindings = mapping.bindings.filter((b) => b.key !== key && b.target !== target);
  return { ...mapping, bindings: [...bindings, { key, target }] };
}

export function unbind(mapping: Mapping, target: TargetId): Mapping {
  return { ...mapping, bindings: mapping.bindings.filter((b) => b.target !== target) };
}

// Whether a message can be learned for a target: buttons on a press,
// knobs and faders and wheels only from CC messages.
export function learnable(m: MidiMessage, target: TargetId): boolean {
  const kind = targetInfo(target)?.kind;
  if (kind === 'button') return m.type === 'cc' || m.value > 0;
  return m.type === 'cc';
}

export function detectJogMode(value: number): JogMode {
  return value > 32 && value < 96 ? 'offset' : 'twos';
}

export function jogTicks(value: number, mode: JogMode): number {
  if (mode === 'offset') return value - 64;
  return value < 64 ? value : value - 128;
}

export type Action =
  | { kind: 'press'; target: TargetId }
  | { kind: 'release'; target: TargetId }
  | { kind: 'set'; target: TargetId; value: number } // 0..1
  | { kind: 'jog'; target: TargetId; ticks: number };

// What a message does through a binding. Updates the binding's jog mode
// the first time a wheel moves.
export function actionFor(m: MidiMessage, b: Binding): Action | null {
  const kind = targetInfo(b.target)?.kind;
  if (!kind) return null;
  if (kind === 'button') {
    const down = m.type === 'note' ? m.value > 0 : m.value >= 64;
    return { kind: down ? 'press' : 'release', target: b.target };
  }
  if (m.type !== 'cc') return null;
  if (kind === 'jog') {
    if (!b.jogMode) b.jogMode = detectJogMode(m.value);
    const ticks = jogTicks(m.value, b.jogMode);
    return ticks ? { kind: 'jog', target: b.target, ticks: b.invert ? -ticks : ticks } : null;
  }
  const v = m.value / 127;
  return { kind: 'set', target: b.target, value: b.invert ? 1 - v : v };
}

// A knob's 0..1 as -1..1, with a little dead zone so the centre detent
// lands exactly in the middle.
export function bipolar(v: number): number {
  const x = v * 2 - 1;
  return Math.abs(x) < 0.02 ? 0 : x;
}

// ---- Importing Mixxx mappings ----

// Mixxx (the free DJ app) has mappings for hundreds of controllers
// (.midi.xml files). Bindings made in its scripts can't be used, but the
// direct ones can.
const MIXXX_DECK_KEYS: Record<string, DeckTarget> = {
  play: 'play',
  cue_default: 'cue',
  cue_gotoandplay: 'cue',
  sync_enabled: 'sync',
  beatsync: 'sync',
  keylock: 'keylock',
  hotcue_1_activate: 'hotcue1',
  hotcue_2_activate: 'hotcue2',
  hotcue_3_activate: 'hotcue3',
  hotcue_4_activate: 'hotcue4',
  beatloop_activate: 'loop',
  beatloop_4_toggle: 'loop',
  reloop_toggle: 'loop',
  loop_halve: 'loopHalf',
  loop_double: 'loopDouble',
  pfl: 'pfl',
  rate: 'tempo',
  jog: 'jog',
  pregain: 'trim',
  volume: 'volume',
};

const EQ_KEYS: Record<string, DeckTarget> = { parameter3: 'high', parameter2: 'mid', parameter1: 'low' };

function mixxxTarget(group: string, key: string): TargetId | null {
  const deck = /^\[Channel([12])\]$/.exec(group);
  if (deck && MIXXX_DECK_KEYS[key]) return `${deck[1] as '1' | '2'}.${MIXXX_DECK_KEYS[key]}`;
  const eq = /^\[EqualizerRack1_\[Channel([12])\]_Effect1\]$/.exec(group);
  if (eq && EQ_KEYS[key]) return `${eq[1] as '1' | '2'}.${EQ_KEYS[key]}`;
  const filter = /^\[QuickEffectRack1_\[Channel([12])\]\]$/.exec(group);
  if (filter && key === 'super1') return `${filter[1] as '1' | '2'}.filter`;
  if (group === '[Master]' || group === '[Mixer]') {
    if (key === 'crossfader') return 'crossfader';
    if (key === 'gain') return 'master';
    if (key === 'headMix') return 'cueMix';
    if (key === 'headGain') return 'phones';
  }
  return null;
}

export function importMixxx(xml: string): { device: string; bindings: Binding[]; skipped: number } {
  const tag = (block: string, name: string) => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(block)?.[1] ?? null;
  const device = tag(xml, 'name') ?? 'Controller';
  const bindings: Binding[] = [];
  let skipped = 0;
  const controls = xml.match(/<control>[\s\S]*?<\/control>/g) ?? [];
  for (const c of controls) {
    const group = tag(c, 'group');
    const key = tag(c, 'key');
    const status = Number(tag(c, 'status'));
    const midino = Number(tag(c, 'midino'));
    const options = /<options>([\s\S]*?)<\/options>/.exec(c)?.[1] ?? '';
    const target = group && key ? mixxxTarget(group, key) : null;
    if (!target || !Number.isFinite(status) || !Number.isFinite(midino) || /script-binding|fourteen-bit-lsb/i.test(options)) {
      skipped++;
      continue;
    }
    const type = (status & 0xf0) === 0xb0 ? 'cc' : (status & 0xf0) === 0x90 || (status & 0xf0) === 0x80 ? 'note' : null;
    if (!type) {
      skipped++;
      continue;
    }
    const k = keyOf({ type, channel: status & 0x0f, number: midino });
    // Note-offs repeat the note-on binding.
    if (bindings.some((b) => b.key === k && b.target === target)) continue;
    if (bindings.some((b) => b.target === target)) {
      skipped++; // a shifted or second control for the same thing
      continue;
    }
    bindings.push({ key: k, target, ...(/<invert\s*\/>/i.test(options) ? { invert: true } : {}) });
  }
  return { device, bindings, skipped };
}
