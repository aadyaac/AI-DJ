// Things that matter when DJing from a phone or tablet.

import { useEffect } from 'react';
import type { AudioEngine } from './audio/engine';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
}

// Keeps the screen on while music plays: a phone that dims and locks mid-set
// can stop the audio, and you'd lose sight of the decks.
export function useKeepAwake(engine: AudioEngine): void {
  const playing = engine.decks.some((d) => d.playing);
  useEffect(() => {
    const wakeLock = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
    if (!playing || !wakeLock) return;
    let lock: WakeLockSentinelLike | null = null;
    let stopped = false;
    const take = () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      wakeLock
        .request('screen')
        .then((l) => {
          if (stopped) void l.release();
          else lock = l;
        })
        .catch(() => {
          // Not allowed (battery saver, or not a secure page): carry on.
        });
    };
    take();
    // The lock is dropped when the app goes to the background; take it again
    // on coming back.
    document.addEventListener('visibilitychange', take);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release();
    };
  }, [playing]);
}

// On iPhones, web audio counts as "ambient" sound and the silent switch mutes
// it. Asking for "playback" makes it play like a music app.
export function playThroughSilentSwitch(): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
}
