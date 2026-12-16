// Makes stems for a loaded track: with Demucs on this computer when the app
// runs from `npm run dev` and Demucs is installed (clean stems, a minute or
// so per song, saved for next time), otherwise the quick split in the
// browser (a few seconds, rough).

import { createStore, get, set, del } from 'idb-keyval';
import { STATIC_SITE } from '../library/demo';
import { LEAD_RATE } from '../analysis/vocals';
import { toInt16, type StemSet } from './stems';
import type { StemRequest, StemResponse } from './stems.worker';

const store = createStore('ai-dj-stems', 'hq');
const HQ_STEMS = ['vocals', 'drums', 'bass'] as const;

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { progress: (p: number) => void; resolve: (s: StemSet) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./stems.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<StemResponse>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      if (e.data.type === 'progress') w.progress(e.data.progress);
      else {
        waiting.delete(e.data.id);
        if (e.data.type === 'done') w.resolve(e.data.stems);
        else w.reject(new Error(e.data.error));
      }
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error(e.message || 'The stem splitter crashed'));
      waiting.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

export function quickStems(buffer: AudioBuffer, lead: number[] | undefined, onProgress: (p: number) => void): Promise<StemSet> {
  const id = nextId++;
  const left = buffer.getChannelData(0).slice();
  const right = (buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)).slice();
  return new Promise((resolve, reject) => {
    waiting.set(id, { progress: onProgress, resolve, reject });
    const req: StemRequest = { id, left, right, sampleRate: buffer.sampleRate, lead, leadRate: LEAD_RATE };
    getWorker().postMessage(req, [left.buffer, right.buffer]);
  });
}

// ---- Demucs (high quality) ----

let available: Promise<boolean> | null = null;

// Whether this computer can make Demucs stems (asked once).
export function demucsAvailable(): Promise<boolean> {
  if (STATIC_SITE) return Promise.resolve(false);
  available ??= fetch('/api/stems/status')
    .then((r) => (r.ok ? r.json() : { demucs: false }))
    .then((j: { demucs?: boolean }) => !!j.demucs)
    .catch(() => false);
  return available;
}

// Saved Demucs stems for a track, if it was split before.
export async function hasSavedStems(trackId: string): Promise<boolean> {
  return !!(await get<Blob[]>(trackId, store).catch(() => undefined));
}

export function forgetStems(trackId: string): Promise<void> {
  return del(trackId, store).catch(() => undefined);
}

async function decodeStems(ctx: BaseAudioContext, blobs: Blob[], length: number): Promise<StemSet> {
  const channels: Int16Array[] = [];
  for (const blob of blobs) {
    const b = await ctx.decodeAudioData(await blob.arrayBuffer());
    for (let c = 0; c < 2; c++) {
      const data = b.getChannelData(Math.min(c, b.numberOfChannels - 1));
      // Exactly the track's length, so the stems line up with it.
      const fitted = new Float32Array(length);
      fitted.set(data.subarray(0, length));
      channels.push(toInt16(fitted));
    }
  }
  return { kind: 'hq', sampleRate: ctx.sampleRate, channels };
}

// Demucs stems: saved ones, or made now on this computer's server.
export async function hqStems(
  ctx: BaseAudioContext,
  trackId: string,
  file: Blob,
  length: number,
  onProgress: (p: number) => void,
): Promise<StemSet> {
  const saved = await get<Blob[]>(trackId, store).catch(() => undefined);
  if (saved) return decodeStems(ctx, saved, length);

  const name = file instanceof File ? file.name : 'track.mp3';
  const start = await fetch(`/api/stems?name=${encodeURIComponent(name)}`, { method: 'POST', body: file });
  const started = (await start.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!start.ok || !started.id) throw new Error(started.error ?? 'Couldn’t start Demucs.');
  const id = started.id;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const res = await fetch(`/api/stems/${id}`);
    const job = (await res.json().catch(() => ({}))) as { state?: string; progress?: number; error?: string };
    if (!res.ok || job.state === 'error') throw new Error(job.error ?? 'Demucs stopped with an error.');
    if (job.state === 'done') break;
    onProgress(Math.min(0.95, job.progress ?? 0));
  }
  const blobs: Blob[] = [];
  for (const stem of HQ_STEMS) {
    const res = await fetch(`/api/stems/${id}/${stem}`);
    if (!res.ok) throw new Error('Couldn’t download the stems from Demucs.');
    blobs.push(await res.blob());
  }
  await fetch(`/api/stems/${id}`, { method: 'DELETE' }).catch(() => undefined);
  await set(trackId, blobs, store).catch(() => undefined); // too big to save: made again next time
  onProgress(1);
  return decodeStems(ctx, blobs, length);
}
