import { useEffect, useRef, useState } from 'react';
import type { AudioEngine } from '../audio/engine';
import { download } from '../audio/recorder';
import { PROBLEMS, describePrefs, type BlendProblem } from '../library/blendRatings';

// After an Auto blend: thumbs up or down, and what was wrong. Shown for a
// few minutes after the blend, until rated or closed.
const SHOW_FOR_MS = 4 * 60 * 1000;

export function BlendRater({ engine, onMessage }: { engine: AudioEngine; onMessage: (m: string) => void }) {
  const last = engine.lastBlend;
  const [stage, setStage] = useState<'ask' | 'problems' | 'thanks'>('ask');
  const [problems, setProblems] = useState<BlendProblem[]>([]);
  const [closed, setClosed] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const box = useRef<HTMLDivElement>(null);
  // The banner clips what's outside it, so the question floats over the page.
  const [popAt, setPopAt] = useState<{ left: number; top: number } | null>(null);
  const id = last?.id;

  // A new blend: ask again.
  useEffect(() => {
    setStage('ask');
    setProblems([]);
  }, [id]);
  // Hide after a while, and the thanks after a few seconds.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), stage === 'thanks' ? 4000 : 15000);
    return () => clearInterval(t);
  }, [stage]);
  useEffect(() => {
    if (stage !== 'thanks' || !id) return;
    const t = setTimeout(() => setClosed(id), 4000);
    return () => clearTimeout(t);
  }, [stage, id]);

  if (!last || closed === last.id || now - last.at > SHOW_FOR_MS) return null;
  if (last.rating && stage === 'ask') return null;

  const saveClip = () => {
    void engine.recorder
      .clip(60)
      .then((c) => {
        download(c.blob, c.name);
        onMessage(`Saved the last ${Math.round(c.seconds)} s (with the blend) as ${c.name}`);
      })
      .catch((e: unknown) => onMessage(e instanceof Error ? e.message : 'Couldn’t save a clip.'));
  };

  if (stage === 'thanks') {
    const learned = describePrefs(engine.blendPrefs);
    return (
      <div className="blend-rate thanks" role="status">
        {last.rating === 'up' ? 'Thanks! ' : 'Noted. '}
        {learned.length ? `Auto now: ${learned.join('; ').toLowerCase()}.` : 'Auto learns from a few ratings.'}
        {last.problems?.includes('beats') && ' If one track’s beats are off, click its BPM to fix its grid.'}
      </div>
    );
  }

  return (
    <div className="blend-rate" ref={box}>
      <span className="br-q">
        Blend into <b>{last.to.title}</b>?
      </span>
      <button
        className="btn small br-up"
        aria-label="Good blend"
        title="Good blend"
        onClick={() => {
          engine.rateBlend(last.id, 'up');
          setStage('thanks');
        }}
      >
        👍
      </button>
      <button
        className={`btn small br-down${stage === 'problems' ? ' on' : ''}`}
        aria-label="Bad blend"
        title="Bad blend"
        onClick={() => {
          const r = box.current?.getBoundingClientRect();
          if (r) setPopAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 430)), top: r.bottom + 6 });
          setStage(stage === 'problems' ? 'ask' : 'problems');
        }}
      >
        👎
      </button>
      <button className="br-close" aria-label="Don’t rate" title="Don’t rate this one" onClick={() => setClosed(last.id)}>
        ✕
      </button>
      {stage === 'problems' && (
        <div className="br-pop" role="dialog" aria-label="What was wrong?" style={popAt ?? undefined}>
          <strong>What was wrong?</strong>
          <div className="br-chips">
            {PROBLEMS.map((p) => (
              <button
                key={p.id}
                className={`chip${problems.includes(p.id) ? ' on' : ''}`}
                aria-pressed={problems.includes(p.id)}
                onClick={() => setProblems((ps) => (ps.includes(p.id) ? ps.filter((x) => x !== p.id) : [...ps, p.id]))}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="br-actions">
            {engine.recorder.canClip && (
              <button className="btn small" onClick={saveClip} title="Download the last minute of the mix, to listen again or send to someone">
                Save a clip of it
              </button>
            )}
            <button
              className="btn small br-done"
              onClick={() => {
                engine.rateBlend(last.id, 'down', problems);
                setStage('thanks');
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
