import { useEffect, useRef } from 'react';
import type { AudioEngine } from '../audio/engine';
import type { Deck } from '../audio/deck';
import { PEAKS_PER_SECOND, peakColor } from '../audio/peaks';
import { useAnimationFrame } from '../hooks';

const SECONDS_VISIBLE = 8; // how much of each track the scrolling view shows

function fitCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function drawLane(ctx: CanvasRenderingContext2D, deck: Deck, y0: number, h: number, w: number, accent: string) {
  const mid = y0 + h / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.02)';
  ctx.fillRect(0, y0, w, h);
  const t = deck.track;
  if (!t) {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText(`Deck ${deck.id}: load a track from the library`, 14, mid + 4);
    return;
  }
  const pos = deck.position;
  const pxPerSec = w / SECONDS_VISIBLE;
  const start = pos - SECONDS_VISIBLE / 2;

  // Beat lines, every 4th (bar) brighter.
  const g = t.grid;
  const firstBeat = Math.ceil((start - g.anchor) / g.period);
  for (let i = firstBeat; ; i++) {
    const bt = g.anchor + i * g.period;
    if (bt > start + SECONDS_VISIBLE) break;
    const x = (bt - start) * pxPerSec;
    ctx.fillStyle = i % 4 === 0 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.12)';
    ctx.fillRect(Math.round(x), y0 + 2, 1, h - 4);
  }

  // Waveform bars.
  const { amp, brightness } = t.peaks;
  const step = 2;
  for (let x = 0; x < w; x += step) {
    const time = start + x / pxPerSec;
    if (time < 0 || time > t.peaks.duration) continue;
    const i = Math.floor(time * PEAKS_PER_SECOND);
    const a = amp[i] ?? 0;
    const bh = Math.max(1, a * (h / 2 - 4));
    ctx.fillStyle = peakColor(brightness[i] ?? 0, time < pos ? 0.45 : 1);
    ctx.fillRect(x, mid - bh, step - 0.5, bh * 2);
  }

  // Cue marker.
  const cx = (deck.cuePoint - start) * pxPerSec;
  if (cx >= 0 && cx <= w) {
    ctx.fillStyle = '#ffb547';
    ctx.beginPath();
    ctx.moveTo(cx - 5, y0);
    ctx.lineTo(cx + 5, y0);
    ctx.lineTo(cx, y0 + 7);
    ctx.fill();
  }

  // Playhead.
  ctx.fillStyle = accent;
  ctx.fillRect(w / 2 - 1, y0, 2, h);
}

// The two scrolling waveforms across the top, with the playhead in the middle.
export function ScrollingWaveforms({ engine }: { engine: AudioEngine }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useAnimationFrame(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = fitCanvas(c);
    const { width, height } = c.getBoundingClientRect();
    ctx.clearRect(0, 0, width, height);
    const laneH = (height - 6) / 2;
    drawLane(ctx, engine.decks[0], 0, laneH, width, '#ff5fd2');
    drawLane(ctx, engine.decks[1], laneH + 6, laneH, width, '#5f9bff');
  });
  return <canvas ref={canvas} className="scrolling-waveforms" />;
}

// Whole-track waveform under each deck. Click or drag to jump.
export function Overview({ deck, accent }: { deck: Deck; accent: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<{ trackId: string; width: number; bitmap: HTMLCanvasElement } | null>(null);

  // Draw the full waveform once per track (and size), then only the playhead each frame.
  const renderStatic = (width: number, height: number) => {
    const t = deck.track!;
    const off = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    off.width = Math.round(width * dpr);
    off.height = Math.round(height * dpr);
    const ctx = off.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const { amp, brightness } = t.peaks;
    const per = amp.length / width;
    for (let x = 0; x < width; x++) {
      const i0 = Math.floor(x * per);
      const i1 = Math.max(i0 + 1, Math.floor((x + 1) * per));
      let a = 0;
      let b = 0;
      for (let i = i0; i < i1; i++) {
        if (amp[i] > a) a = amp[i];
        b += brightness[i];
      }
      b /= i1 - i0;
      const bh = Math.max(1, a * (height / 2 - 2));
      ctx.fillStyle = peakColor(b);
      ctx.fillRect(x, height / 2 - bh, 1, bh * 2);
    }
    image.current = { trackId: t.id, width, bitmap: off };
  };

  useAnimationFrame(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = fitCanvas(c);
    const { width, height } = c.getBoundingClientRect();
    ctx.clearRect(0, 0, width, height);
    const t = deck.track;
    if (!t) return;
    if (!image.current || image.current.trackId !== t.id || image.current.width !== width) renderStatic(width, height);
    ctx.drawImage(image.current!.bitmap, 0, 0, width, height);
    const played = (deck.position / deck.duration) * width;
    ctx.fillStyle = 'rgba(10,10,20,0.55)';
    ctx.fillRect(0, 0, played, height);
    const cx = (deck.cuePoint / deck.duration) * width;
    ctx.fillStyle = '#ffb547';
    ctx.fillRect(cx, 0, 1.5, height);
    ctx.fillStyle = accent;
    ctx.fillRect(played - 1, 0, 2, height);
  });

  useEffect(() => () => void (image.current = null), []);

  const seekTo = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!deck.track) return;
    const r = e.currentTarget.getBoundingClientRect();
    deck.seek(((e.clientX - r.left) / r.width) * deck.duration);
  };

  return (
    <canvas
      ref={canvas}
      className="overview"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seekTo(e);
      }}
      onPointerMove={(e) => e.buttons && seekTo(e)}
    />
  );
}
