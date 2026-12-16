import { useRef, useState } from 'react';
import type { AudioEngine } from '../audio/engine';
import type { CoachView } from '../audio/coach';
import { useAnimationFrame } from '../hooks';
import { BlendRater } from './BlendRater';

export interface NextUp {
  title: string;
  reason: string;
  deck: 1 | 2;
  picked: boolean; // already loaded on `deck`, waiting to play
  action: string | null; // button label ("Load on 2", "Skip"), or none
  onAction: () => void;
}

// The banner that tells you when to bring in the next track and what to do
// during the blend, and which track should come next.
export function TransitionCoach({
  engine,
  nextUp,
  onAdjust,
  onMessage,
}: {
  engine: AudioEngine;
  nextUp: NextUp | null;
  onAdjust: (() => void) | null; // open the set plan to change it mid-set
  onMessage: (m: string) => void;
}) {
  const [view, setView] = useState<CoachView>(() => engine.coachView());
  const key = useRef('');
  const bar = useRef<HTMLDivElement>(null);

  // Work it out every frame, but only re-render when the words change.
  useAnimationFrame(() => {
    const v = engine.coachView();
    const k = [v.tone, v.headline, v.detail, v.tips.join('|'), v.countdown, v.progress ? 1 : 0].join('~');
    if (k !== key.current) {
      key.current = k;
      setView(v);
    }
    if (bar.current && v.progress) bar.current.style.width = `${v.progress.value * 100}%`;
  });

  return (
    <section className={`coach tone-${view.tone}`} aria-live="polite">
      <div className="coach-signal">
        {view.countdown !== null ? (
          <div className="countdown" aria-label={`${view.countdown} beats`}>
            {[4, 3, 2, 1].map((n) => (
              <i key={n} className={n === view.countdown ? 'now' : n > view.countdown! ? 'past' : ''}>
                {n}
              </i>
            ))}
          </div>
        ) : (
          <span className="coach-dot" />
        )}
      </div>
      <div className="coach-text">
        <strong>{view.headline}</strong>
        <span>{view.detail}</span>
        {view.progress && (
          <div className="coach-progress" title="Blend progress (white mark: bass swap)">
            <div ref={bar} className="fill" />
            <div className="swap" style={{ left: `${view.progress.swapAt * 100}%` }} />
          </div>
        )}
        {!engine.transition && <BlendRater engine={engine} onMessage={onMessage} />}
      </div>
      {nextUp && (
        <div className="coach-next" title={nextUp.reason}>
          <span className="label">{nextUp.picked ? `Up next on Deck ${nextUp.deck}` : 'Best next track'}</span>
          <strong>{nextUp.title}</strong>
          <span className="reason">{nextUp.reason}</span>
          <div className="next-actions">
            {nextUp.action && (
              <button className="btn small" onClick={nextUp.onAction}>
                {nextUp.action}
              </button>
            )}
            {onAdjust && (
              <button className="btn small adjust" onClick={onAdjust} title="Change the plan for the rest of the set">
                ✦ Adjust
              </button>
            )}
          </div>
        </div>
      )}
      {view.tips.length > 0 && (
        <ul className="coach-tips">
          {view.tips.slice(0, nextUp ? 1 : 2).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      <button
        className={`btn auto${engine.autoMix ? ' on' : ''}`}
        onClick={() => engine.setAutoMix(!engine.autoMix)}
        title="Auto: pick the next track, start it at the right moment and do the blend for you"
      >
        AUTO {engine.autoMix ? 'ON' : 'OFF'}
      </button>
    </section>
  );
}
