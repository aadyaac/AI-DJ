/// <reference lib="webworker" />
// Runs in a background thread so analysing a song never freezes the page.
//
// Essentia.js (https://essentia.upf.edu) does the music analysis. It is
// licensed under AGPL-3.0; it is only used in this file, so it can be
// swapped for another library later if needed.

import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js';
import { toCamelot, formatCamelot, type Scale } from '../music/camelot';
import { ANALYSIS_SAMPLE_RATE } from './decode';
import type { TrackAnalysis } from '../types';

export interface AnalyzeRequest {
  id: string;
  samples: Float32Array;
  duration: number;
}

export type AnalyzeResponse =
  | { id: string; ok: true; analysis: TrackAnalysis }
  | { id: string; ok: false; error: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let essentia: any = null;

// DJ-friendly tempo range: anything outside it is almost always a half- or
// double-time reading of the real tempo.
const MIN_BPM = 70;
const MAX_BPM = 180;

function normalizeBpm(bpm: number): number {
  let b = bpm;
  while (b > 0 && b < MIN_BPM) b *= 2;
  while (b > MAX_BPM) b /= 2;
  return b;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function analyze(samples: Float32Array, duration: number): TrackAnalysis {
  if (!essentia) {
    essentia = new Essentia(EssentiaWASM);
  }

  const signal = essentia.arrayToVector(samples);
  try {
    // Tempo and beat positions.
    const rhythm = essentia.RhythmExtractor2013(signal, 208, 'multifeature', 40);
    const beats = Array.from(essentia.vectorToArray(rhythm.ticks) as Float32Array);
    rhythm.ticks.delete?.();
    rhythm.estimates?.delete?.();
    rhythm.bpmIntervals?.delete?.();
    const bpm = Math.round(normalizeBpm(rhythm.bpm) * 10) / 10;

    // Key. The "edma" profile is tuned for electronic and pop music.
    const keyResult = essentia.KeyExtractor(
      signal, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'edma', ANALYSIS_SAMPLE_RATE,
    );
    const scale: Scale = keyResult.scale === 'major' ? 'major' : 'minor';
    const camelot = toCamelot(keyResult.key, scale);

    // Loudness (RMS in dBFS) and danceability feed a rough 1-10 energy score.
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
    const loudnessDb = 20 * Math.log10(rms + 1e-9);
    const dance = essentia.Danceability(signal, 8800, 310, ANALYSIS_SAMPLE_RATE).danceability as number;
    const loudPart = clamp01((loudnessDb + 24) / 16); // -24 dB quiet .. -8 dB loud
    const dancePart = clamp01(dance / 2.5);
    const energy = Math.round(1 + 9 * (0.5 * loudPart + 0.5 * dancePart));

    return {
      bpm,
      bpmConfidence: Math.round(rhythm.confidence * 100) / 100,
      beats: beats.map((t) => Math.round(t * 1000) / 1000),
      key: keyResult.key,
      scale,
      keyStrength: Math.round(keyResult.strength * 100) / 100,
      camelot: camelot ? formatCamelot(camelot) : '?',
      energy,
      loudnessDb: Math.round(loudnessDb * 10) / 10,
      duration,
    };
  } finally {
    signal.delete?.();
  }
}

self.onmessage = (event: MessageEvent<AnalyzeRequest>) => {
  const { id, samples, duration } = event.data;
  let response: AnalyzeResponse;
  try {
    response = { id, ok: true, analysis: analyze(samples, duration) };
  } catch (err) {
    response = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(response);
};
