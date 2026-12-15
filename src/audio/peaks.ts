// Waveform data for drawing: for every 10 ms of audio, how loud it is and
// how "bright" it sounds. Brightness comes from the zero-crossing rate (how
// often the signal changes sign), which is low for bass and high for hi-hats
// and vocals. The waveform is coloured from pink (bass) to blue (treble).

export const PEAKS_PER_SECOND = 100;

export interface Peaks {
  amp: Float32Array; // 0..1
  brightness: Float32Array; // 0..1
  duration: number;
}

export function computePeaks(buffer: AudioBuffer): Peaks {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const binSize = Math.max(1, Math.round(buffer.sampleRate / PEAKS_PER_SECOND));
  const bins = Math.ceil(buffer.length / binSize);
  const amp = new Float32Array(bins);
  const brightness = new Float32Array(bins);

  let maxAmp = 1e-6;
  for (let b = 0; b < bins; b++) {
    const start = b * binSize;
    const end = Math.min(buffer.length, start + binSize);
    let peak = 0;
    let crossings = 0;
    let prev = 0;
    for (let i = start; i < end; i++) {
      let s = 0;
      for (const ch of channels) s += ch[i];
      s /= channels.length;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      if ((s >= 0) !== (prev >= 0)) crossings++;
      prev = s;
    }
    amp[b] = peak;
    brightness[b] = Math.min(1, crossings / (end - start) / 0.12);
    if (peak > maxAmp) maxAmp = peak;
  }
  for (let b = 0; b < bins; b++) amp[b] /= maxAmp;
  return { amp, brightness, duration: buffer.duration };
}

// Pink (bass-heavy) to blue (bright).
export function peakColor(brightness: number, alpha = 1): string {
  const t = Math.min(1, Math.max(0, brightness));
  const r = Math.round(255 + (80 - 255) * t);
  const g = Math.round(70 + (150 - 70) * t);
  const b = Math.round(200 + (255 - 200) * t);
  return `rgba(${r},${g},${b},${alpha})`;
}
