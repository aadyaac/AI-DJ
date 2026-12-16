import { useEffect, useRef } from 'react';
import type { AudioEngine } from '../audio/engine';
import type { HeadphoneMode } from '../audio/headphones';

const MODES: { id: HeadphoneMode; title: string; text: string }[] = [
  { id: 'off', title: 'Off', text: 'No cueing. The mix plays as normal.' },
  {
    id: 'split',
    title: 'Split (one pair of headphones)',
    text: 'The mix in your left ear, the cue in your right. Works with any headphones, on a computer or a phone. For a crowd, use a splitter cable: left to the speakers, right to your headphones.',
  },
  {
    id: 'device',
    title: 'Separate headphone output',
    text: 'Headphones on a second sound device (a USB sound card, or headphones while the speakers use another output). Chrome or Edge on a computer. There’s a small delay in the headphones.',
  },
  {
    id: 'channels',
    title: 'DJ controller (outputs 3-4)',
    text: 'Most controllers (Pioneer DDJ, Numark, Hercules) have their own sound card: speakers on outputs 1-2 and the headphone socket on 3-4. Pick the controller as the main output below.',
  },
];

export function HeadphonePanel({ engine, onClose }: { engine: AudioEngine; onClose: () => void }) {
  const hp = engine.headphones;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    void hp.listDevices();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hp]);

  const available = (m: HeadphoneMode): string | null => {
    if (m === 'device' && !hp.canPickPhones) return 'Not in this browser';
    if (m === 'channels' && !hp.canPickMain && hp.outputChannels < 4) return 'Not in this browser';
    return null;
  };

  const deviceSelect = (value: string, onPick: (id: string) => void, label: string) => (
    <label className="hp-device">
      <span>{label}</span>
      <select value={value} onChange={(e) => onPick(e.target.value)}>
        <option value="">System default</option>
        {hp.devices
          .filter((d) => d.deviceId && d.deviceId !== 'default')
          .map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Output ${i + 1}`}
            </option>
          ))}
      </select>
    </label>
  );

  const mode = hp.settings.mode;
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal hp-panel" role="dialog" aria-label="Headphones">
        <header className="modal-head">
          <h2>Headphones</h2>
          <button className="btn" onClick={onClose}>
            Done
          </button>
        </header>
        <p className="ctrl-note">
          Press <b>🎧</b> under a channel fader to hear that deck in your headphones without the crowd hearing it, then line it up and bring it in.
          <b> CUE/MIX</b> blends what you hear between the cued decks and the main mix.
        </p>

        <div className="hp-modes" role="radiogroup" aria-label="Headphone setup">
          {MODES.map((m) => {
            const why = available(m.id);
            return (
              <button
                key={m.id}
                role="radio"
                aria-checked={mode === m.id}
                className={`hp-mode${mode === m.id ? ' on' : ''}`}
                disabled={!!why}
                onClick={() => void hp.setMode(m.id)}
              >
                <strong>{m.title}</strong>
                <span>{why ?? m.text}</span>
              </button>
            );
          })}
        </div>

        {(mode === 'channels' || mode === 'device') && (
          <div className="hp-devices">
            {hp.canPickMain && deviceSelect(hp.settings.mainDevice, (id) => void hp.setMainDevice(id), mode === 'channels' ? 'Controller (main output)' : 'Speakers (main output)')}
            {mode === 'device' && deviceSelect(hp.settings.phonesDevice, (id) => void hp.setPhonesDevice(id), 'Headphones')}
            {!hp.devicesNamed && (
              <button className="btn" onClick={() => void hp.listDevices(true)} title="The browser only names sound devices after microphone permission">
                Show device names
              </button>
            )}
            {!hp.devicesNamed && (
              <p className="ctrl-note">
                Browsers only show the names of sound devices once a page may use the microphone. Allow it when asked; the microphone isn’t used.
              </p>
            )}
            {mode === 'channels' && <p className="ctrl-note">Outputs on the main device: {hp.outputChannels}</p>}
          </div>
        )}

        {hp.error && <p className="hp-error">{hp.error}</p>}

        <div className="rec-actions">
          <button className="btn add" disabled={mode === 'off'} onClick={() => hp.testBeep()}>
            Test: beep in the headphones
          </button>
        </div>
      </div>
    </div>
  );
}
