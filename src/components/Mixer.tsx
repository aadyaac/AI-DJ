import { useRef, useState } from 'react';
import { HeadphonePanel } from './HeadphonePanel';
import type { AudioEngine } from '../audio/engine';
import type { Deck } from '../audio/deck';
import { useAnimationFrame } from '../hooks';
import { Knob } from './Knob';

function Channel({ engine, deck, color, onSetup }: { engine: AudioEngine; deck: Deck; color: string; onSetup: () => void }) {
  return (
    <div className="channel">
      <Knob label="TRIM" value={deck.trimValue} onChange={(v) => deck.setTrim(v)} color={color} size={34} />
      <Knob label="HI" value={deck.eq.high} onChange={(v) => deck.setEq('high', v)} color={color} />
      <Knob label="MID" value={deck.eq.mid} onChange={(v) => deck.setEq('mid', v)} color={color} />
      <Knob label="LOW" value={deck.eq.low} onChange={(v) => deck.setEq('low', v)} color={color} />
      <div className="filter-knob" title="Turn left to muffle (low-pass), right to thin out (high-pass)">
        <Knob label="FILTER" value={deck.filterValue} onChange={(v) => deck.setFilter(v)} color="var(--violet)" />
      </div>
      <input
        className="fader"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={deck.volume}
        onChange={(e) => deck.setVolume(Number(e.target.value))}
        aria-label={`Deck ${deck.id} volume`}
        style={{ accentColor: color }}
      />
      <button
        className={`btn pfl${deck.cueOn ? ' on' : ''}`}
        onClick={() => {
          engine.toggleCue(deck.id);
          // Nowhere to hear it yet: set the headphones up first.
          if (engine.headphones.settings.mode === 'off' && deck.cueOn) onSetup();
        }}
        title={`Headphones: hear deck ${deck.id} in your headphones, even with its fader down`}
        aria-pressed={deck.cueOn}
      >
        <PhonesIcon />
      </button>
    </div>
  );
}

function Meters({ engine }: { engine: AudioEngine }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = useRef(new Float32Array(1024));
  const levels = useRef([0, 0]);

  useAnimationFrame(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const { width, height } = c;
    ctx.clearRect(0, 0, width, height);
    engine.decks.forEach((deck, i) => {
      deck.meter.getFloatTimeDomainData(data.current);
      let sum = 0;
      for (const s of data.current) sum += s * s;
      const rms = Math.sqrt(sum / data.current.length);
      const db = 20 * Math.log10(rms + 1e-9);
      const level = Math.min(1, Math.max(0, (db + 48) / 48));
      // Fall back slowly, like a real meter.
      levels.current[i] = Math.max(level, levels.current[i] - 0.02);
      const segs = 16;
      const lit = Math.round(levels.current[i] * segs);
      const x = i === 0 ? 2 : width / 2 + 2;
      for (let s = 0; s < segs; s++) {
        const y = height - (s + 1) * (height / segs);
        ctx.fillStyle =
          s >= lit ? 'rgba(255,255,255,0.06)' : s > 13 ? '#ff5f7a' : s > 10 ? '#ffb547' : i === 0 ? '#ff5fd2' : '#5f9bff';
        ctx.fillRect(x, y + 1, width / 2 - 4, height / segs - 2);
      }
    });
  });

  return <canvas ref={canvas} className="meters" width={24} height={150} />;
}

// The crossfader. On phones it also sits in the bar at the bottom of the
// screen, so it's always in reach whichever tab is open.
export function Crossfader({ engine }: { engine: AudioEngine }) {
  return (
    <div className="crossfader">
      <span>1</span>
      <input
        type="range"
        min={-1}
        max={1}
        step={0.01}
        value={engine.crossfader}
        onChange={(e) => engine.setCrossfader(Number(e.target.value))}
        onDoubleClick={() => engine.setCrossfader(0)}
        aria-label="Crossfader"
      />
      <span>2</span>
    </div>
  );
}

export function PhonesIcon() {
  return (
    <svg viewBox="0 0 20 18" width="16" height="14" aria-hidden="true">
      <path d="M2.5 12 V9.5 a7.5 7.5 0 0 1 15 0 V12" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="1" y="10.5" width="4.5" height="6.5" rx="1.6" fill="currentColor" />
      <rect x="14.5" y="10.5" width="4.5" height="6.5" rx="1.6" fill="currentColor" />
    </svg>
  );
}

const MODE_LABEL = { off: 'Set up', split: 'Split', device: 'Own output', channels: 'Ch 3-4' } as const;

// Headphone level, the cue/main-mix blend, and the setup.
function Phones({ engine, onSetup }: { engine: AudioEngine; onSetup: () => void }) {
  const hp = engine.headphones;
  const off = hp.settings.mode === 'off';
  return (
    <div className="phones">
      <button
        className={`btn phones-setup${off ? '' : ' on'}`}
        onClick={onSetup}
        title="Set up headphones for cueing"
      >
        <PhonesIcon />
        {MODE_LABEL[hp.settings.mode]}
      </button>
      <Knob
        label="CUE/MIX"
        value={hp.settings.mix}
        min={0}
        max={1}
        origin={0}
        resetTo={0.2}
        onChange={(v) => hp.setMix(v)}
        color="var(--amber)"
        size={30}
      />
      <Knob
        label="LEVEL"
        value={hp.settings.volume}
        min={0}
        max={1}
        origin={0}
        resetTo={0.8}
        onChange={(v) => hp.setVolume(v)}
        color="var(--amber)"
        size={30}
      />
    </div>
  );
}

export function Mixer({ engine }: { engine: AudioEngine }) {
  const [setup, setSetup] = useState(false);
  const open = () => setSetup(true);
  return (
    <section className="mixer">
      <div className="mixer-channels">
        <Channel engine={engine} deck={engine.decks[0]} color="var(--pink)" onSetup={open} />
        <Meters engine={engine} />
        <Channel engine={engine} deck={engine.decks[1]} color="var(--blue)" onSetup={open} />
      </div>
      <Phones engine={engine} onSetup={open} />
      <Crossfader engine={engine} />
      {setup && <HeadphonePanel engine={engine} onClose={() => setSetup(false)} />}
    </section>
  );
}
