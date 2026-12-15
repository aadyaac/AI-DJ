import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { AudioEngine } from './audio/engine';

// Re-render when the engine's state changes (play, load, sync, knobs...).
export function useEngine(engine: AudioEngine): number {
  return useSyncExternalStore(engine.subscribe, engine.getVersion);
}

// Calls `draw` on every animation frame while mounted. Used for things that
// move continuously (waveforms, timers, meters) without re-rendering React.
export function useAnimationFrame(draw: () => void): void {
  const ref = useRef(draw);
  ref.current = draw;
  useEffect(() => {
    let id = 0;
    const loop = () => {
      ref.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const tenths = Math.floor((s * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
}
