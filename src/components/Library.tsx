import { useMemo, useState } from 'react';
import { camelotColor, keyName, mixAdvice, parseCamelot, type MixAdvice } from '../music/camelot';
import type { Track, TrackAnalysis } from '../types';

type SortKey = 'added' | 'title' | 'bpm' | 'key' | 'energy' | 'match';

const RATING: Record<MixAdvice['rating'], { label: string; order: number }> = {
  great: { label: 'Great mix', order: 0 },
  key: { label: 'Key match', order: 1 },
  tempo: { label: 'Tempo match', order: 2 },
  poor: { label: '—', order: 3 },
};

function duration(s: number): string {
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

export interface LibraryProps {
  tracks: Track[];
  // The track playing on the leading deck: the library rates every other
  // track by how well it would mix after it.
  reference: { deck: 1 | 2; title: string; analysis: TrackAnalysis; bpmNow: number } | null;
  suggestedId?: string | null; // the track picked to play next
  planLabel: string;
  onPlan: () => void; // open the set planner
  onStream: () => void; // open Planner mode (Spotify, Apple Music)
  loadedIds: [string | null, string | null];
  lockedDecks: [boolean, boolean];
  onLoad: (deck: 1 | 2, trackId: string) => void;
  onRemove: (trackId: string) => void;
  onAddFiles: () => void;
  onDemo: () => void; // add the demo tracks
  demoLoading: string | null;
}

export function Library({ tracks, reference, suggestedId, planLabel, onPlan, onStream, loadedIds, lockedDecks, onLoad, onRemove, onAddFiles, onDemo, demoLoading }: LibraryProps) {
  const [sort, setSort] = useState<SortKey>('added');
  const [query, setQuery] = useState('');

  const advice = (t: Track): MixAdvice | null => {
    if (!reference || !t.analysis) return null;
    return mixAdvice(
      { bpm: reference.bpmNow, camelot: parseCamelot(reference.analysis.camelot) },
      { bpm: t.analysis.bpm, camelot: parseCamelot(t.analysis.camelot) },
    );
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = tracks.filter((t) => !q || t.title.toLowerCase().includes(q));
    const num = (t: Track, f: (a: TrackAnalysis) => number) => (t.analysis ? f(t.analysis) : Infinity);
    const camelotValue = (t: Track) => {
      const c = t.analysis ? parseCamelot(t.analysis.camelot) : null;
      return c ? c.number * 2 + (c.letter === 'B' ? 1 : 0) : Infinity;
    };
    switch (sort) {
      case 'title':
        return list.sort((a, b) => a.title.localeCompare(b.title));
      case 'bpm':
        return list.sort((a, b) => num(a, (x) => x.bpm) - num(b, (x) => x.bpm));
      case 'key':
        return list.sort((a, b) => camelotValue(a) - camelotValue(b));
      case 'energy':
        return list.sort((a, b) => num(b, (x) => x.energy) - num(a, (x) => x.energy));
      case 'match':
        return list.sort((a, b) => {
          const score = (t: Track) => {
            const adv = advice(t);
            return adv ? RATING[adv.rating].order + adv.tempoChange : 99;
          };
          return score(a) - score(b);
        });
      default:
        return list;
    }
  }, [tracks, sort, query, reference]);

  const header = (key: SortKey, label: string, className = '') => (
    <th className={`${className}${sort === key ? ' sorted' : ''}`} onClick={() => setSort(key)}>
      {label}
    </th>
  );

  return (
    <section className="library">
      <div className="library-bar">
        <strong>Collection</strong>
        <span className="library-hint">
          {reference
            ? `Match = how well each track mixes after Deck ${reference.deck}: ${reference.title}`
            : 'Load a track onto a deck to see what mixes well with it.'}
        </span>
        <input className="search" placeholder="Search tracks" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn plan" onClick={onPlan}>
          {planLabel}
        </button>
        <button className="btn small stream-btn" onClick={onStream} title="Plan a set from Spotify or Apple Music">
          ♫ Spotify / Apple Music
        </button>
        <button className="btn add" onClick={onAddFiles}>
          + Add tracks
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="col-load">Load</th>
              {header('title', 'Track')}
              {header('bpm', 'BPM', 'num')}
              {header('key', 'Key')}
              {header('energy', 'Energy')}
              <th className="num">Time</th>
              {header('match', 'Match')}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const a = t.analysis;
              const c = a ? parseCamelot(a.camelot) : null;
              const adv = advice(t);
              const onDeck = loadedIds.indexOf(t.id);
              return (
                <tr
                  key={t.id}
                  className={`${adv ? `rate-${adv.rating}` : ''}${onDeck >= 0 ? ` on-deck-${onDeck + 1}` : ''}${t.id === suggestedId ? ' suggested' : ''}`}
                  onDoubleClick={() => {
                    if (!a) return;
                    const target: 1 | 2 = !loadedIds[0] ? 1 : !loadedIds[1] ? 2 : !lockedDecks[1] ? 2 : 1;
                    if (!lockedDecks[target - 1]) onLoad(target, t.id);
                  }}
                >
                  <td className="col-load">
                    {([1, 2] as const).map((d) => (
                      <button
                        key={d}
                        className={`load load-${d}`}
                        disabled={!a || lockedDecks[d - 1]}
                        title={lockedDecks[d - 1] ? `Deck ${d} is playing` : `Load onto deck ${d}`}
                        onClick={() => onLoad(d, t.id)}
                      >
                        {d}
                      </button>
                    ))}
                  </td>
                  <td className="col-title">
                    <span className="name">{t.title}</span>
                    {t.status === 'queued' && <span className="sub">Waiting to analyze…</span>}
                    {t.status === 'analyzing' && <span className="sub analyzing">Analyzing…</span>}
                    {t.status === 'error' && <span className="sub error">{t.error}</span>}
                  </td>
                  <td className="num">{a ? a.bpm.toFixed(1) : ''}</td>
                  <td>
                    {a && (
                      <span className="key-cell" title={keyName(a.key, a.scale)}>
                        <span className="key-badge" style={c ? { background: camelotColor(c) } : undefined}>
                          {a.camelot}
                        </span>
                        <span className="key-name">{keyName(a.key, a.scale)}</span>
                      </span>
                    )}
                  </td>
                  <td>
                    {a && (
                      <span className="energy" title={`Energy ${a.energy}/10`}>
                        <span style={{ width: `${a.energy * 10}%` }} />
                      </span>
                    )}
                  </td>
                  <td className="num">{a ? duration(a.duration) : ''}</td>
                  <td className="match">
                    {t.id === suggestedId && <span className="next-badge">★ Next</span>}
                    {adv && onDeck < 0 ? RATING[adv.rating].label : onDeck >= 0 ? `On deck ${onDeck + 1}` : ''}
                  </td>
                  <td>
                    <button className="remove" aria-label={`Remove ${t.title}`} onClick={() => onRemove(t.id)}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {tracks.length === 0 && (
          <div className="empty">
            <button className="empty-add" onClick={onAddFiles}>
              <strong>Drop songs anywhere, or click to add them</strong>
              <span>MP3, WAV, M4A, FLAC… Files stay on your device.</span>
            </button>
            <span className="empty-or">or</span>
            <button className="btn add demo-btn" onClick={onDemo} disabled={!!demoLoading}>
              {demoLoading ?? '▶ Try it with 5 demo tracks'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
