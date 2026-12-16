import type { Scale } from './music/camelot';

// What the analyzer finds out about a track.
export interface TrackAnalysis {
  bpm: number;
  bpmConfidence: number; // 0..5ish from Essentia; above ~3 is reliable
  beats: number[]; // beat positions in seconds (used for beat-matching later)
  key: string; // e.g. "A", "Eb"
  scale: Scale;
  keyStrength: number; // 0..1
  camelot: string; // e.g. "8A"
  energy: number; // 1..10, a rough guide combining loudness and danceability
  loudnessDb: number; // average loudness (RMS), dBFS
  duration: number; // seconds
  // Added in analysis version 2 (older saved tracks are re-analysed):
  grid?: { anchor: number; period: number }; // precise steady beat grid, seconds
  downbeat?: number; // time of a "one" of the bar, seconds
  gridSpread?: number; // how far detected beats sit from the grid (ms); high = tempo wanders
  version?: number;
  // Added in version 3: vocals and lead melody, LEAD_RATE (4) values a
  // second, each 0..1 (see analysis/vocals.ts).
  lead?: number[];
  // Set when the tempo or beat grid was fixed by hand (see audio/gridEdit.ts);
  // autoGrid is what the analysis found, for Reset.
  gridEdited?: boolean;
  autoGrid?: { bpm: number; grid: { anchor: number; period: number }; downbeat: number };
}

// Bump when the analysis changes in a way saved tracks should pick up.
export const ANALYSIS_VERSION = 3;

export type TrackStatus = 'queued' | 'analyzing' | 'ready' | 'error';

export interface Track {
  id: string;
  title: string;
  fileName: string;
  size: number;
  addedAt: number;
  status: TrackStatus;
  error?: string;
  analysis?: TrackAnalysis;
}
