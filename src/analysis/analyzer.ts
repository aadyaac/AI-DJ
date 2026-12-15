// Analyses tracks one at a time in a background worker.

import { decodeForAnalysis } from './decode';
import type { AnalyzeRequest, AnalyzeResponse } from './worker';
import type { TrackAnalysis } from '../types';

let worker: Worker | null = null;
const pending = new Map<string, { resolve: (a: TrackAnalysis) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<AnalyzeResponse>) => {
      const res = event.data;
      const waiter = pending.get(res.id);
      if (!waiter) return;
      pending.delete(res.id);
      if (res.ok) waiter.resolve(res.analysis);
      else waiter.reject(new Error(res.error));
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'The analyzer crashed');
      for (const waiter of pending.values()) waiter.reject(error);
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

// Only one track is decoded and analysed at a time, so adding 50 songs at
// once doesn't run the browser out of memory.
let chain: Promise<unknown> = Promise.resolve();

// onStart is called when this track's turn comes.
export function analyzeFile(id: string, file: Blob, onStart?: () => void): Promise<TrackAnalysis> {
  const run = async () => {
    onStart?.();
    const { samples, duration } = await decodeForAnalysis(file);
    return new Promise<TrackAnalysis>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      const request: AnalyzeRequest = { id, samples, duration };
      getWorker().postMessage(request, [samples.buffer]);
    });
  };
  const result = chain.then(run, run);
  chain = result.catch(() => undefined);
  return result;
}
