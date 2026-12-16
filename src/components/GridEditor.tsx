import { useRef, useState } from 'react';
import type { AudioEngine } from '../audio/engine';
import { tapTempo } from '../audio/gridEdit';

// Fix a track's tempo and beat grid by hand. Opens over the deck's controls;
// every change is heard and seen at once (the grid lines on the waveforms
// move, and CLICK plays a tick on each beat), and saved with the track.
export function GridEditor({ engine, id, onClose }: { engine: AudioEngine; id: 1 | 2; onClose: () => void }) {
  const deck = engine.deck(id);
  const t = deck.track;
  const taps = useRef<number[]>([]);
  const [tapped, setTapped] = useState<number | null>(null);
  const [bpmText, setBpmText] = useState<string | null>(null);
  if (!t) return null;
  const a = t.analysis;
  const edit = engine.editGrid.bind(engine, id);
  const clicking = engine.metronome.has(id);

  const tap = () => {
    const now = performance.now();
    taps.current = [...taps.current.filter((x) => now - x < 12000), now];
    const bpm = tapTempo(taps.current);
    setTapped(bpm);
  };

  const setBpm = (text: string) => {
    const bpm = Number(text.replace(',', '.'));
    if (bpm >= 40 && bpm <= 250) edit({ type: 'bpm', bpm });
    setBpmText(null);
  };

  return (
    <div className="grid-editor" role="dialog" aria-label={`Deck ${id} beat grid`}>
      <div className="ge-row">
        <strong className="ge-title">Beat grid</strong>
        <span className="ge-note">
          {a.gridEdited ? 'Fixed by hand · saved' : 'From the analysis'}
        </span>
        <button className="btn small" onClick={() => engine.cue(id)} title="Cue">
          CUE
        </button>
        <button className={`btn small${deck.playing ? ' on' : ''}`} onClick={() => engine.togglePlay(id)} title={deck.playing ? 'Pause' : 'Play'}>
          {deck.playing ? '❚❚' : '▶'}
        </button>
        <button className="btn small" onClick={onClose} title="Close the grid editor">
          Done
        </button>
      </div>

      <div className="ge-row">
        <span className="ge-label">Tempo</span>
        <button className="btn small" onClick={() => edit({ type: 'bpm', bpm: a.bpm - 0.05 })} title="0.05 BPM slower">
          −
        </button>
        <input
          className="ge-bpm"
          value={bpmText ?? a.bpm.toFixed(2)}
          inputMode="decimal"
          aria-label="BPM"
          onChange={(e) => setBpmText(e.target.value)}
          onBlur={(e) => setBpm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setBpm((e.target as HTMLInputElement).value);
            if (e.key === 'Escape') setBpmText(null);
          }}
        />
        <button className="btn small" onClick={() => edit({ type: 'bpm', bpm: a.bpm + 0.05 })} title="0.05 BPM faster">
          +
        </button>
        <button className="btn small" disabled={a.bpm / 2 < 40} onClick={() => edit({ type: 'scale', factor: 0.5 })} title="Half the tempo">
          ½×
        </button>
        <button className="btn small" disabled={a.bpm * 2 > 250} onClick={() => edit({ type: 'scale', factor: 2 })} title="Double the tempo">
          2×
        </button>
        <button className="btn small ge-tap" onPointerDown={tap} title="Tap along with the beat (4 taps or more)">
          TAP
        </button>
        {tapped !== null && (
          <button className="btn small ge-use" onClick={() => edit({ type: 'bpm', bpm: tapped })} title="Use the tapped tempo">
            Use {tapped.toFixed(1)}
          </button>
        )}
      </div>

      <div className="ge-row">
        <span className="ge-label">Grid</span>
        <button className="btn small" onClick={() => edit({ type: 'shift', seconds: -0.01 })} title="Move the grid 10 ms earlier">
          ◀◀
        </button>
        <button className="btn small" onClick={() => edit({ type: 'shift', seconds: -0.002 })} title="Move the grid 2 ms earlier">
          ◀
        </button>
        <button className="btn small" onClick={() => edit({ type: 'shift', seconds: 0.002 })} title="Move the grid 2 ms later">
          ▶
        </button>
        <button className="btn small" onClick={() => edit({ type: 'shift', seconds: 0.01 })} title="Move the grid 10 ms later">
          ▶▶
        </button>
        <button
          className={`btn small${clicking ? ' on' : ''}`}
          onClick={() => engine.setMetronome(id, !clicking)}
          title="A click on every beat (higher on the 1), to check the grid by ear"
        >
          CLICK
        </button>
      </div>

      <div className="ge-row">
        <span className="ge-label">The 1</span>
        <button
          className="btn small ge-one"
          onClick={() => edit({ type: 'downbeatAt', time: deck.position })}
          title="The first beat of a bar is at the playhead: stop on a kick that starts a bar, then press this"
        >
          1 is here
        </button>
        <button className="btn small" onClick={() => edit({ type: 'barShift', beats: -1 })} title="The 1 is a beat earlier">
          ◀ beat
        </button>
        <button className="btn small" onClick={() => edit({ type: 'barShift', beats: 1 })} title="The 1 is a beat later">
          beat ▶
        </button>
        <button className="btn small" disabled={!a.gridEdited} onClick={() => edit({ type: 'reset' })} title="Back to what the analysis found">
          Reset
        </button>
      </div>
    </div>
  );
}
