// Records the mix (what comes out of the master, after the limiter).
//
// Two ways to record:
// - 'wav': lossless 16-bit WAV, streamed off the audio thread by the mix
//   tap a second at a time (about 10 MB a minute). Best for SoundCloud.
//   Needs the worklet, so not on a plain-http phone page.
// - 'compressed': the browser's own recorder (m4a on Safari, webm/opus on
//   Chrome), about 2 MB a minute. Used on phones, where a long WAV would
//   use too much memory.
// Clips: the tap always keeps the last 90 s, so "save the last minute"
// works even when not recording.

import { CLIP_SECONDS, type TapCommand, type TapEvent } from './tap.shared';
import { wavBlob } from './wav';

export type RecordFormat = 'wav' | 'compressed';

export interface TracklistEntry {
  at: number; // seconds into the recording
  title: string;
}

export interface Recording {
  blob: Blob;
  name: string; // file name to save as
  seconds: number;
  tracklist: TracklistEntry[];
}

// AAC (.m4a) plays everywhere; Opus is next best, in webm rather than mp4
// (QuickTime can't play Opus in an .m4a).
const COMPRESSED_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];

export function compressedType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return COMPRESSED_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

export function extensionFor(type: string): string {
  if (type.startsWith('audio/wav')) return 'wav';
  if (type.startsWith('audio/mp4')) return 'm4a';
  if (type.startsWith('audio/ogg')) return 'ogg';
  return 'webm';
}

// "AI DJ mix 2026-12-16 21.04"
export function fileName(kind: string, date: Date, ext: string): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `AI DJ ${kind} ${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}.${p(date.getMinutes())}.${ext}`;
}

// The tracklist as text, for a SoundCloud description.
export function tracklistText(list: TracklistEntry[]): string {
  return list
    .map((t) => {
      const s = Math.max(0, Math.round(t.at));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const time = `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
      return `${time} ${t.title}`;
    })
    .join('\n');
}

export class MixRecorder {
  recording = false;
  format: RecordFormat;
  startedAt = 0; // context time
  bytes = 0;
  last: Recording | null = null;
  tracklist: TracklistEntry[] = [];

  private tap: AudioWorkletNode | null = null;
  private chunks: Int16Array[] = [];
  private media: MediaRecorder | null = null;
  private mediaParts: Blob[] = [];
  private stream: MediaStreamAudioDestinationNode | null = null;
  private clipId = 0;
  private clips = new Map<number, (data: Int16Array) => void>();
  private stopped: (() => void) | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly source: AudioNode,
    private readonly onChange: () => void,
  ) {
    const phone = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
    this.format = phone ? 'compressed' : 'wav';
  }

  // Called once the worklet module has loaded.
  attachTap(): void {
    const tap = new AudioWorkletNode(this.ctx, 'mix-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    tap.port.onmessage = (e: MessageEvent<TapEvent>) => {
      const ev = e.data;
      if (ev.type === 'chunk') {
        this.chunks.push(ev.data);
        this.bytes += ev.data.byteLength;
      } else if (ev.type === 'stopped') {
        this.stopped?.();
      } else {
        this.clips.get(ev.id)?.(ev.data);
        this.clips.delete(ev.id);
      }
    };
    this.source.connect(tap);
    // Its output is silent; connecting it keeps it running.
    tap.connect(this.ctx.destination);
    this.tap = tap;
    if (this.format === 'wav' && !this.canRecord('wav')) this.format = 'compressed';
    this.onChange();
  }

  canRecord(format: RecordFormat): boolean {
    return format === 'wav' ? !!this.tap : !!compressedType();
  }

  get canClip(): boolean {
    return !!this.tap;
  }

  get seconds(): number {
    return this.recording ? Math.max(0, this.ctx.currentTime - this.startedAt) : 0;
  }

  setFormat(format: RecordFormat): void {
    if (this.recording || !this.canRecord(format)) return;
    this.format = format;
    this.onChange();
  }

  start(): void {
    if (this.recording) return;
    if (!this.canRecord(this.format)) {
      const other: RecordFormat = this.format === 'wav' ? 'compressed' : 'wav';
      if (!this.canRecord(other)) throw new Error('This browser can’t record audio.');
      this.format = other;
    }
    void this.ctx.resume();
    this.chunks = [];
    this.mediaParts = [];
    this.bytes = 0;
    this.tracklist = [];
    this.last = null;
    this.startedAt = this.ctx.currentTime;
    if (this.format === 'wav') {
      this.send({ type: 'record', on: true });
    } else {
      this.stream ??= this.ctx.createMediaStreamDestination();
      this.source.connect(this.stream);
      const type = compressedType()!;
      const media = new MediaRecorder(this.stream.stream, { mimeType: type, audioBitsPerSecond: 256_000 });
      media.ondataavailable = (e) => {
        if (e.data.size) {
          this.mediaParts.push(e.data);
          this.bytes += e.data.size;
        }
      };
      media.start(1000);
      this.media = media;
    }
    this.recording = true;
    this.onChange();
  }

  // A track started playing (or came in during a blend).
  markTrack(title: string): void {
    if (!this.recording) return;
    const at = this.seconds;
    if (this.tracklist.some((t) => t.title === title && at - t.at < 30)) return;
    this.tracklist.push({ at, title });
  }

  async stop(): Promise<Recording | null> {
    if (!this.recording) return this.last;
    const seconds = this.seconds;
    this.recording = false;
    const now = new Date();
    let blob: Blob;
    if (this.format === 'wav') {
      // Wait for the last partial second to arrive from the audio thread.
      const flushed = new Promise<void>((resolve) => {
        this.stopped = resolve;
        setTimeout(resolve, 1000); // the context may be suspended
      });
      this.send({ type: 'record', on: false });
      await flushed;
      this.stopped = null;
      blob = wavBlob(this.chunks, 2, this.ctx.sampleRate);
      this.chunks = [];
    } else {
      const media = this.media!;
      await new Promise<void>((resolve) => {
        media.onstop = () => resolve();
        media.stop();
      });
      if (this.stream) this.source.disconnect(this.stream);
      this.media = null;
      blob = new Blob(this.mediaParts, { type: media.mimeType || compressedType() || 'audio/webm' });
      this.mediaParts = [];
    }
    this.last = { blob, name: fileName('mix', now, extensionFor(blob.type)), seconds, tracklist: this.tracklist };
    this.onChange();
    return this.last;
  }

  // The last `seconds` of the mix as a WAV file (up to 90 s).
  clip(seconds = 60): Promise<Recording> {
    if (!this.tap) return Promise.reject(new Error('Clips need the audio worklet (open the app over https).'));
    const id = ++this.clipId;
    return new Promise((resolve) => {
      this.clips.set(id, (data) => {
        const blob = wavBlob([data], 2, this.ctx.sampleRate);
        resolve({ blob, name: fileName('clip', new Date(), 'wav'), seconds: data.length / 2 / this.ctx.sampleRate, tracklist: [] });
      });
      this.send({ type: 'clip', id, seconds: Math.min(seconds, CLIP_SECONDS) });
    });
  }

  private send(c: TapCommand): void {
    this.tap?.port.postMessage(c);
  }
}

// Save a file to the device (the Downloads folder, or Files on an iPhone).
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
