import { camelotColor, keyName, mixAdvice, parseCamelot, type MixAdvice } from '../music/camelot';
import type { Track } from '../types';

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

const RATING_LABEL: Record<MixAdvice['rating'], string> = {
  great: 'Great mix',
  key: 'Key match',
  tempo: 'Tempo match',
  poor: '',
};

function adviceTitle(a: MixAdvice): string {
  const keyText = {
    same: 'same key',
    adjacent: 'neighbouring key',
    relative: 'relative major/minor',
    none: 'keys clash',
  }[a.keyMatch];
  return `${keyText}, ${(a.tempoChange * 100).toFixed(1)}% tempo change`;
}

export interface TrackListProps {
  tracks: Track[];
  selectedId: string | null;
  playingId: string | null;
  onSelect: (id: string | null) => void;
  onPlay: (id: string) => void;
  onRemove: (id: string) => void;
}

export function TrackList({ tracks, selectedId, playingId, onSelect, onPlay, onRemove }: TrackListProps) {
  const selected = tracks.find((t) => t.id === selectedId && t.analysis);

  return (
    <ul className="tracks">
      {tracks.map((t) => {
        const a = t.analysis;
        const camelot = a ? parseCamelot(a.camelot) : null;
        const advice =
          selected && a && t.id !== selected.id
            ? mixAdvice(
                { bpm: selected.analysis!.bpm, camelot: parseCamelot(selected.analysis!.camelot) },
                { bpm: a.bpm, camelot },
              )
            : null;
        return (
          <li
            key={t.id}
            className={`track${t.id === selectedId ? ' selected' : ''}${advice ? ` rate-${advice.rating}` : ''}`}
            onClick={() => onSelect(t.id === selectedId ? null : t.id)}
          >
            <button
              className="play"
              aria-label={playingId === t.id ? `Stop ${t.title}` : `Play ${t.title}`}
              onClick={(e) => {
                e.stopPropagation();
                onPlay(t.id);
              }}
            >
              {playingId === t.id ? '■' : '▶'}
            </button>

            <div className="title">
              <span className="name">{t.title}</span>
              {t.status === 'ready' && a && (
                <span className="sub">
                  {keyName(a.key, a.scale)} · {formatTime(a.duration)}
                  {a.bpmConfidence < 2 && <span className="warn" title="Tempo detection wasn't confident for this track"> · tempo uncertain</span>}
                </span>
              )}
              {t.status === 'queued' && <span className="sub">Waiting…</span>}
              {t.status === 'analyzing' && <span className="sub analyzing">Analyzing…</span>}
              {t.status === 'error' && <span className="sub error">{t.error}</span>}
            </div>

            {a ? (
              <>
                <span className="bpm" title="Tempo (beats per minute)">
                  {a.bpm.toFixed(1)}
                  <small>BPM</small>
                </span>
                <span
                  className="camelot"
                  style={camelot ? { background: camelotColor(camelot) } : undefined}
                  title={`${keyName(a.key, a.scale)} (Camelot ${a.camelot})`}
                >
                  {a.camelot}
                </span>
                <span className="energy" title={`Energy ${a.energy}/10`}>
                  <span style={{ width: `${a.energy * 10}%`, background: `hsl(${220 - (a.energy - 1) * 24} 75% 55%)` }} />
                </span>
              </>
            ) : (
              <span className="placeholder" />
            )}

            <span className="advice" title={advice ? adviceTitle(advice) : undefined}>
              {advice ? RATING_LABEL[advice.rating] : ''}
            </span>

            <button
              className="remove"
              aria-label={`Remove ${t.title}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(t.id);
              }}
            >
              ✕
            </button>
          </li>
        );
      })}
    </ul>
  );
}
