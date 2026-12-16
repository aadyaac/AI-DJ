import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeFile } from './analysis/analyzer';
import { AudioEngine } from './audio/engine';
import { DeckPanel } from './components/DeckPanel';
import { RecordControls } from './components/RecordControls';
import { ControllerButton } from './components/ControllerPanel';
import { Controllers } from './midi/controller';
import { fetchDemoTracks } from './library/demo';
import { Knob } from './components/Knob';
import { Library } from './components/Library';
import { Crossfader, Mixer } from './components/Mixer';
import { playThroughSilentSwitch, useKeepAwake } from './phone';
import { ScrollingWaveforms } from './components/Waveforms';
import { TransitionCoach } from './components/TransitionCoach';
import { useEngine } from './hooks';
import { deleteTrack, loadAudio, loadTracks, saveAudio, saveTrack } from './library/store';
import { ANALYSIS_VERSION, type Track } from './types';
import { keepGridEdits } from './audio/gridEdit';
import { forgetStems } from './audio/stemSplitter';
import { matchWord, rankNext, scoreNext } from './music/picker';
import { nextStep, type SetPlan } from './music/setPlan';
import { adaptPlan, loadSavedPlan, makePlan, savePlan } from './library/planner';
import { SetPlanner } from './components/SetPlanner';
import { StreamPlanner } from './components/StreamPlanner';
import { loadStream, saveStream, type StreamState } from './stream/planner';
import { finishSignIn } from './stream/spotify';
import { deleteCrate, dropTrack, loadCrates, makeCrate, renameCrate, saveCrates, toggleInCrate, type Crate } from './library/crates';
import { loadSets, recordPlay, saveSets, type PlayedSet } from './library/sets';
import { HistoryView } from './components/HistoryView';

// A track chosen to play next, with the reason shown to the DJ.
interface Choice {
  id: string;
  title: string;
  reason: string;
}

const ACCEPTED = /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i;

function titleFromFile(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim();
}

