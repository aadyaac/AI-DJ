import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeFile } from './analysis/analyzer';
import { AudioEngine } from './audio/engine';
import { DeckPanel } from './components/DeckPanel';
import { Knob } from './components/Knob';
import { Library } from './components/Library';
import { Mixer } from './components/Mixer';
import { ScrollingWaveforms } from './components/Waveforms';
import { TransitionCoach } from './components/TransitionCoach';
import { useEngine } from './hooks';
import { deleteTrack, loadAudio, loadTracks, saveAudio, saveTrack } from './library/store';
import type { Track } from './types';
import { rankNext, type Pick } from './music/picker';

const ACCEPTED = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i;

function titleFromFile(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim();
}

export default function App() {
  const [engine] = useState(() => {
    const e = new AudioEngine();
    // Handy for debugging in the browser console.
    (window as unknown as { aiDj: AudioEngine }).aiDj = e;
    return e;
  });
  useEngine(engine);

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState<[boolean, boolean]>([false, false]);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [upNext, setUpNext] = useState<Pick | null>(null); // last track picked for the next deck
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const autoLoading = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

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

  // Load the saved library, and finish analysing anything that was interrupted.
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
    async (list: FileList | File[]) => {
      const files = Array.from(list).filter((f) => f.type.startsWith('audio/') || ACCEPTED.test(f.name));
      if (!files.length) return;
      const added: Track[] = files.map((f, i) => ({
        id: crypto.randomUUID(),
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

  const loadOntoDeck = useCallback(
    async (deckId: 1 | 2, trackId: string): Promise<boolean> => {
      const track = tracks.find((t) => t.id === trackId);
      if (!track?.analysis) return false;
      if (engine.deck(deckId).playing) {
        setMessage(`Deck ${deckId} is playing. Pause it first, or load onto the other deck.`);
        return false;
      }
      const file = await loadAudio(trackId);
      if (!file) return false;
      setLoading((l) => (deckId === 1 ? [true, l[1]] : [l[0], true]));
      try {
        await engine.loadTrack(deckId, trackId, track.title, file, track.analysis);
        setMessage(null);
        return true;
      } catch {
        setMessage(`Couldn't load "${track.title}".`);
        return false;
      } finally {
        setLoading((l) => (deckId === 1 ? [false, l[1]] : [l[0], false]));
      }
    },
    [engine, tracks],
  );

  const remove = useCallback(
    async (id: string) => {
      if (engine.decks.some((d) => d.track?.id === id && d.playing)) {
        setMessage("That track is playing. Pause it before removing it.");
        return;
      }
      setTracks((prev) => prev.filter((t) => t.id !== id));
      await deleteTrack(id);
    },
    [engine],
  );

  // Keyboard shortcuts: Z/X cue and play deck 1, N/M cue and play deck 2.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'z') engine.cue(1);
      else if (k === 'x') engine.togglePlay(1);
      else if (k === 'n') engine.cue(2);
      else if (k === 'm') engine.togglePlay(2);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine]);

  // The library rates tracks against what's playing on the leading deck
  // (or whatever is loaded, if nothing is playing).
  const playing = engine.decks.filter((d) => d.playing && d.track);
  const refDeck =
    playing.find((d) => d.id === engine.leader) ?? playing[0] ?? engine.decks.find((d) => d.track) ?? null;
  const reference =
    refDeck && refDeck.track
      ? { deck: refDeck.id, title: refDeck.track.title, analysis: refDeck.track.analysis, bpmNow: refDeck.bpm }
      : null;

  // Picking the next track. The free deck is the one that isn't playing:
  // empty, or just mixed out of.
  const { out, inc } = engine.pair();
  const freeDeck = out.track && !inc.playing && (!inc.track || inc.finished) ? inc : null;
  const picks: Pick[] = out.track
    ? rankNext(
        { id: out.track.id, analysis: out.track.analysis, bpmNow: out.bpm },
        tracks.filter((t) => t.status === 'ready' && t.analysis).map((t) => ({ id: t.id, title: t.title, analysis: t.analysis! })),
        {
          played: new Set(engine.history.map((h) => h.id)),
          exclude: new Set([...skipped, ...(inc.track && !inc.finished ? [inc.track.id] : [])]),
          recentKeys: engine.history.slice(-2).map((h) => h.camelot),
        },
      )
    : [];
  const suggestion = picks[0] ?? null;
  // A pick that's loaded and waiting on the other deck (it can be skipped).
  const waiting = upNext && inc.track?.id === upNext.id && !inc.playing && !inc.finished ? upNext : null;

  // Auto mode: load the best next track as soon as a deck is free.
  useEffect(() => {
    if (!engine.autoMix || !freeDeck || !out.playing || !suggestion || autoLoading.current) return;
    autoLoading.current = true;
    const deckId = freeDeck.id;
    void loadOntoDeck(deckId, suggestion.id)
      .then((ok) => {
        if (ok) setUpNext(suggestion);
        // Don't keep retrying a file that won't load.
        else setSkipped((s) => new Set(s).add(suggestion.id));
      })
      .finally(() => {
        autoLoading.current = false;
      });
  });

  const loadSuggestion = () => {
    if (!freeDeck || !suggestion) return;
    const deckId = freeDeck.id;
    void loadOntoDeck(deckId, suggestion.id).then((ok) => ok && setUpNext(suggestion));
  };

  // Skip the waiting pick: never suggest it again this session, load the next best.
  const skip = () => {
    if (!waiting) return;
    const next = picks.find((p) => p.id !== waiting.id);
    setSkipped((s) => new Set(s).add(waiting.id));
    if (next) void loadOntoDeck(inc.id, next.id).then((ok) => ok && setUpNext(next));
  };

  const nextUp = waiting
    ? { title: waiting.title, reason: waiting.reason, deck: inc.id, action: 'Skip', onAction: skip, picked: true }
    : suggestion && freeDeck
      ? {
          title: suggestion.title,
          reason: suggestion.reason,
          deck: freeDeck.id,
          action: engine.autoMix && out.playing ? null : `Load on ${freeDeck.id}`,
          onAction: loadSuggestion,
          picked: false,
        }
      : null;

  return (
    <div
      className={`app${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void addFiles(e.dataTransfer.files);
      }}
    >
      <header className="topbar">
        <h1 className="logo">AI DJ</h1>
        {message && (
          <button className="toast" onClick={() => setMessage(null)}>
            {message} ✕
          </button>
        )}
        <div className="topbar-right">
          <span className="hint">Keys: Z/X deck 1 · N/M deck 2</span>
          <Knob label="MASTER" value={engine.masterVolume} min={0} max={1} origin={0} resetTo={0.9} onChange={(v) => engine.setMasterVolume(v)} color="var(--blue)" size={32} />
        </div>
      </header>

      <ScrollingWaveforms engine={engine} />
      <TransitionCoach engine={engine} nextUp={nextUp} />

      <main className="decks">
        <DeckPanel engine={engine} id={1} loading={loading[0]} />
        <Mixer engine={engine} />
        <DeckPanel engine={engine} id={2} loading={loading[1]} />
      </main>

      <Library
        tracks={tracks}
        reference={reference}
        suggestedId={waiting?.id ?? (freeDeck ? suggestion?.id : null) ?? null}
        loadedIds={[engine.decks[0].track?.id ?? null, engine.decks[1].track?.id ?? null]}
        lockedDecks={[engine.decks[0].playing, engine.decks[1].playing]}
        onLoad={(d, id) => void loadOntoDeck(d, id)}
        onRemove={(id) => void remove(id)}
        onAddFiles={() => fileInput.current?.click()}
      />

      <input
        ref={fileInput}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aif,.aiff"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {dragging && <div className="drop-overlay">Drop to add to your collection</div>}
    </div>
  );
}
