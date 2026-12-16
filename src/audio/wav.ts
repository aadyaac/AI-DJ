// 16-bit PCM WAV files, for recordings and clips.

// The 44-byte header of a WAV file holding `frames` frames of 16-bit audio.
export function wavHeader(frames: number, channels: number, sampleRate: number): ArrayBuffer {
  const dataBytes = frames * channels * 2;
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true); // size of the fmt chunk
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true); // bytes per second
  v.setUint16(32, channels * 2, true); // bytes per frame
  v.setUint16(34, 16, true); // bits per sample
  text(36, 'data');
  v.setUint32(40, dataBytes, true);
  return buf;
}

// A WAV file from interleaved 16-bit chunks.
export function wavBlob(chunks: Int16Array[], channels: number, sampleRate: number): Blob {
  const samples = chunks.reduce((n, c) => n + c.length, 0);
  return new Blob([wavHeader(Math.floor(samples / channels), channels, sampleRate), ...chunks.map(asBytes)], { type: 'audio/wav' });
}

// Plain-ArrayBuffer bytes of a chunk (what Blob wants in strict typings).
function asBytes(c: Int16Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(c.buffer as ArrayBuffer, c.byteOffset, c.byteLength);
}

// -1..1 to 16-bit, clipped.
export function toInt16(x: number): number {
  const s = Math.max(-1, Math.min(1, x));
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}