export default function App() {
  const [engine] = useState(() => new AudioEngine());
  const [controllers] = useState(() => new Controllers(engine, (m) => setMessage(m)));
  useEffect(() => controllers.resume(), [controllers]);
  // Headphone setups that play to another device need a click on the page
  // first, so the saved one comes back on the first click.
  useEffect(() => {
    const restore = () => void engine.headphones.restore();
    window.addEventListener('pointerdown', restore, { once: true });
    return () => window.removeEventListener('pointerdown', restore);
  }, [engine]);
  useEngine(engine);
  useEffect(() => {
    // Handy for debugging in the browser console. Set here rather than above
    // because in development React builds the engine twice and keeps one.
    (window as unknown as { aiDj: AudioEngine }).aiDj = engine;
    (window as unknown as { aiDjMidi: Controllers }).aiDjMidi = controllers;
  }, [engine, controllers]);

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState<[boolean, boolean]>([false, false]);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [upNext, setUpNext] = useState<Choice | null>(null); // last track picked for the next deck
  const [plan, setPlanState] = useState<SetPlan | null>(() => loadSavedPlan());
  const [planning, setPlanning] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [view, setView] = useState<'collection' | 'plan' | 'stream' | 'history'>('collection');
  // Phones show one part at a time, picked with the tabs at the bottom.
  const [phoneTab, setPhoneTab] = useState<'decks' | 'mixer' | 'library'>('decks');
  useKeepAwake(engine);
  useEffect(playThroughSilentSwitch, []);
  const [stream, setStreamState] = useState<StreamState | null>(() => loadStream());
  const [streamNote, setStreamNote] = useState<string | null>(null);
  const setStream = (s: StreamState | null) => {
    setStreamState(s);
    saveStream(s);
  };

  // Coming back from Spotify's sign-in page: finish signing in and go
  // straight to Planner mode.
  useEffect(() => {
    void finishSignIn().then(
      (done) => done && setView('stream'),
      (e: Error) => {
        setStreamNote(e.message);
        setView('stream');
      },
    );
  }, []);
  // Crates, and the one shown in the collection.
  const [crates, setCratesState] = useState<Crate[]>(() => loadCrates());
  const setCrates = (next: Crate[] | ((prev: Crate[]) => Crate[])) =>
    setCratesState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      saveCrates(value);
      return value;
    });
  const [crateId, setCrateId] = useState<string | null>(() => localStorage.getItem('ai-dj-crate'));
  const [crateOnly, setCrateOnly] = useState(() => localStorage.getItem('ai-dj-crate-only') !== '0');
  useEffect(() => {
    if (crateId) localStorage.setItem('ai-dj-crate', crateId);
    else localStorage.removeItem('ai-dj-crate');
    localStorage.setItem('ai-dj-crate-only', crateOnly ? '1' : '0');
  }, [crateId, crateOnly]);
  const crate = crates.find((c) => c.id === crateId) ?? null;

  // Set history: every track that starts playing is added to the current set.
  const [sets, setSets] = useState<PlayedSet[]>(() => loadSets());
  const recorded = useRef(0);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const autoLoading = useRef(false);
  // Bumped when an automatic load finishes, so the screen (and the Auto
  // checks below, which run after each render) catch up straight away.
  const [, setAutoDone] = useState(0);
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

  // A beat grid fixed on a deck is saved with the track.
  useEffect(() => {
    engine.onTrackEdited = (id, analysis) => update(id, { analysis });
    engine.onMessage = setMessage;
    return () => {
      engine.onTrackEdited = null;
      engine.onMessage = null;
    };
  }, [engine, update]);

  // Load the saved library, and finish analysing anything that was
  // interrupted. Tracks analysed by an older version are quietly analysed
  // again (they stay usable meanwhile) to pick up the precise beat grid.
  useEffect(() => {
    void loadTracks().then(async (saved) => {
      setTracks(saved);
      // Nothing to play yet: on a phone, start where songs are added.
      if (!saved.length) setPhoneTab('library');
      for (const t of saved) {
        if (t.status === 'queued' || t.status === 'analyzing') {
          const file = await loadAudio(t.id);
          if (file) runAnalysis(t.id, file);
        } else if (t.status === 'ready' && t.analysis?.version !== ANALYSIS_VERSION) {
          const file = await loadAudio(t.id);
          // A grid fixed by hand is kept.
          if (file) void analyzeFile(t.id, file).then((analysis) => update(t.id, { analysis: keepGridEdits(t.analysis, analysis) }), () => undefined);
        }
      }
    });
  }, [runAnalysis, update]);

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

  // The demo tracks, for trying the app without your own songs.
  const [demoLoading, setDemoLoading] = useState<string | null>(null);
  const addDemo = useCallback(async () => {
    setDemoLoading('Downloading demo tracks…');
    try {
      const files = await fetchDemoTracks((done, total) => setDemoLoading(`Downloading demo tracks… ${done}/${total}`));
      await addFiles(files);
      setMessage('Demo tracks added. Press AUTO to let the app mix them, or load one onto a deck.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Couldn’t load the demo tracks.');
    } finally {
      setDemoLoading(null);
    }
  }, [addFiles]);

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
      setCrates((prev) => dropTrack(prev, id));
      await Promise.all([deleteTrack(id), forgetStems(id)]);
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
  const incFree = engine.needsTrack(inc);
  const freeDeck = out.track && !inc.playing && incFree ? inc : null;
  const allReady = tracks.filter((t) => t.status === 'ready' && t.analysis);
  // With a crate picked (and "Auto picks from this crate" on), the picks and
  // plans come from the crate, until every track in it has played.
  const crateReady = crate && crateOnly ? allReady.filter((t) => crate.trackIds.includes(t.id)) : null;
  const ready =
    crateReady && crateReady.some((t) => !engine.history.some((h) => h.id === t.id)) ? crateReady : allReady;
  const played = new Set(engine.history.map((h) => h.id));
  const titleOf = (id: string) => tracks.find((t) => t.id === id)?.title ?? '';

  // Candidates for the free deck, best first: the set plan's next steps, then
  // whatever mixes best with what's playing.
  const candidates = (exclude: Set<string>): Choice[] => {
    if (!out.track) return [];
    const list: Choice[] = [];
    if (plan) {
      const skip = new Set(exclude);
      for (let step = nextStep(plan, out.track.id, played, skip); step; step = nextStep(plan, out.track.id, played, skip)) {
        if (ready.some((t) => t.id === step.step.trackId)) {
          list.push({ id: step.step.trackId, title: titleOf(step.step.trackId), reason: `Plan #${step.index + 1}: ${step.step.why}` });
        }
        skip.add(step.step.trackId);
      }
    }
    const ranked = rankNext(
      { id: out.track.id, analysis: out.track.analysis, bpmNow: out.bpm },
      ready.map((t) => ({ id: t.id, title: t.title, analysis: t.analysis! })),
      { played, exclude, recentKeys: engine.history.slice(-2).map((h) => h.camelot) },
    );
    for (const r of ranked) {
      if (!list.some((c) => c.id === r.id)) list.push({ id: r.id, title: r.title, reason: `${matchWord(r.score)}: ${r.reason}` });
    }
    return list;
  };
  const excludeNow = new Set([...skipped, ...(inc.track && !incFree ? [inc.track.id] : [])]);
  const suggestion = candidates(excludeNow)[0] ?? null;
  // A pick that's loaded and waiting on the other deck (it can be skipped).
  const waiting = upNext && inc.track?.id === upNext.id && !inc.playing && !incFree ? upNext : null;
  // A track the DJ loaded themselves: rate it, and offer a better one if
  // there clearly is one.
  const ownPick =
    !waiting && out.track && inc.track && !inc.playing && !incFree && inc.track.id !== out.track.id
      ? scoreNext(
          { id: out.track.id, analysis: out.track.analysis, bpmNow: out.bpm },
          { id: inc.track.id, title: inc.track.title, analysis: inc.track.analysis },
          engine.history.slice(-2).map((h) => h.camelot),
        )
      : null;
  const better =
    ownPick && suggestion
      ? (() => {
          const s = ready.find((t) => t.id === suggestion.id);
          if (!s || !out.track) return null;
          const score = scoreNext(
            { id: out.track.id, analysis: out.track.analysis, bpmNow: out.bpm },
            { id: s.id, title: s.title, analysis: s.analysis! },
          ).score;
          // Plan steps always count as better: the set was planned that way.
          return suggestion.reason.startsWith('Plan #') || score > ownPick.score + 0.15 ? suggestion : null;
        })()
      : null;

  // Auto with nothing loaded: start with the plan's first track, or a
  // warm-up track (the lowest energy), and play it.
  useEffect(() => {
    if (!engine.autoMix || engine.decks.some((d) => d.track) || !ready.length || autoLoading.current) return;
    const first =
      (plan && plan.steps.find((s) => ready.some((t) => t.id === s.trackId))?.trackId) ??
      [...ready].sort((a, b) => a.analysis!.energy - b.analysis!.energy || a.addedAt - b.addedAt)[0].id;
    autoLoading.current = true;
    void loadOntoDeck(1, first)
      .then((ok) => {
        if (ok && engine.autoMix) engine.setAutoMix(true); // starts it
      })
      .finally(() => {
        autoLoading.current = false;
        setAutoDone((n) => n + 1);
      });
  });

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
        setAutoDone((n) => n + 1);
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
    const next = candidates(new Set([...skipped, waiting.id]))[0];
    setSkipped((s) => new Set(s).add(waiting.id));
    if (next) void loadOntoDeck(inc.id, next.id).then((ok) => ok && setUpNext(next));
  };

  const runPlan = async (vibe: string, minutes: number | null) => {
    setPlanning(true);
    try {
      const p = await makePlan(
        vibe,
        minutes,
        ready.map((t) => ({ id: t.id, title: t.title, analysis: t.analysis! })),
      );
      setPlanState(p);
      savePlan(p);
      setSkipped(new Set());
    } finally {
      setPlanning(false);
    }
  };

  // Mid-set change: re-plan what hasn't played yet.
  const runAdapt = async (feedback: string) => {
    if (!plan) return;
    setAdjusting(true);
    try {
      const playedIds = engine.history.map((h) => h.id);
      const playedSet = new Set(playedIds);
      const asTrack = (id: string) => {
        const t = allReady.find((r) => r.id === id);
        return t ? { id: t.id, title: t.title, analysis: t.analysis! } : null;
      };
      const nowPlaying = out.playing && out.track ? asTrack(out.track.id) : null;
      const started = engine.history[0]?.at;
      const next = await adaptPlan(plan, feedback, {
        playedIds,
        nowPlaying,
        secondsLeft: out.track ? (out.duration - out.position) / out.rate : 0,
        minutesLeft: plan.minutes !== null ? plan.minutes - (started ? (Date.now() - started) / 60000 : 0) : null,
        available: ready.filter((t) => !playedSet.has(t.id)).map((t) => ({ id: t.id, title: t.title, analysis: t.analysis! })),
        energyOf: (id) => allReady.find((t) => t.id === id)?.analysis?.energy ?? 5,
        titleOf,
      });
      setPlanState(next);
      savePlan(next);
      setSkipped(new Set());
      // A track waiting on the other deck from the old plan: swap in the new next one.
      const step = out.track ? nextStep(next, out.track.id, playedSet) : null;
      if (step && inc.track && !inc.playing && !inc.finished && inc.track.id !== step.step.trackId && !engine.transition) {
        const ok = await loadOntoDeck(inc.id, step.step.trackId);
        if (ok) setUpNext({ id: step.step.trackId, title: titleOf(step.step.trackId), reason: `Plan #${step.index + 1}: ${step.step.why}` });
      }
    } finally {
      setAdjusting(false);
    }
  };

  // With a plan and nothing loaded yet: offer its first track.
  const planStart = plan && !out.track ? plan.steps.find((s) => ready.some((t) => t.id === s.trackId)) : null;

  const swapForBetter = () => {
    if (!better) return;
    void loadOntoDeck(inc.id, better.id).then((ok) => ok && setUpNext(better));
  };

  const nextUp = waiting
    ? { title: waiting.title, reason: waiting.reason, deck: inc.id, action: 'Skip', onAction: skip, picked: true }
    : ownPick
      ? {
          title: ownPick.title,
          reason: `${matchWord(ownPick.score)}: ${ownPick.reason}${better ? `. Better: ${better.title}` : ''}`,
          deck: inc.id,
          action: better ? 'Swap' : null,
          onAction: swapForBetter,
          picked: true,
        }
    : suggestion && freeDeck
      ? {
          title: suggestion.title,
          reason: suggestion.reason,
          deck: freeDeck.id,
          action: engine.autoMix && out.playing ? null : `Load on ${freeDeck.id}`,
          onAction: loadSuggestion,
          picked: false,
        }
      : planStart
        ? {
            title: titleOf(planStart.trackId),
            reason: `Plan #1: ${planStart.why}`,
            deck: 1 as const,
            action: 'Load on 1',
            onAction: () => void loadOntoDeck(1, planStart.trackId),
            picked: false,
          }
        : null;

  // Add the tracks that started since the last render to the set history.
  useEffect(() => {
    if (engine.history.length <= recorded.current) return;
    let next = sets;
    for (const h of engine.history.slice(recorded.current)) {
      const t = tracks.find((x) => x.id === h.id);
      const a = t?.analysis;
      next = recordPlay(next, {
        trackId: h.id,
        title: t?.title ?? 'Unknown track',
        at: h.at,
        bpm: a?.bpm ?? 0,
        camelot: a?.camelot ?? h.camelot,
        duration: a?.duration ?? 0,
      });
    }
    recorded.current = engine.history.length;
    setSets(next);
    saveSets(next);
  });

  return (
    <div
      className={`app phone-${phoneTab}${dragging ? ' dragging' : ''}`}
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
          <RecordControls engine={engine} onMessage={setMessage} />
          <ControllerButton controllers={controllers} />
          <Knob label="MASTER" value={engine.masterVolume} min={0} max={1} origin={0} resetTo={0.9} onChange={(v) => engine.setMasterVolume(v)} color="var(--blue)" size={32} />
        </div>
      </header>

      <ScrollingWaveforms engine={engine} />
      <TransitionCoach engine={engine} nextUp={nextUp} onAdjust={plan ? () => setView('plan') : null} onMessage={setMessage} />

      <main className="decks">
        <DeckPanel engine={engine} id={1} loading={loading[0]} />
        <Mixer engine={engine} />
        <DeckPanel engine={engine} id={2} loading={loading[1]} />
      </main>

      {view === 'history' ? (
        <HistoryView
          sets={sets}
          blends={engine.blends}
          prefs={engine.blendPrefs}
          knownIds={new Set(tracks.map((t) => t.id))}
          onBack={() => setView('collection')}
          onDelete={(id) => {
            const next = sets.filter((x) => x.id !== id);
            setSets(next);
            saveSets(next);
          }}
          onSaveAsCrate={(s) => {
            const known = new Set(tracks.map((t) => t.id));
            const ids = s.tracks.map((t) => t.trackId).filter((id) => known.has(id));
            const date = new Date(s.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            const made = makeCrate(crates, `Set ${date}`, ids);
            setCrates(made.crates);
            setCrateId(made.crate.id);
            setView('collection');
            setMessage(`Saved ${ids.length} track${ids.length === 1 ? '' : 's'} as the crate “${made.crate.name}”.`);
          }}
          onResetRatings={() => {
            engine.resetBlendRatings();
            setMessage('Blend ratings reset. Auto is back to its default blends.');
          }}
          onMessage={setMessage}
        />
      ) : view === 'stream' ? (
        <StreamPlanner state={stream} onChange={setStream} onBack={() => setView('collection')} initialNote={streamNote} />
      ) : view === 'plan' ? (
        <SetPlanner
          tracks={tracks}
          plan={plan}
          planning={planning}
          playedIds={played}
          loadedIds={[engine.decks[0].track?.id ?? null, engine.decks[1].track?.id ?? null]}
          lockedDecks={[engine.decks[0].playing, engine.decks[1].playing]}
          nextId={waiting?.id ?? (freeDeck ? suggestion?.id : planStart?.trackId) ?? null}
          onPlan={(vibe, minutes) => void runPlan(vibe, minutes)}
          adjusting={adjusting}
          live={engine.decks.some((d) => d.playing)}
          onAdjust={(feedback) => void runAdapt(feedback)}
          onClear={() => {
            setPlanState(null);
            savePlan(null);
          }}
          onLoad={(d, id) => void loadOntoDeck(d, id)}
          onBack={() => setView('collection')}
        />
      ) : (
        <Library
          tracks={tracks}
          reference={reference}
          suggestedId={waiting?.id ?? (freeDeck ? suggestion?.id : null) ?? null}
          loadedIds={[engine.decks[0].track?.id ?? null, engine.decks[1].track?.id ?? null]}
          lockedDecks={[engine.decks[0].playing, engine.decks[1].playing]}
          planLabel={plan ? `✦ Set plan (${plan.steps.length})` : '✦ Plan a set'}
          onPlan={() => setView('plan')}
          onStream={() => setView('stream')}
          onLoad={(d, id) => void loadOntoDeck(d, id)}
          onRemove={(id) => void remove(id)}
          onAddFiles={() => fileInput.current?.click()}
          onDemo={() => void addDemo()}
          demoLoading={demoLoading}
          onHistory={() => setView('history')}
          crates={crates}
          crateId={crate?.id ?? null}
          onPickCrate={setCrateId}
          onNewCrate={(name, trackId) => {
            const made = makeCrate(crates, name, trackId ? [trackId] : []);
            setCrates(made.crates);
            if (!trackId) setCrateId(made.crate.id);
          }}
          onToggleCrate={(cid, tid) => setCrates((prev) => toggleInCrate(prev, cid, tid))}
          onRenameCrate={(cid, name) => setCrates((prev) => renameCrate(prev, cid, name))}
          onDeleteCrate={(cid) => {
            setCrates((prev) => deleteCrate(prev, cid));
            setCrateId(null);
          }}
          crateOnly={crateOnly}
          onCrateOnly={setCrateOnly}
        />
      )}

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

      <nav className="phone-dock" aria-label="Sections">
        <Crossfader engine={engine} />
        <div className="phone-tabs" role="tablist">
          {(
            [
              ['decks', 'Decks'],
              ['mixer', 'Mixer'],
              ['library', view === 'plan' ? 'Set plan' : view === 'stream' ? 'Planner' : view === 'history' ? 'History' : 'Library'],
            ] as const
          ).map(([tab, label]) => (
            <button
              key={tab}
              role="tab"
              aria-selected={phoneTab === tab}
              className={phoneTab === tab ? 'on' : ''}
              onClick={() => setPhoneTab(tab)}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
