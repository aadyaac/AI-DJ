// Shared between the mix tap (audio thread) and the recorder.

export const CLIP_SECONDS = 90; // how much of the mix the tap always keeps

export type TapCommand = { type: 'record'; on: boolean } | { type: 'clip'; id: number; seconds: number };

export type TapEvent =
  // Interleaved stereo, 16-bit.
  | { type: 'chunk'; data: Int16Array }
  | { type: 'stopped' } // after the last chunk of a recording
  | { type: 'clip'; id: number; data: Int16Array };
