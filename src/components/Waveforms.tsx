import { HOT_CUE_COLORS } from '../library/hotCues';
import { useEffect, useRef, useState } from 'react';
import type { AudioEngine } from '../audio/engine';
import type { Deck } from '../audio/deck';
import { PEAKS_PER_SECOND, peakColor } from '../audio/peaks';
import { barTime, type SectionLabel } from '../audio/structure';
import { useAnimationFrame } from '../hooks';

const SECONDS_VISIBLE = 8; // how much of each track the scrolling view shows
const LANE_GAP = 6;

export const SECTION_COLORS: Record<SectionLabel, string> = {
  intro: '#3ee0a8',
  drop: '#ff5fd2',
  break: '#a77bff',
  outro: '#ffb547',
  main: '#5f9bff',
};

export const SECTION_NAMES: Record<SectionLabel, string> = {
  intro: 'INTRO',
  drop: 'DROP',
  break: 'BREAK',
  outro: 'OUTRO',
  main: 'MAIN',
};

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

type Marker = { start: number; end: number } | null;

function drawLane(
  ctx: CanvasRenderingContext2D,
  deck: Deck,
  pos: number,
  marker: Marker,
  y0: number,
  h: number,
  w: number,
  accent: string,
) {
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
  const pxPerSec = w / SECONDS_VISIBLE;
  const start = pos - SECONDS_VISIBLE / 2;
  const end = start + SECONDS_VISIBLE;
  const xOf = (time: number) => (time - start) * pxPerSec;

  // Song sections: a faint tint, a colored strip along the bottom, and the name.
  const s = t.structure;
  ctx.font = '600 10px system-ui, sans-serif';
  for (const sec of s.sections) {
    const a = barTime(s, sec.startBar);
    const b = barTime(s, sec.endBar);
    if (b < start || a > end) continue;
    const x0 = Math.max(0, xOf(a));
    const x1 = Math.min(w, xOf(b));
    const color = SECTION_COLORS[sec.label];
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = color;
    ctx.fillRect(x0, y0, x1 - x0, h);
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x0, y0 + h - 3, x1 - x0, 3);
    ctx.globalAlpha = 1;
    if (x1 - x0 > 50) {
      ctx.fillStyle = color;
      ctx.fillText(SECTION_NAMES[sec.label], x0 + 6, y0 + h - 8);
    }
  }

  // Where to mix out: shaded, with a line and a label where it starts.
  if (marker && marker.end > start && marker.start < end) {
    const x0 = xOf(marker.start);
    const x1 = xOf(marker.end);
    const grad = ctx.createLinearGradient(x0, 0, x1, 0);
    grad.addColorStop(0, 'rgba(255,95,210,0.22)');
    grad.addColorStop(1, 'rgba(95,155,255,0.05)');
    ctx.fillStyle = grad;
    ctx.fillRect(Math.max(0, x0), y0, Math.min(w, x1) - Math.max(0, x0), h);
    if (x0 >= 0 && x0 <= w) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.round(x0) - 1, y0, 2, h);
      ctx.font = '700 10px system-ui, sans-serif';
      const label = 'MIX ▶';
      const lw = ctx.measureText(label).width + 10;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x0 + 1, y0 + 2, lw, 14);
      ctx.fillStyle = '#0a0a12';
      ctx.fillText(label, x0 + 6, y0 + 12.5);
    }
  }

  // Beat lines, bar lines brighter (counted from the track's first downbeat).
  const g = t.grid;
  const firstBeat = Math.ceil((start - g.anchor) / g.period);
  const downbeatIndex = Math.round((s.firstDownbeat - g.anchor) / g.period);
  for (let i = firstBeat; ; i++) {
    const bt = g.anchor + i * g.period;
    if (bt > end) break;
    const bar = (((i - downbeatIndex) % 4) + 4) % 4 === 0;
    ctx.fillStyle = bar ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.12)';
    ctx.fillRect(xOf(bt) - 0.5, y0 + 2, 1, h - 7);
  }

  // Waveform. Each bar always covers the same slice of the track, so the
  // picture slides smoothly instead of shimmering as it scrolls.
  const { amp, brightness } = t.peaks;
  const pxPerBin = pxPerSec / PEAKS_PER_SECOND;
  const k = Math.max(1, Math.ceil(2.5 / pxPerBin));
  const barW = Math.max(1, k * pxPerBin - 0.8);
  const first = Math.floor((Math.max(0, start) * PEAKS_PER_SECOND) / k) * k;
  const last = Math.min(amp.length, Math.ceil(end * PEAKS_PER_SECOND));
  const halfH = h / 2 - 6;
  for (let i = first; i < last; i += k) {
    let a = 0;
    let b = 0;
    const stop = Math.min(i + k, amp.length);
    for (let j = i; j < stop; j++) {
      if (amp[j] > a) a = amp[j];
      b += brightness[j];
    }
    b /= stop - i;
    const time = i / PEAKS_PER_SECOND;
    const bh = Math.max(1, a * halfH);
    ctx.fillStyle = peakColor(b, time < pos ? 0.45 : 1);
    ctx.fillRect(xOf(time), mid - 2 - bh, barW, bh * 2);
  }

  // Loop region.
  if (deck.loop) {
    const lx = xOf(deck.loop.start);
    const rx = xOf(deck.loop.end);
    ctx.fillStyle = 'rgba(88,230,160,0.16)';
    ctx.fillRect(lx, y0, rx - lx, h);
    ctx.fillStyle = '#58e6a0';
    ctx.fillRect(lx, y0, 1.5, h);
    ctx.fillRect(rx - 1.5, y0, 1.5, h);
  }

  // Hot cues: a coloured flag with the pad number.
  ctx.font = '600 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  deck.hotCues.forEach((cue, i) => {
    if (cue === null) return;
    const hx = xOf(cue);
    if (hx < -8 || hx > w + 8) return;
    ctx.fillStyle = HOT_CUE_COLORS[i];
    ctx.fillRect(hx - 0.75, y0, 1.5, h);
    ctx.fillRect(hx, y0 + h - 12, 11, 12);
    ctx.fillStyle = '#0a0a14';
    ctx.fillText(String(i + 1), hx + 5.5, y0 + h - 3);
  });
  ctx.textAlign = 'start';

  // Cue marker.
  const cx = xOf(deck.cuePoint);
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

