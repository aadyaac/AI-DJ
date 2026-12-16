/// <reference lib="webworker" />
// Splits stems in a background thread, so the page and the music keep going.

import { splitStems, type StemSet } from './stems';

export interface StemRequest {
  id: number;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  lead?: number[];
  leadRate?: number;
}

export type StemResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'done'; stems: StemSet }
  | { id: number; type: 'error'; error: string };

self.onmessage = (e: MessageEvent<StemRequest>) => {
  const { id, left, right, sampleRate, lead, leadRate } = e.data;
  const post = (msg: StemResponse, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
  try {
    let last = 0;
    const stems = splitStems(left, right, sampleRate, {
      lead,
      leadRate,
      onProgress: (p) => {
        if (p - last >= 0.02) {
          last = p;
          post({ id, type: 'progress', progress: p });
        }
      },
    });
    post({ id, type: 'done', stems }, stems.channels.map((c) => c.buffer));
  } catch (error) {
    post({ id, type: 'error', error: error instanceof Error ? error.message : String(error) });
  }
};
