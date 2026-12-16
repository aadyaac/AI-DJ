import { describe, expect, it } from 'vitest';
import { toInt16, wavBlob, wavHeader } from './wav';
import { extensionFor, fileName, tracklistText } from './recorder';

describe('wav', () => {
  it('writes a standard 16-bit PCM header', () => {
    const v = new DataView(wavHeader(1000, 2, 48000));
    const text = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => v.getUint8(at + i)));
    expect(text(0)).toBe('RIFF');
    expect(text(8)).toBe('WAVE');
    expect(text(36)).toBe('data');
    expect(v.getUint32(4, true)).toBe(36 + 4000);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(28, true)).toBe(192000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(4000);
  });

  it('joins chunks after the header', async () => {
    const blob = wavBlob([new Int16Array([1, -1, 2, -2]), new Int16Array([3, -3])], 2, 44100);
    expect(blob.size).toBe(44 + 12);
    const bytes = new DataView(await blob.arrayBuffer());
    expect(bytes.getUint32(40, true)).toBe(12);
    expect(bytes.getInt16(44 + 10, true)).toBe(-3);
  });

  it('clips and scales samples', () => {
    expect(toInt16(1)).toBe(32767);
    expect(toInt16(-1)).toBe(-32768);
    expect(toInt16(2)).toBe(32767);
    expect(toInt16(0)).toBe(0);
  });
});

describe('recording names', () => {
  it('names files by date and type', () => {
    expect(fileName('mix', new Date(2026, 11, 16, 21, 4), 'wav')).toBe('AI DJ mix 2026-12-16 21.04.wav');
    expect(extensionFor('audio/mp4;codecs=mp4a.40.2')).toBe('m4a');
    expect(extensionFor('audio/webm;codecs=opus')).toBe('webm');
    expect(extensionFor('audio/wav')).toBe('wav');
  });
  it('writes a tracklist with timestamps', () => {
    expect(tracklistText([{ at: 0, title: 'One' }, { at: 185.4, title: 'Two' }, { at: 3725, title: 'Three' }])).toBe(
      '0:00 One\n3:05 Two\n1:02:05 Three',
    );
  });
});