// The two scrolling waveforms across the top, with the playhead in the
// middle. Press and drag one to move through its track, like holding a record.
export function ScrollingWaveforms({ engine }: { engine: AudioEngine }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ deck: Deck; x: number; pos: number; wasPlaying: boolean; pxPerSec: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  useAnimationFrame(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = fitCanvas(c);
    const { width, height } = c.getBoundingClientRect();
    ctx.clearRect(0, 0, width, height);
    const laneH = (height - LANE_GAP) / 2;
    const now = engine.displayTime();
    const marker = engine.coachView().marker;
    engine.decks.forEach((deck, i) => {
      drawLane(
        ctx,
        deck,
        deck.positionAt(now),
        marker && marker.deck === deck.id ? marker : null,
        i * (laneH + LANE_GAP),
        laneH,
        width,
        i === 0 ? '#ff5fd2' : '#5f9bff',
      );
    });
  });

  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(false);
    engine.release(d.deck.id, d.wasPlaying);
  };

  // If the component goes away mid-drag, don't leave the deck held.
  useEffect(() => () => end(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <canvas
      ref={canvas}
      className={`scrolling-waveforms${dragging ? ' grabbing' : ''}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const r = e.currentTarget.getBoundingClientRect();
        const laneH = (r.height - LANE_GAP) / 2;
        const deck = e.clientY - r.top < laneH + LANE_GAP / 2 ? engine.decks[0] : engine.decks[1];
        if (!deck.track) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const wasPlaying = engine.hold(deck.id);
        drag.current = { deck, x: e.clientX, pos: deck.position, wasPlaying, pxPerSec: r.width / SECONDS_VISIBLE };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        // Drag left to move forward through the track, right to go back.
        d.deck.seek(d.pos - (e.clientX - d.x) / d.pxPerSec);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  );
}

// Whole-track waveform under each deck, with the song's sections along the
// bottom and where to mix out. Click or drag to jump.
export function Overview({ engine, deck, accent }: { engine: AudioEngine; deck: Deck; accent: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<{ trackId: string; width: number; bitmap: HTMLCanvasElement } | null>(null);

  // Draw the full waveform once per track (and size), then only the moving parts each frame.
  const renderStatic = (width: number, height: number) => {
    const t = deck.track!;
    const off = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    off.width = Math.round(width * dpr);
    off.height = Math.round(height * dpr);
    const ctx = off.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const waveH = height - 5;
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
      const bh = Math.max(1, a * (waveH / 2 - 2));
      ctx.fillStyle = peakColor(b);
      ctx.fillRect(x, waveH / 2 - bh, 1, bh * 2);
    }
    const s = t.structure;
    for (const sec of s.sections) {
      const x0 = (barTime(s, sec.startBar) / t.peaks.duration) * width;
      const x1 = (barTime(s, sec.endBar) / t.peaks.duration) * width;
      ctx.fillStyle = SECTION_COLORS[sec.label];
      ctx.fillRect(x0, height - 3, Math.max(1, x1 - x0 - 1), 3);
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
    // Nothing to draw without a track, or while hidden (another phone tab).
    if (!t || width < 1 || height < 1) return;
    if (!image.current || image.current.trackId !== t.id || image.current.width !== width) renderStatic(width, height);
    ctx.drawImage(image.current!.bitmap, 0, 0, width, height);
    const x = (time: number) => (time / deck.duration) * width;

    const marker = engine.coachView().marker;
    if (marker && marker.deck === deck.id) {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(x(marker.start), 0, Math.max(2, x(marker.end) - x(marker.start)), height - 4);
      ctx.fillStyle = '#fff';
      ctx.fillRect(x(marker.start) - 1, 0, 2, height - 4);
    }

    const played = x(deck.positionAt(engine.displayTime()));
    ctx.fillStyle = 'rgba(10,10,20,0.55)';
    ctx.fillRect(0, 0, played, height);
    if (deck.loop) {
      ctx.fillStyle = 'rgba(88,230,160,0.5)';
      ctx.fillRect(x(deck.loop.start), 0, Math.max(2, x(deck.loop.end) - x(deck.loop.start)), height);
    }
    deck.hotCues.forEach((cue, i) => {
      if (cue === null) return;
      ctx.fillStyle = HOT_CUE_COLORS[i];
      ctx.fillRect(x(cue) - 0.75, 0, 1.5, height);
      ctx.fillRect(x(cue) - 2.5, 0, 5, 4);
    });
    ctx.fillStyle = '#ffb547';
    ctx.fillRect(x(deck.cuePoint), 0, 1.5, height);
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
