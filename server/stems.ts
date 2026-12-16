// High-quality stems with Demucs (https://github.com/facebookresearch/demucs,
// MIT licence), run on this computer by `npm run dev`. Optional: install it
// with `pip3 install demucs`; without it the app makes quick stems in the
// browser instead.
//
//   GET    /api/stems/status       { demucs: true/false }
//   POST   /api/stems?name=x.mp3   the audio file as the body; starts a job: { id }
//   GET    /api/stems/<id>         { state: 'running' | 'done' | 'error', progress, error }
//   GET    /api/stems/<id>/<stem>  vocals, drums or bass, as WAV
//   DELETE /api/stems/<id>         removes the job's files
//
// Files go to a temporary folder and are removed after use (or after an hour).

import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const PYTHON = process.env.DEMUCS_PYTHON || 'python3';
const MODEL = process.env.DEMUCS_MODEL || 'htdemucs';
const MAX_BYTES = 400 * 1024 * 1024;
const EXTENSIONS = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i;
const STEMS = new Set(['vocals', 'drums', 'bass']);

interface Job {
  dir: string;
  state: 'running' | 'done' | 'error';
  progress: number;
  error?: string;
  outDir?: string;
  started: number;
}

const jobs = new Map<string, Job>();
let available: Promise<boolean> | null = null;

export function demucsInstalled(): Promise<boolean> {
  available ??= new Promise((resolve) => {
    const p = spawn(PYTHON, ['-c', 'import demucs'], { stdio: 'ignore' });
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });
  return available;
}

async function removeJob(id: string): Promise<void> {
  const job = jobs.get(id);
  jobs.delete(id);
  if (job) await rm(job.dir, { recursive: true, force: true }).catch(() => undefined);
}

// Old jobs nobody collected.
setInterval(() => {
  for (const [id, job] of jobs) if (Date.now() - job.started > 3600_000) void removeJob(id);
}, 600_000).unref();

// Demucs prints a progress bar per pass ("  45%|████"); a song is done in
// one or more passes, so the newest percentage is shown.
function readProgress(job: Job, chunk: string): void {
  const matches = [...chunk.matchAll(/(\d{1,3})%\|/g)];
  if (matches.length) job.progress = Math.min(0.99, Number(matches[matches.length - 1][1]) / 100);
}

async function startJob(name: string, body: Buffer): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ai-dj-stems-'));
  const ext = (name.match(EXTENSIONS)?.[0] ?? '.mp3').toLowerCase();
  const input = join(dir, `track${ext}`);
  await writeFile(input, body);
  const id = randomUUID();
  const job: Job = { dir, state: 'running', progress: 0, started: Date.now() };
  jobs.set(id, job);
  // Half the cores, so the music never stutters while Demucs works.
  const threads = String(Math.max(1, Math.floor(availableParallelism() / 2)));
  const p = spawn(PYTHON, ['-m', 'demucs', '-n', MODEL, '-o', join(dir, 'out'), input], {
    env: { ...process.env, OMP_NUM_THREADS: threads, MKL_NUM_THREADS: threads },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const onData = (d: Buffer) => {
    const text = d.toString();
    log = (log + text).slice(-4000);
    readProgress(job, text);
  };
  p.stdout.on('data', onData);
  p.stderr.on('data', onData);
  p.on('error', (e) => {
    job.state = 'error';
    job.error = `Couldn't run Demucs: ${e.message}`;
  });
  p.on('close', async (code) => {
    if (job.state === 'error') return;
    const outDir = join(dir, 'out', MODEL, 'track');
    if (code === 0 && existsSync(join(outDir, 'vocals.wav'))) {
      job.state = 'done';
      job.progress = 1;
      job.outDir = outDir;
    } else {
      job.state = 'error';
      const last = log.trim().split('\n').filter(Boolean).pop() ?? '';
      job.error = `Demucs stopped (code ${code}). ${last}`.trim().slice(0, 300);
      const files = await readdir(dir).catch(() => []);
      if (!files.length) await removeJob(id);
    }
  });
  return id;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

// Handles /api/stems requests; returns false for anything else.
export function handleStems(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/stems')) return false;
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'stems', id?, stem?]

  if (parts.length === 3 && parts[2] === 'status') {
    void demucsInstalled().then((demucs) => send(res, 200, { demucs }));
    return true;
  }

  if (parts.length === 2 && req.method === 'POST') {
    const name = url.searchParams.get('name') ?? 'track.mp3';
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BYTES) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', async () => {
      if (tooBig) return send(res, 413, { error: 'That file is too big to split.' });
      if (!(await demucsInstalled())) {
        return send(res, 404, { error: 'Demucs is not installed on this computer (pip3 install demucs).' });
      }
      try {
        send(res, 200, { id: await startJob(name, Buffer.concat(chunks)) });
      } catch (error) {
        send(res, 500, { error: error instanceof Error ? error.message : String(error) });
      }
    });
    return true;
  }

  const job = parts[2] ? jobs.get(parts[2]) : undefined;
  if (!job) {
    send(res, 404, { error: 'No such stems job (it may have expired).' });
    return true;
  }
  if (parts.length === 3 && req.method === 'DELETE') {
    void removeJob(parts[2]).then(() => send(res, 200, { ok: true }));
    return true;
  }
  if (parts.length === 3) {
    send(res, 200, { state: job.state, progress: job.progress, error: job.error });
    return true;
  }
  if (parts.length === 4 && STEMS.has(parts[3]) && job.state === 'done' && job.outDir) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    createReadStream(join(job.outDir, `${parts[3]}.wav`))
      .on('error', () => send(res, 404, { error: 'Stem not found.' }))
      .pipe(res);
    return true;
  }
  send(res, 400, { error: 'Bad stems request.' });
  return true;
}
