import { useState } from 'react';
import { camelotColor, parseCamelot } from '../music/camelot';
import { describePrefs, type BlendPrefs, type BlendRecord } from '../library/blendRatings';
import { setEnd, setMinutes, tracklistText, type PlayedSet } from '../library/sets';

export interface HistoryViewProps {
  sets: PlayedSet[];
  blends: BlendRecord[];
  prefs: BlendPrefs;
  knownIds: Set<string>; // tracks still in the collection
  onBack: () => void;
  onDelete: (setId: string) => void;
  onSaveAsCrate: (set: PlayedSet) => void;
  onResetRatings: () => void;
  onMessage: (text: string) => void;
}

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

function fileName(s: PlayedSet): string {
  const d = new Date(s.startedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ai-dj-set-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
}

export function HistoryView({ sets, blends, prefs, knownIds, onBack, onDelete, onSaveAsCrate, onResetRatings, onMessage }: HistoryViewProps) {
  const newestFirst = [...sets].reverse();
  const [open, setOpen] = useState<string | null>(newestFirst[0]?.id ?? null);
  const learned = describePrefs(prefs);
  const rated = blends.filter((b) => b.rating);

  // The rated blend into a track, if it happened during this set.
  const blendInto = (s: PlayedSet, i: number): BlendRecord | undefined => {
    if (i === 0) return undefined;
    const from = s.tracks[i - 1].trackId;
    const to = s.tracks[i].trackId;
    const end = setEnd(s) + 10 * 60_000;
    return blends.find((b) => b.from.id === from && b.to.id === to && b.at >= s.startedAt && b.at <= end);
  };

  const copy = async (s: PlayedSet) => {
    try {
      await navigator.clipboard.writeText(tracklistText(s));
      onMessage('Tracklist copied.');
    } catch {
      onMessage('Couldn’t copy. Use Download instead.');
    }
  };
  const download = (s: PlayedSet) => {
    const url = URL.createObjectURL(new Blob([tracklistText(s)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(s);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="library planner history">
      <div className="library-bar">
        <button className="btn small" onClick={onBack}>
          ← Collection
        </button>
        <strong>Set history</strong>
        <span className="library-hint">Every set you play is saved here with its tracklist.</span>
      </div>
      <div className="planner-body">
        <div className="learned">
          <strong>What Auto has learned</strong>
          {learned.length ? (
            <ul>
              {learned.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : (
            <span className="plan-note">
              {rated.length
                ? `Nothing to change yet (${rated.length} blend${rated.length === 1 ? '' : 's'} rated).`
                : 'Rate Auto’s blends with 👍 / 👎 after they finish, and it learns what you like.'}
            </span>
          )}
          {rated.length > 0 && (
            <button
              className="btn small"
              onClick={() => {
                if (confirm('Forget every blend rating? Auto goes back to its default blends.')) onResetRatings();
              }}
            >
              Reset ratings ({rated.length})
            </button>
          )}
        </div>

        {newestFirst.length === 0 && (
          <div className="empty">
            <strong>No sets yet</strong>
            <span className="plan-note">Play some tracks and the set shows up here, with the time each one started.</span>
          </div>
        )}

        {newestFirst.map((s) => {
          const isOpen = open === s.id;
          const date = new Date(s.startedAt);
          return (
            <div key={s.id} className={`set-card${isOpen ? ' open' : ''}`}>
              <button className="set-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)}>
                <span className="set-date">
                  {date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                  <span className="plan-note"> {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                </span>
                <span className="plan-note">
                  {s.tracks.length} track{s.tracks.length === 1 ? '' : 's'} · {setMinutes(s)} min
                </span>
                <span className="set-arrow">{isOpen ? '▾' : '▸'}</span>
              </button>
              {isOpen && (
                <>
                  <table>
                    <tbody>
                      {s.tracks.map((t, i) => {
                        const c = parseCamelot(t.camelot);
                        const b = blendInto(s, i);
                        return (
                          <tr key={`${t.trackId}-${i}`} className={knownIds.has(t.trackId) ? '' : 'gone'}>
                            <td className="num set-time">{clock(t.at - s.startedAt)}</td>
                            <td className="col-title">
                              <span className="name">{t.title}</span>
                            </td>
                            <td className="num">{t.bpm.toFixed(0)}</td>
                            <td>
                              <span className="key-badge" style={c ? { background: camelotColor(c) } : undefined}>
                                {t.camelot}
                              </span>
                            </td>
                            <td className="set-rating" title={b ? `Auto's ${b.style} blend${b.problems?.length ? `: ${b.problems.join(', ')}` : ''}` : undefined}>
                              {b?.rating === 'up' ? '👍' : b?.rating === 'down' ? '👎' : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="set-actions">
                    <button className="btn small" onClick={() => void copy(s)}>
                      Copy tracklist
                    </button>
                    <button className="btn small" onClick={() => download(s)}>
                      Download .txt
                    </button>
                    <button className="btn small" onClick={() => onSaveAsCrate(s)}>
                      Save as crate
                    </button>
                    <button
                      className="btn small danger"
                      onClick={() => {
                        if (confirm('Delete this set from your history?')) onDelete(s.id);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
