import { useEffect, useRef, useState } from 'react';
import { GridEditor } from './GridEditor';
import type { AudioEngine } from '../audio/engine';
import { camelotColor, keyName, parseCamelot } from '../music/camelot';
import { formatTime, useAnimationFrame } from '../hooks';
import { Overview } from './Waveforms';
import { HOT_CUE_COLORS } from '../library/hotCues';

const TEMPO_RANGE = 0.16; // ±16%

export function DeckPanel({ engine, id, loading }: { engine: AudioEngine; id: 1 | 2; loading: boolean }) {
  const deck = engine.deck(id);
  const t = deck.track;
  const accent = id === 1 ? 'var(--pink)' : 'var(--blue)';
  const elapsed = useRef<HTMLSpanElement>(null);
  const remaining = useRef<HTMLSpanElement>(null);
  const platter = useRef<SVGGElement>(null);
  const beatDots = useRef<HTMLDivElement>(null);
  const [gridOpen, setGridOpen] = useState(false);
  // A new track closes the editor (and its click).
  const trackId = t?.id;
  useEffect(() => {
    setGridOpen(false);
    engine.setMetronome(id, false);
  }, [trackId, engine, id]);

  // Times, the spinning platter and the beat counter move every frame.
  useAnimationFrame(() => {
    const pos = deck.positionAt(engine.displayTime());
    if (elapsed.current) elapsed.current.textContent = formatTime(pos);
    if (remaining.current) remaining.current.textContent = `-${formatTime(deck.duration - pos)}`;
    // 33⅓ rpm like a record.
    if (platter.current) platter.current.style.transform = `rotate(${(pos * 200) % 360}deg)`;
    if (beatDots.current && deck.grid && deck.track) {
      const beat = Math.floor((pos - deck.track.structure.firstDownbeat) / deck.grid.period + 0.02);
      const inBar = ((beat % 4) + 4) % 4;
      Array.from(beatDots.current.children).forEach((el, i) => el.classList.toggle('on', i === inBar));
    }
  });

  const camelot = t ? parseCamelot(t.analysis.camelot) : null;
  const pitch = (deck.rate - 1) * 100;
  const isLeader = engine.leader === id && deck.playing;

  return (
    <section className={`deck deck-${id}${deck.playing ? ' playing' : ''}`}>
      <div className="deck-head">
        <span className="deck-num">{id}</span>
        <div className="deck-title">
          <strong>{loading ? 'Loading…' : t ? t.title : 'Not loaded'}</strong>
          {t && (
            <span className="deck-meta">
              <span
                className="key-badge"
                style={camelot ? { background: camelotColor(camelot) } : undefined}
                title={keyName(t.analysis.key, t.analysis.scale)}
              >
                {t.analysis.camelot}
              </span>
              {keyName(t.analysis.key, t.analysis.scale)}
            </span>
          )}
        </div>
        <button
          className={`deck-bpm${gridOpen ? ' on' : ''}${t?.analysis.gridEdited ? ' edited' : ''}`}
          disabled={!t}
          onClick={() => {
            if (gridOpen) engine.setMetronome(id, false);
            setGridOpen(!gridOpen);
          }}
          title="Wrong tempo or beats? Click to fix the beat grid"
        >
          <strong>{t ? deck.bpm.toFixed(1) : '--.-'}</strong>
          <span>
            BPM{t && <em className="grid-word"> · GRID</em>}
          </span>
        </button>
      </div>

      <div className="deck-times">
        <span ref={elapsed}>00:00.0</span>
        <div className="beat-dots" ref={beatDots}>
          <i />
          <i />
          <i />
          <i />
        </div>
        <span ref={remaining}>-00:00.0</span>
      </div>

      <Overview engine={engine} deck={deck} accent={id === 1 ? '#ff5fd2' : '#5f9bff'} />

      <div className="deck-body">
        <div className="transport">
          <button className="btn cue" disabled={!t} onClick={() => engine.cue(id)} title="Cue: set or return to the cue point">
            CUE
          </button>
          <button className={`btn play${deck.playing ? ' on' : ''}`} disabled={!t} onClick={() => engine.togglePlay(id)} aria-label={deck.playing ? 'Pause' : 'Play'}>
            {deck.playing ? '❚❚' : '▶'}
          </button>
        </div>

        <svg className="platter" viewBox="0 0 120 120" aria-hidden="true">
          <defs>
            <linearGradient id={`ring-${id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ff5fd2" />
              <stop offset="100%" stopColor="#5f9bff" />
            </linearGradient>
          </defs>
          <circle cx="60" cy="60" r="56" fill="#0c0c18" stroke={`url(#ring-${id})`} strokeWidth="4" />
          <g ref={platter} style={{ transformOrigin: '60px 60px' }}>
            <circle cx="60" cy="60" r="44" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            <circle cx="60" cy="60" r="32" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            <rect x="58.5" y="8" width="3" height="16" rx="1.5" fill={id === 1 ? '#ff5fd2' : '#5f9bff'} />
          </g>
          <text x="60" y="58" textAnchor="middle" className="platter-pitch">
            {pitch >= 0 ? '+' : ''}
            {pitch.toFixed(1)}%
          </text>
          <text x="60" y="74" textAnchor="middle" className="platter-label">
            TEMPO
          </text>
        </svg>

        <div className="deck-side">
          <button
            className={`btn sync${deck.synced ? ' on' : ''}`}
            disabled={!t || !engine.other(id).track}
            onClick={() => engine.toggleSync(id)}
            title="Sync: match and follow the other deck's tempo and beats"
          >
            SYNC
          </button>
          <span className={`master-tag${isLeader ? ' on' : ''}`}>MASTER</span>
          <button
            className={`btn small${deck.quantize ? ' on' : ''}`}
            onClick={() => deck.setQuantize(!deck.quantize)}
            title="Quantize: snap cue points to the beat"
          >
            Q
          </button>
          <button
            className={`btn small${deck.keyLock && deck.keyLockAvailable ? ' on' : ''}`}
            onClick={() => deck.setKeyLock(!deck.keyLock)}
            disabled={!deck.keyLockAvailable}
            title={
              !deck.keyLockAvailable
                ? 'Key lock needs a secure page: on a phone, open the app with npm run phone (https)'
                : deck.keyLock
                ? 'Key lock on: changing the tempo keeps the pitch'
                : 'Key lock off: speeding up raises the pitch, like a record'
            }
          >
            KEY
          </button>
        </div>

        <div className="tempo">
          <input
            type="range"
            min={-TEMPO_RANGE}
            max={TEMPO_RANGE}
            step={0.0005}
            value={deck.rate - 1}
            disabled={!t}
            onChange={(e) => engine.setTempo(id, 1 + Number(e.target.value))}
            onDoubleClick={() => engine.setTempo(id, 1)}
            aria-label={`Deck ${id} tempo`}
            style={{ accentColor: accent }}
          />
          <span className="tempo-range">±16%</span>
          <span className="tempo-pitch">
            {pitch >= 0 ? '+' : ''}
            {pitch.toFixed(1)}%
          </span>
        </div>
      </div>

      <Pads engine={engine} id={id} />
      {gridOpen && t && (
        <GridEditor
          engine={engine}
          id={id}
          onClose={() => {
            engine.setMetronome(id, false);
            setGridOpen(false);
          }}
        />
      )}
    </section>
  );
}

function loopLabel(beats: number): string {
  return beats === 0.25 ? '¼' : beats === 0.5 ? '½' : String(beats);
}

// Hot cues, loop and echo: the row of pads under each deck.
function Pads({ engine, id }: { engine: AudioEngine; id: 1 | 2 }) {
  const deck = engine.deck(id);
  const t = deck.track;
  const press = useRef<{ i: number; timer: number; cleared: boolean } | null>(null);

  // Tap a pad to store a hot cue or jump to it; hold it (or shift-click,
  // or right-click) to clear it.
  const down = (i: number, e: React.PointerEvent) => {
    if (!t) return;
    if (e.button === 2) return;
    if (e.shiftKey) {
      engine.clearHotCue(id, i);
      return;
    }
    const p = { i, cleared: false, timer: 0 };
    p.timer = window.setTimeout(() => {
      if (deck.hotCues[i] !== null) {
        engine.clearHotCue(id, i);
        p.cleared = true;
        navigator.vibrate?.(20);
      }
    }, 600);
    press.current = p;
  };
  const up = (i: number) => {
    const p = press.current;
    press.current = null;
    if (!p || p.i !== i) return;
    clearTimeout(p.timer);
    if (!p.cleared) engine.hotCue(id, i);
  };
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  return (
    <div className="pads">
      <div className="hot-cues">
        {deck.hotCues.map((cue, i) => (
          <button
            key={i}
            className={`pad${cue !== null ? ' set' : ''}`}
            style={cue !== null ? { background: HOT_CUE_COLORS[i], borderColor: HOT_CUE_COLORS[i] } : { borderColor: HOT_CUE_COLORS[i] }}
            disabled={!t}
            onPointerDown={(e) => down(i, e)}
            onPointerUp={() => up(i)}
            onPointerLeave={cancel}
            onContextMenu={(e) => {
              e.preventDefault();
              cancel();
              engine.clearHotCue(id, i);
            }}
            title={
              cue === null
                ? `Hot cue ${i + 1}: tap to store this spot`
                : `Hot cue ${i + 1} at ${formatTime(cue)}: tap to jump there, hold (or shift-click) to clear`
            }
          >
            {i + 1}
          </button>
        ))}
      </div>
      <div className="loop-ctl">
        <button className="btn small" disabled={!t} onClick={() => engine.resizeLoop(id, 0.5)} title="Halve the loop">
          ½
        </button>
        <button
          className={`btn loop${deck.loop ? ' on' : ''}`}
          disabled={!t}
          onClick={() => engine.toggleLoop(id)}
          title={deck.loop ? 'Leave the loop' : `Loop ${loopLabel(deck.loopBeats)} beats from here`}
        >
          LOOP <b>{loopLabel(deck.loop?.beats ?? deck.loopBeats)}</b>
        </button>
        <button className="btn small" disabled={!t} onClick={() => engine.resizeLoop(id, 2)} title="Double the loop">
          ×2
        </button>
      </div>
      <button
        className={`btn echo${deck.echoOn ? ' on' : ''}`}
        disabled={!t}
        onClick={() => engine.toggleEcho(id)}
        title="Echo: a beat-timed echo that rings on after you fade the deck out"
      >
        ECHO
      </button>
    </div>
  );
}
