import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DropZone } from './components/DropZone';
import { TrackList } from './components/TrackList';
import { analyzeFile } from './analysis/analyzer';
import { deleteTrack, loadAudio, loadTracks, saveAudio, saveTrack } from './library/store';
import { mixAdvice, parseCamelot } from './music/camelot';
import type { Track } from './types';

type SortKey = 'added' | 'bpm' | 'key' | 'energy' | 'match';

function titleFromFile(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
}

function newId(): string {
  return crypto.randomUUID();
}

export default function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('added');
  const audio = useRef<HTMLAudioElement | null>(null);
  const audioUrl = useRef<string | null>(null);

  const update = useCallback((id: string, patch: Partial<Track>) => {
    setTracks((prev) =>
      prev.map((t) => {
        if (t.id !== id) return t;
        const next = { ...t, ...patch };
        void saveTrack(next);
        return next;
      }),
    );
  }, []);

  const runAnalysis = useCallback(
    (id: string, file: Blob) => {
      update(id, { status: 'queued' });
      analyzeFile(id, file, () => update(id, { status: 'analyzing' })).then(
        (analysis) => update(id, { status: 'ready', analysis, error: undefined }),
        (err: Error) => update(id, { status: 'error', error: err.message }),
      );
    },
    [update],
  );

  // Load the saved library, and re-analyse anything that was interrupted.
  useEffect(() => {
    void loadTracks().then(async (saved) => {
      setTracks(saved);
      for (const t of saved) {
        if (t.status === 'queued' || t.status === 'analyzing') {
          const file = await loadAudio(t.id);
          if (file) runAnalysis(t.id, file);
        }
      }
    });
  }, [runAnalysis]);

  const addFiles = useCallback(
    async (files: File[]) => {
      const added: Track[] = files.map((f, i) => ({
        id: newId(),
        title: titleFromFile(f.name),
        fileName: f.name,
        size: f.size,
        addedAt: Date.now() + i,
        status: 'queued',
      }));
      setTracks((prev) => [...prev, ...added]);
      for (let i = 0; i < files.length; i++) {
        await Promise.all([saveTrack(added[i]), saveAudio(added[i].id, files[i])]);
        runAnalysis(added[i].id, files[i]);
      }
    },
    [runAnalysis],
  );

  const stop = useCallback(() => {
    audio.current?.pause();
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = null;
    setPlayingId(null);
  }, []);

  const play = useCallback(
    async (id: string) => {
      if (playingId === id) {
        stop();
        return;
      }
      stop();
      const file = await loadAudio(id);
      if (!file) return;
      audioUrl.current = URL.createObjectURL(file);
      if (!audio.current) {
        audio.current = new Audio();
        audio.current.onended = () => setPlayingId(null);
      }
      audio.current.src = audioUrl.current;
      await audio.current.play();
      setPlayingId(id);
    },
    [playingId, stop],
  );

  const remove = useCallback(
    async (id: string) => {
      if (playingId === id) stop();
      if (selectedId === id) setSelectedId(null);
      setTracks((prev) => prev.filter((t) => t.id !== id));
      await deleteTrack(id);
    },
    [playingId, selectedId, stop],
  );

  const selected = tracks.find((t) => t.id === selectedId)?.analysis;

  const sorted = useMemo(() => {
    const list = [...tracks];
    const num = (t: Track, f: (a: NonNullable<Track['analysis']>) => number) => (t.analysis ? f(t.analysis) : Infinity);
    switch (sort) {
      case 'bpm':
        return list.sort((a, b) => num(a, (x) => x.bpm) - num(b, (x) => x.bpm));
      case 'energy':
        return list.sort((a, b) => num(b, (x) => x.energy) - num(a, (x) => x.energy));
      case 'key':
        return list.sort((a, b) => {
          const ca = a.analysis ? parseCamelot(a.analysis.camelot) : null;
          const cb = b.analysis ? parseCamelot(b.analysis.camelot) : null;
          const va = ca ? ca.number * 2 + (ca.letter === 'B' ? 1 : 0) : Infinity;
          const vb = cb ? cb.number * 2 + (cb.letter === 'B' ? 1 : 0) : Infinity;
          return va - vb;
        });
      case 'match': {
        if (!selected) return list;
        const order = { great: 0, key: 1, tempo: 2, poor: 3 };
        const from = { bpm: selected.bpm, camelot: parseCamelot(selected.camelot) };
        const score = (t: Track) => {
          if (t.id === selectedId) return -1;
          if (!t.analysis) return 99;
          const adv = mixAdvice(from, { bpm: t.analysis.bpm, camelot: parseCamelot(t.analysis.camelot) });
          return order[adv.rating] + adv.tempoChange;
        };
        return list.sort((a, b) => score(a) - score(b));
      }
      default:
        return list;
    }
  }, [tracks, sort, selected, selectedId]);

  const analyzing = tracks.filter((t) => t.status === 'queued' || t.status === 'analyzing').length;

  return (
    <div className="app">
      <header>
        <h1>
          AI&nbsp;DJ <span>library</span>
        </h1>
        {analyzing > 0 && <p className="status">Analyzing {analyzing} track{analyzing === 1 ? '' : 's'}…</p>}
      </header>

      <DropZone onFiles={addFiles} compact={tracks.length > 0} />

      {tracks.length > 0 && (
        <>
          <div className="toolbar">
            <span className="hint">
              {selected ? 'Showing what mixes well with the selected track.' : 'Select a track to see what mixes well with it.'}
            </span>
            <label>
              Sort{' '}
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="added">Date added</option>
                <option value="bpm">Tempo</option>
                <option value="key">Key (Camelot)</option>
                <option value="energy">Energy</option>
                <option value="match" disabled={!selected}>
                  Best match
                </option>
              </select>
            </label>
          </div>
          <TrackList
            tracks={sorted}
            selectedId={selectedId}
            playingId={playingId}
            onSelect={(id) => {
              setSelectedId(id);
              if (id && sort === 'added') setSort('match');
              if (!id && sort === 'match') setSort('added');
            }}
            onPlay={(id) => void play(id)}
            onRemove={(id) => void remove(id)}
          />
        </>
      )}
    </div>
  );
}
