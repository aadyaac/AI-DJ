import { useState } from 'react';
import { camelotColor, parseCamelot } from '../music/camelot';
import { QUICK_CHANGES, type SetPlan } from '../music/setPlan';
import type { Track } from '../types';

export const PRESETS = [
  'Chill warm-up that slowly builds to a peak',
  'Peak-time party: high energy all the way',
  'Sunset session: mellow and groovy, end deep',
  'Start chill, peak in the middle, wind down at the end',
];

export const LENGTHS: { label: string; minutes: number | null }[] = [
  { label: 'Any length', minutes: null },
  { label: '30 min', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '90 min', minutes: 90 },
  { label: '2 hours', minutes: 120 },
];

export interface SetPlannerProps {
  tracks: Track[];
  plan: SetPlan | null;
  planning: boolean;
  playedIds: Set<string>;
  loadedIds: [string | null, string | null];
  lockedDecks: [boolean, boolean];
  nextId: string | null;
  onPlan: (vibe: string, minutes: number | null) => void;
  adjusting: boolean;
  live: boolean; // a deck is playing
  onAdjust: (feedback: string) => void;
  onClear: () => void;
  onLoad: (deck: 1 | 2, trackId: string) => void;
  onBack: () => void;
}

function duration(s: number): string {
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

// Energy of each planned track (bars) against where the plan wants the set
// to be (line).
function EnergyArc({ plan, tracks }: { plan: SetPlan; tracks: Map<string, Track> }) {
  const n = plan.steps.length;
  const w = 100 / n;
  const y = (e: number) => 40 - (e / 10) * 36;
  const line = plan.steps.map((s, i) => `${(i + 0.5) * w},${y(s.energyTarget)}`).join(' ');
  return (
    <svg className="energy-arc" viewBox="0 0 100 42" preserveAspectRatio="none" aria-label="Energy over the set">
      <defs>
        <linearGradient id="arc-fill" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#5f9bff" />
          <stop offset="100%" stopColor="#ff5fd2" />
        </linearGradient>
      </defs>
      {plan.steps.map((s, i) => {
        const e = tracks.get(s.trackId)?.analysis?.energy ?? 0;
        return <rect key={s.trackId} x={i * w + w * 0.15} y={y(e)} width={w * 0.7} height={40 - y(e)} fill="url(#arc-fill)" opacity={0.75} />;
      })}
      <polyline points={line} fill="none" stroke="#fff" strokeWidth={0.8} vectorEffect="non-scaling-stroke" strokeDasharray="3 2" />
    </svg>
  );
}

export function SetPlanner(props: SetPlannerProps) {
  const { tracks, plan, planning, playedIds, loadedIds, lockedDecks, nextId } = props;
  const [vibe, setVibe] = useState(plan?.vibe ?? '');
  const [minutes, setMinutes] = useState<number | null>(plan?.minutes ?? null);
  const [feedback, setFeedback] = useState('');
  const adjust = (text: string) => {
    if (!text.trim() || props.adjusting) return;
    props.onAdjust(text.trim());
    setFeedback('');
  };
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const ready = tracks.filter((t) => t.status === 'ready').length;

  return (
    <section className="library planner">
      <div className="library-bar">
        <button className="btn small" onClick={props.onBack}>
          ← Collection
        </button>
        <strong>Plan a set</strong>
        <span className="library-hint">Describe the vibe. The plan then decides what plays next.</span>
      </div>
      <div className="planner-body">
        {plan && (
          <div className={`plan-adjust${props.live ? ' live' : ''}`}>
            <strong>{props.live ? 'Mid-set: how is it going?' : 'Change the plan'}</strong>
            <div className="quick-changes">
              {QUICK_CHANGES.map((q) => (
                <button key={q.label} type="button" className="chip strong" disabled={props.adjusting} onClick={() => adjust(q.feedback)}>
                  {q.label}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                adjust(feedback);
              }}
            >
              <input
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Or say what's happening, e.g. the crowd loves the vocal tracks, 30 minutes left"
                aria-label="Change for the rest of the set"
              />
              <button className="btn add" type="submit" disabled={props.adjusting || !feedback.trim()}>
                {props.adjusting ? 'Updating…' : 'Update plan'}
              </button>
            </form>
            {plan.adjustments && plan.adjustments.length > 0 && (
              <ul className="adjustments">
                {plan.adjustments.slice(-3).map((a) => (
                  <li key={a.at}>
                    <span>{clock(a.at)}</span> {a.feedback}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <form
          className="plan-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (vibe.trim()) props.onPlan(vibe.trim(), minutes);
          }}
        >
          <textarea
            value={vibe}
            onChange={(e) => setVibe(e.target.value)}
            placeholder="e.g. Rooftop party: start chill while people arrive, peak around midnight, end with feel-good tracks"
            rows={2}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (vibe.trim()) props.onPlan(vibe.trim(), minutes);
              }
            }}
          />
          <div className="plan-controls">
            <div className="presets">
              {PRESETS.map((p) => (
                <button type="button" key={p} className="chip" onClick={() => setVibe(p)}>
                  {p}
                </button>
              ))}
            </div>
            <select value={minutes ?? ''} onChange={(e) => setMinutes(e.target.value ? Number(e.target.value) : null)} aria-label="Set length">
              {LENGTHS.map((l) => (
                <option key={l.label} value={l.minutes ?? ''}>
                  {l.label}
                </option>
              ))}
            </select>
            <button className="btn add" type="submit" disabled={planning || !vibe.trim() || ready === 0}>
              {planning ? 'Planning…' : plan ? '✦ New plan' : '✦ Plan set'}
            </button>
          </div>
          {ready === 0 && <span className="plan-note">Add some analyzed tracks to your collection first.</span>}
        </form>

        {plan && (
          <div className="plan-result">
            <div className="plan-summary">
              <span className={`source ${plan.source}`}>{plan.source === 'claude' ? 'Planned by Claude' : 'Planned without AI'}</span>
              <p>{plan.summary}</p>
              {plan.notice && <p className="plan-note">{plan.notice}</p>}
              <button className="btn small" onClick={props.onClear}>
                Clear plan
              </button>
            </div>
            <EnergyArc plan={plan} tracks={byId} />
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th className="col-load">Load</th>
                    <th>Track</th>
                    <th className="num">BPM</th>
                    <th>Key</th>
                    <th className="num">Energy</th>
                    <th>Why</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {plan.steps.map((s, i) => {
                    const t = byId.get(s.trackId);
                    const a = t?.analysis;
                    const c = a ? parseCamelot(a.camelot) : null;
                    const onDeck = loadedIds.indexOf(s.trackId);
                    const status =
                      onDeck >= 0 ? `On deck ${onDeck + 1}` : playedIds.has(s.trackId) ? 'Played' : s.trackId === nextId ? '★ Next' : '';
                    return (
                      <tr key={s.trackId} className={`${playedIds.has(s.trackId) && onDeck < 0 ? 'played' : ''}${s.trackId === nextId ? ' suggested' : ''}`}>
                        <td className="num">{i + 1}</td>
                        <td className="col-load">
                          {([1, 2] as const).map((d) => (
                            <button
                              key={d}
                              className={`load load-${d}`}
                              disabled={!a || lockedDecks[d - 1]}
                              title={lockedDecks[d - 1] ? `Deck ${d} is playing` : `Load onto deck ${d}`}
                              onClick={() => props.onLoad(d, s.trackId)}
                            >
                              {d}
                            </button>
                          ))}
                        </td>
                        <td className="col-title">
                          <span className="name">{t?.title ?? '(removed from collection)'}</span>
                          {a && <span className="sub">{duration(a.duration)}</span>}
                        </td>
                        <td className="num">{a ? a.bpm.toFixed(1) : ''}</td>
                        <td>
                          {a && (
                            <span className="key-badge" style={c ? { background: camelotColor(c) } : undefined}>
                              {a.camelot}
                            </span>
                          )}
                        </td>
                        <td className="num">
                          {a ? a.energy : ''}
                          <span className="target"> / {s.energyTarget}</span>
                        </td>
                        <td className="why">{s.why}</td>
                        <td className="match">{status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
