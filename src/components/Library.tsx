import { useEffect, useMemo, useRef, useState } from 'react';
import type { Crate } from '../library/crates';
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
  onHistory: () => void; // open set history
  // Crates
  crates: Crate[];
  crateId: string | null; // the crate shown, null = everything
  onPickCrate: (id: string | null) => void;
  onNewCrate: (name: string, trackId?: string) => void;
  onToggleCrate: (crateId: string, trackId: string) => void;
  onRenameCrate: (crateId: string, name: string) => void;
  onDeleteCrate: (crateId: string) => void;
  crateOnly: boolean; // Auto and the suggestions pick only from the crate
  onCrateOnly: (on: boolean) => void;
}

// The crates a track is in, as checkboxes, plus "New crate…".
function CrateMenu({ track, crates, anchor, onToggle, onNew, onClose }: {
  track: Track;
  crates: Crate[];
  anchor: DOMRect;
  onToggle: (crateId: string) => void;
  onNew: (name: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [name, setName] = useState('');
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [onClose]);
  // Fixed, so the table's scrolling doesn't clip it; opens upwards near the bottom.
  const below = anchor.bottom + 260 < window.innerHeight;
  const style = {
    right: Math.max(8, window.innerWidth - anchor.right),
    ...(below ? { top: anchor.bottom + 4 } : { bottom: window.innerHeight - anchor.top + 4 }),
  };
  return (
    <div className="crate-menu" ref={ref} style={style} role="dialog" aria-label={`Crates for ${track.title}`}>
      <strong>Add to crate</strong>
      {crates.map((c) => (
        <label key={c.id}>
          <input type="checkbox" checked={c.trackIds.includes(track.id)} onChange={() => onToggle(c.id)} />
          {c.name}
        </label>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onNew(name);
          setName('');
        }}
      >
        <input placeholder="New crate…" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <button className="btn small" disabled={!name.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}

export function Library(props: LibraryProps) {
  const { tracks: allTracks, reference, suggestedId, planLabel, onPlan, onStream, loadedIds, lockedDecks, onLoad, onRemove, onAddFiles, onDemo, demoLoading, crates, crateId } = props;
  const [sort, setSort] = useState<SortKey>('added');
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ trackId: string; anchor: DOMRect } | null>(null);
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const [crateName, setCrateName] = useState('');
  const crate = crates.find((c) => c.id === crateId) ?? null;
  const tracks = useMemo(() => {
    if (!crate) return allTracks;
    const inCrate = new Set(crate.trackIds);
    return allTracks.filter((t) => inCrate.has(t.id));
  }, [allTracks, crate]);
  const crateCount = (c: Crate) => {
    const ids = new Set(allTracks.map((t) => t.id));
    return c.trackIds.filter((id) => ids.has(id)).length;
  };
  const submitName = () => {
    const name = crateName.trim();
    if (name) {
      if (naming === 'rename' && crate) props.onRenameCrate(crate.id, name);
      else props.onNewCrate(name);
    }
    setNaming(null);
    setCrateName('');
  };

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
    <section className="library collection">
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
        <button className="btn small" onClick={props.onHistory} title="Sets you've played, with tracklists">
          ⏱ History
        </button>
        <button className="btn add" onClick={onAddFiles}>
          + Add tracks
        </button>
      </div>
      <div className="crate-bar" role="tablist" aria-label="Crates">
        <button role="tab" aria-selected={!crate} className={`chip${!crate ? ' on' : ''}`} onClick={() => props.onPickCrate(null)}>
          All <span className="count">{allTracks.length}</span>
        </button>
        {crates.map((c) => (
          <button
            key={c.id}
            role="tab"
            aria-selected={c.id === crateId}
            className={`chip${c.id === crateId ? ' on' : ''}`}
            onClick={() => props.onPickCrate(c.id)}
          >
            {c.name} <span className="count">{crateCount(c)}</span>
          </button>
        ))}
        {naming ? (
          <form
            className="crate-name"
            onSubmit={(e) => {
              e.preventDefault();
              submitName();
            }}
          >
            <input
              autoFocus
              placeholder="Crate name"
              value={crateName}
              maxLength={40}
              onChange={(e) => setCrateName(e.target.value)}
              onBlur={submitName}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setCrateName('');
                  setNaming(null);
                }
              }}
            />
          </form>
        ) : (
          <button className="chip new-crate" onClick={() => setNaming('new')}>
            + New crate
          </button>
        )}
        {crate && !naming && (
          <span className="crate-tools">
            <label className="crate-only" title="Auto, the Next pick and the set planner use only tracks from this crate">
              <input type="checkbox" checked={props.crateOnly} onChange={(e) => props.onCrateOnly(e.target.checked)} />
              Auto picks from this crate
            </label>
            <button
              className="btn small"
              onClick={() => {
                setCrateName(crate.name);
                setNaming('rename');
              }}
            >
              Rename
            </button>
            <button
              className="btn small"
              onClick={() => {
                if (confirm(`Delete the crate "${crate.name}"? The tracks stay in your collection.`)) props.onDeleteCrate(crate.id);
              }}
            >
              Delete
            </button>
          </span>
        )}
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
                  <td className="col-actions">
                    <button
                      className={`crate-btn${crates.some((c) => c.trackIds.includes(t.id)) ? ' in' : ''}`}
                      aria-label={`Crates for ${t.title}`}
                      title="Add to a crate"
                      onClick={(e) => {
                        const anchor = e.currentTarget.getBoundingClientRect();
                        setMenu((m) => (m?.trackId === t.id ? null : { trackId: t.id, anchor }));
                      }}
                    >
                      ▤
                    </button>
                    <button className="remove" aria-label={`Remove ${t.title}`} onClick={() => onRemove(t.id)}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {crate && tracks.length === 0 && allTracks.length > 0 && (
          <div className="empty crate-empty">
            <strong>“{crate.name}” is empty</strong>
            <span>Press ▤ next to a track in All to put it in this crate.</span>
          </div>
        )}
        {allTracks.length === 0 && (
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
      {menu &&
        (() => {
          const t = allTracks.find((x) => x.id === menu.trackId);
          return t ? (
            <CrateMenu
              track={t}
              crates={crates}
              anchor={menu.anchor}
              onToggle={(cid) => props.onToggleCrate(cid, t.id)}
              onNew={(name) => props.onNewCrate(name, t.id)}
              onClose={() => setMenu(null)}
            />
          ) : null;
        })()}
    </section>
  );
}
