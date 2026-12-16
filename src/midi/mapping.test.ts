import { describe, expect, it } from 'vitest';
import { actionFor, bind, bipolar, detectJogMode, importMixxx, jogTicks, keyOf, learnable, parseMidi, unbind, type Binding, type Mapping } from './mapping';

describe('parseMidi', () => {
  it('reads notes, note-offs and CCs', () => {
    expect(parseMidi([0x91, 11, 127])).toEqual({ type: 'note', channel: 1, number: 11, value: 127 });
    expect(parseMidi([0x81, 11, 64])).toEqual({ type: 'note', channel: 1, number: 11, value: 0 });
    expect(parseMidi([0xb0, 19, 64])).toEqual({ type: 'cc', channel: 0, number: 19, value: 64 });
    expect(parseMidi([0xf8])).toBeNull(); // clock
    expect(parseMidi([0xe0, 0, 64])).toBeNull(); // pitch bend
  });
});

describe('bindings', () => {
  const empty: Mapping = { device: 'X', bindings: [] };
  it('gives each control and each target one binding', () => {
    let m = bind(empty, 'note:0:11', '1.play');
    m = bind(m, 'note:0:12', '1.play'); // re-learned
    expect(m.bindings).toEqual([{ key: 'note:0:12', target: '1.play' }]);
    m = bind(m, 'note:0:12', '2.play'); // the same button moved to another target
    expect(m.bindings).toEqual([{ key: 'note:0:12', target: '2.play' }]);
    expect(unbind(m, '2.play').bindings).toEqual([]);
  });
  it('learns buttons from presses and knobs only from CCs', () => {
    expect(learnable({ type: 'note', channel: 0, number: 1, value: 127 }, '1.play')).toBe(true);
    expect(learnable({ type: 'note', channel: 0, number: 1, value: 0 }, '1.play')).toBe(false);
    expect(learnable({ type: 'note', channel: 0, number: 1, value: 127 }, '1.volume')).toBe(false);
    expect(learnable({ type: 'cc', channel: 0, number: 1, value: 3 }, 'crossfader')).toBe(true);
  });
});

describe('actionFor', () => {
  const msg = (type: 'note' | 'cc', value: number) => ({ type, channel: 0, number: 1, value });
  it('presses and releases buttons', () => {
    const b: Binding = { key: 'note:0:1', target: '1.play' };
    expect(actionFor(msg('note', 127), b)).toEqual({ kind: 'press', target: '1.play' });
    expect(actionFor(msg('note', 0), b)).toEqual({ kind: 'release', target: '1.play' });
    expect(actionFor(msg('cc', 127), b)).toEqual({ kind: 'press', target: '1.play' });
  });
  it('scales knobs and faders, inverted if asked', () => {
    expect(actionFor(msg('cc', 127), { key: 'cc:0:1', target: '1.volume' })).toEqual({ kind: 'set', target: '1.volume', value: 1 });
    expect(actionFor(msg('cc', 0), { key: 'cc:0:1', target: '1.tempo', invert: true })).toEqual({ kind: 'set', target: '1.tempo', value: 1 });
  });
  it('reads both kinds of jog wheel', () => {
    expect(detectJogMode(1)).toBe('twos');
    expect(detectJogMode(127)).toBe('twos');
    expect(detectJogMode(65)).toBe('offset');
    expect(detectJogMode(62)).toBe('offset');
    expect(jogTicks(3, 'twos')).toBe(3);
    expect(jogTicks(126, 'twos')).toBe(-2);
    expect(jogTicks(66, 'offset')).toBe(2);
    expect(jogTicks(61, 'offset')).toBe(-3);
    const b: Binding = { key: 'cc:0:33', target: '2.jog' };
    expect(actionFor(msg('cc', 65), b)).toEqual({ kind: 'jog', target: '2.jog', ticks: 1 });
    expect(b.jogMode).toBe('offset');
    expect(actionFor(msg('cc', 63), b)).toEqual({ kind: 'jog', target: '2.jog', ticks: -1 });
  });
  it('centres knobs exactly', () => {
    expect(bipolar(64 / 127)).toBe(0);
    expect(bipolar(1)).toBe(1);
    expect(bipolar(0)).toBe(-1);
  });
});

describe('importMixxx', () => {
  const xml = `<?xml version="1.0"?>
<MixxxControllerPreset>
  <info><name>Test DDJ</name></info>
  <controller id="DDJ">
    <controls>
      <control><group>[Channel1]</group><key>play</key><status>0x90</status><midino>0x0B</midino><options><normal/></options></control>
      <control><group>[Channel1]</group><key>play</key><status>0x80</status><midino>0x0B</midino><options><normal/></options></control>
      <control><group>[Channel2]</group><key>cue_default</key><status>0x91</status><midino>0x0C</midino><options><script-binding/></options></control>
      <control><group>[Channel2]</group><key>rate</key><status>0xB1</status><midino>0x00</midino><options><fourteen-bit-msb/><invert/></options></control>
      <control><group>[Channel2]</group><key>rate</key><status>0xB1</status><midino>0x20</midino><options><fourteen-bit-lsb/></options></control>
      <control><group>[EqualizerRack1_[Channel1]_Effect1]</group><key>parameter1</key><status>0xB0</status><midino>0x0F</midino></control>
      <control><group>[QuickEffectRack1_[Channel2]]</group><key>super1</key><status>0xB6</status><midino>0x18</midino></control>
      <control><group>[Master]</group><key>crossfader</key><status>0xB6</status><midino>0x1F</midino></control>
      <control><group>[Channel1]</group><key>pfl</key><status>0x90</status><midino>0x54</midino></control>
      <control><group>[Master]</group><key>headMix</key><status>0xB6</status><midino>0x0C</midino></control>
      <control><group>[Sampler1]</group><key>start_play</key><status>0x97</status><midino>0x30</midino></control>
    </controls>
  </controller>
</MixxxControllerPreset>`;
  it('takes the direct bindings and skips script ones', () => {
    const r = importMixxx(xml);
    expect(r.device).toBe('Test DDJ');
    expect(r.bindings).toEqual([
      { key: 'note:0:11', target: '1.play' },
      { key: 'cc:1:0', target: '2.tempo', invert: true },
      { key: 'cc:0:15', target: '1.low' },
      { key: 'cc:6:24', target: '2.filter' },
      { key: 'cc:6:31', target: 'crossfader' },
      { key: 'note:0:84', target: '1.pfl' },
      { key: 'cc:6:12', target: 'cueMix' },
    ]);
    expect(r.skipped).toBe(3);
    expect(keyOf({ type: 'note', channel: 0, number: 11 })).toBe('note:0:11');
  });
});
