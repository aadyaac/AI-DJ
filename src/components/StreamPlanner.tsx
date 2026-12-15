// Planner mode: plan a set from Spotify, Apple Music or a playlist file.
// Streaming services don't let DJ apps mix their audio, so this plans the
// order (with estimated tempo, key and energy) and saves it back as a
// playlist to play there, with crossfade turned on.

import { useEffect, useMemo, useRef, useState } from 'react';
import { camelotColor, parseCamelot } from '../music/camelot';
import * as spotify from '../stream/spotify';
import { appleAvailable, appleConnect, appleConnected, appleDisconnect, applePlay, applePlaylistTracks, applePlaylists, appleSavePlaylist } from '../stream/apple';
import { parsePlaylistFile, parsePlaylistText } from '../stream/importFile';
import { makeStreamPlan, planAsText, type StreamState } from '../stream/planner';
import type { StreamPlaylist, StreamSource, StreamTrack } from '../stream/types';
import { LENGTHS, PRESETS } from './SetPlanner';

type Tab = 'spotify' | 'apple' | 'file';

function clock(ms?: number): string {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function StreamPlanner({
  state,
  onChange,
  onBack,
  initialNote,
}: {
  state: StreamState | null;
  onChange: (s: StreamState | null) => void;
  onBack: () => void;
  initialNote: string | null;
}) {
  const [tab, setTab] = useState<Tab>((state?.tracks[0]?.source as Tab | undefined) ?? 'spotify');
  const [note, setNote] = useState<string | null>(initialNote);
  const [busy, setBusy] = useState<string | null>(null);
  const [vibe, setVibe] = useState(state?.plan?.vibe ?? '');
  const [minutes, setMinutes] = useState<number | null>(state?.plan?.minutes ?? null);
  const [savedUrl, setSavedUrl] = useState<string | null>(null);

  // Spotify
  const [clientId, setClientIdField] = useState(spotify.clientId());
  const [spConnected, setSpConnected] = useState(spotify.isConnected());
  const [spLists, setSpLists] = useState<StreamPlaylist[] | null>(null);

  // Apple Music
  const [appleReady, setAppleReady] = useState<boolean | null>(null);
  const [apConnected, setApConnected] = useState(false);
  const [apLists, setApLists] = useState<StreamPlaylist[] | null>(null);

  // File / paste
  const [pasted, setPasted] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setNote(message(e));
      setSpConnected(spotify.isConnected());
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (tab === 'spotify' && spConnected && !spLists) void run('Loading your playlists…', async () => setSpLists(await spotify.playlists()));
    if (tab === 'apple' && appleReady === null) {
      void appleAvailable().then(async (ok) => {
        setAppleReady(ok);
        if (ok) setApConnected(await appleConnected().catch(() => false));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, spConnected, appleReady]);

  useEffect(() => {
    if (tab === 'apple' && apConnected && !apLists) void run('Loading your playlists…', async () => setApLists(await applePlaylists()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, apConnected]);

  const useSongs = (label: string, tracks: StreamTrack[]) => {
    if (!tracks.length) {
      setNote('No songs found there.');
      return;
    }
    setSavedUrl(null);
    onChange({ label, tracks, plan: null });
  };

  const pickPlaylist = (source: StreamSource, list: StreamPlaylist) =>
    run(`Reading "${list.name}"…`, async () => {
      const tracks = source === 'spotify' ? await spotify.playlistTracks(list.id) : await applePlaylistTracks(list.id);
      useSongs(`${source === 'spotify' ? 'Spotify' : 'Apple Music'}: ${list.name}`, tracks);
    });

  const plan = state?.plan ?? null;
  const byId = useMemo(() => new Map((state?.tracks ?? []).map((t) => [t.id, t])), [state]);
  const planned = plan ? plan.steps.map((s) => ({ step: s, track: byId.get(s.trackId) })).filter((x) => x.track) : [];
  const totalMs = planned.reduce((sum, x) => sum + (x.track!.durationMs ?? 0), 0);
  const source = state?.tracks[0]?.source ?? null;

  const runPlan = () =>
    state &&
    vibe.trim() &&
    run('Planning…', async () => {
      setSavedUrl(null);
      const p = await makeStreamPlan(vibe.trim(), minutes, state.tracks);
      onChange({ ...state, plan: p });
    });

  const setName = () => `AI DJ: ${plan?.vibe.slice(0, 60) ?? 'set'}`;
  const setDescription = () => `Planned by AI DJ. ${plan?.summary ?? ''}`.slice(0, 280);
  const plannedTracks = () => planned.map((x) => x.track!);

  return (
    <section className="library planner stream">
      <div className="planner-head">
        <button className="btn small" onClick={onBack}>
          ← Collection
        </button>
        <strong>Planner mode</strong>
        <span className="library-hint">Plan a set from Spotify or Apple Music</span>
      </div>

      <div className="planner-body">
        <p className="stream-intro">
          Streaming services don't let DJ apps mix their songs, so the AI plans the order here and you play the playlist in Spotify
          or Apple Music. Turn on <b>Crossfade</b> in their settings for smooth changes.
        </p>
        <div className="stream-tabs" role="tablist">
          {(
            [
              ['spotify', 'Spotify'],
              ['apple', 'Apple Music'],
              ['file', 'Playlist file or list'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`chip strong${tab === id ? ' on' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>

        {tab === 'spotify' && (
          <div className="stream-source">
            {spotify.wrongHost() ? (
              <p>
                Spotify only signs in to apps opened at 127.0.0.1. Open{' '}
                <a href={spotify.wrongHost()!}>{spotify.wrongHost()}</a> instead.
              </p>
            ) : !spConnected ? (
              <>
                <ol className="steps">
                  <li>
                    Create an app at <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com/dashboard</a>{' '}
                    (pick "Web API").
                  </li>
                  <li>
                    Add this redirect URI: <code>{spotify.redirectUri()}</code>
                  </li>
                  <li>Copy its Client ID here (it isn't secret):</li>
                </ol>
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    spotify.setClientId(clientId);
                    void run('Opening Spotify…', () => spotify.connect());
                  }}
                >
                  <input value={clientId} onChange={(e) => setClientIdField(e.target.value)} placeholder="Client ID" aria-label="Spotify Client ID" />
                  <button className="btn add" type="submit" disabled={!clientId.trim() || !!busy}>
                    Connect Spotify
                  </button>
                </form>
              </>
            ) : (
              <div className="inline-form">
                <select
                  aria-label="Spotify playlist"
                  defaultValue=""
                  disabled={!spLists || !!busy}
                  onChange={(e) => {
                    const list = spLists?.find((l) => l.id === e.target.value);
                    if (list) void pickPlaylist('spotify', list);
                  }}
                >
                  <option value="" disabled>
                    {spLists ? 'Choose a playlist…' : 'Loading playlists…'}
                  </option>
                  {spLists?.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.count !== null ? ` (${l.count})` : ''}
                    </option>
                  ))}
                </select>
                <button
                  className="btn small"
                  onClick={() => {
                    spotify.disconnect();
                    setSpConnected(false);
                    setSpLists(null);
                  }}
                >
                  Disconnect
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 'apple' && (
          <div className="stream-source">
            {appleReady === null ? (
              <p>Checking…</p>
            ) : !appleReady ? (
              <p>
                Signing in to Apple Music from a web app needs a MusicKit key from a paid Apple Developer account (see the README).
                Without one: in the Music app, select a playlist, choose <b>File › Library › Export Playlist…</b>, and open the file
                under <b>Playlist file or list</b>.
              </p>
            ) : !apConnected ? (
              <button className="btn add" disabled={!!busy} onClick={() => void run('Signing in…', async () => {
                await appleConnect();
                setApConnected(true);
              })}>
                Connect Apple Music
              </button>
            ) : (
              <div className="inline-form">
                <select
                  aria-label="Apple Music playlist"
                  defaultValue=""
                  disabled={!apLists || !!busy}
                  onChange={(e) => {
                    const list = apLists?.find((l) => l.id === e.target.value);
                    if (list) void pickPlaylist('apple', list);
                  }}
                >
                  <option value="" disabled>
                    {apLists ? 'Choose a playlist…' : 'Loading playlists…'}
                  </option>
                  {apLists?.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <button
                  className="btn small"
                  onClick={() =>
                    void appleDisconnect().then(() => {
                      setApConnected(false);
                      setApLists(null);
                    })
                  }
                >
                  Disconnect
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 'file' && (
          <div className="stream-source">
            <p>
              Open a playlist exported from the Music app (<b>File › Library › Export Playlist…</b>, text or XML) or an .m3u file, or
              paste songs one per line as "Artist - Title".
            </p>
            <div className="inline-form">
              <button className="btn small" onClick={() => fileInput.current?.click()}>
                Open playlist file…
              </button>
              <input
                ref={fileInput}
                type="file"
                hidden
                accept=".txt,.xml,.m3u,.m3u8,text/plain"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void run('Reading the file…', async () => useSongs(`File: ${f.name.replace(/\.\w+$/, '')}`, await parsePlaylistFile(f)));
                }}
              />
            </div>
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              rows={3}
              placeholder={'Disclosure - Latch\nFred again.. - Delilah\nDua Lipa - Levitating'}
              aria-label="Songs, one per line"
            />
            <button className="btn small" disabled={!pasted.trim()} onClick={() => useSongs('Pasted list', parsePlaylistText(pasted))}>
              Use these songs
            </button>
          </div>
        )}

        {busy && <p className="plan-note">{busy}</p>}
        {note && <p className="plan-note">{note}</p>}

        {state && (
          <>
            <p className="stream-loaded">
              <b>{state.tracks.length} songs</b> from {state.label}
              <button className="btn small ghost" onClick={() => onChange(null)}>
                Clear
              </button>
            </p>
            <form
              className="plan-form"
              onSubmit={(e) => {
                e.preventDefault();
                void runPlan();
              }}
            >
              <textarea
                value={vibe}
                onChange={(e) => setVibe(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void runPlan();
                  }
                }}
                rows={2}
                placeholder="Describe the vibe, e.g. house party: start chill, peak around midnight, end with singalongs"
                aria-label="Describe the vibe"
              />
              <div className="plan-controls">
                <div className="presets">
                  {PRESETS.map((p) => (
                    <button key={p} type="button" className="chip" onClick={() => setVibe(p)}>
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
                <button className="btn add" type="submit" disabled={!vibe.trim() || !!busy}>
                  {busy === 'Planning…' ? 'Planning…' : plan ? '✦ New plan' : '✦ Plan set'}
                </button>
              </div>
            </form>
          </>
        )}

        {plan && state && (
          <>
            <div className="plan-summary">
              <span className={`source ${plan.source}`}>{plan.source === 'claude' ? 'Planned by Claude' : 'Not planned'}</span>
              <p>
                {plan.summary} <span className="muted">{planned.length} songs, {clock(totalMs) || '?'}.</span>
              </p>
              {plan.notice && <p className="plan-note">{plan.notice}</p>}
            </div>
            <div className="stream-actions">
              {source === 'spotify' && (
                <>
                  <button
                    className="btn add"
                    disabled={!!busy}
                    onClick={() =>
                      void run('Saving to Spotify…', async () => {
                        setSavedUrl(await spotify.savePlaylist(setName(), setDescription(), plannedTracks().map((t) => t.uri!)));
                      })
                    }
                  >
                    Save to Spotify
                  </button>
                  <button className="btn small" disabled={!!busy} onClick={() => void run('Starting Spotify…', () => spotify.play(plannedTracks().map((t) => t.uri!)))}>
                    ▶ Play on Spotify
                  </button>
                </>
              )}
              {source === 'apple' && (
                <>
                  <button
                    className="btn add"
                    disabled={!!busy}
                    onClick={() =>
                      void run('Saving to Apple Music…', async () => {
                        await appleSavePlaylist(setName(), setDescription(), plannedTracks());
                        setNote(`Saved "${setName()}" to your Apple Music library.`);
                      })
                    }
                  >
                    Save to Apple Music
                  </button>
                  <button className="btn small" disabled={!!busy} onClick={() => void run('Starting…', () => applePlay(plannedTracks()))}>
                    ▶ Play here
                  </button>
                </>
              )}
              <button
                className="btn small"
                onClick={() =>
                  void navigator.clipboard.writeText(planAsText(plan, state.tracks)).then(
                    () => setNote('Copied the set list.'),
                    () => setNote("Couldn't copy: your browser blocked the clipboard."),
                  )
                }
              >
                Copy list
              </button>
              {savedUrl && (
                <a className="btn small" href={savedUrl} target="_blank" rel="noreferrer">
                  Open the playlist ↗
                </a>
              )}
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Song</th>
                    <th title="Estimated by Claude from what it knows about the song">BPM*</th>
                    <th title="Estimated by Claude">Key*</th>
                    <th title="Estimated by Claude, 1-10">Energy*</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {planned.map(({ step, track }, i) => {
                    const cam = step.camelot ? parseCamelot(step.camelot) : null;
                    return (
                      <tr key={step.trackId}>
                        <td className="num">{i + 1}</td>
                        <td>
                          <div className="title">{track!.title}</div>
                          <div className="sub-artist">
                            {track!.artist}
                            {track!.durationMs ? ` · ${clock(track!.durationMs)}` : ''}
                            {!step.known && plan.source === 'claude' && <span className="guess" title="Claude didn't recognise this song, so these numbers are a guess"> · guessed</span>}
                          </div>
                        </td>
                        <td className="num">{step.bpm ?? '–'}</td>
                        <td>{cam ? <span className="key-badge" style={{ background: camelotColor(cam) }}>{step.camelot}</span> : '–'}</td>
                        <td>
                          {plan.source === 'claude' ? (
                            <span className="energy" aria-label={`Energy ${step.energy} of 10`}>
                              <span style={{ width: `${step.energy * 10}%` }} />
                            </span>
                          ) : (
                            '–'
                          )}
                        </td>
                        <td className="why">{step.why}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted small-print">
              * Estimated by Claude from what it knows about each song: streaming services don't share audio for analysis.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

