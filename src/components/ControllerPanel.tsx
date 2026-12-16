import { useEffect, useReducer, useRef, useState } from 'react';
import type { Controllers } from '../midi/controller';
import { describeKey, importMixxx, TARGETS, type TargetInfo } from '../midi/mapping';

function useControllers(c: Controllers): void {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => c.subscribe(redraw), [c]);
}

// The CTRL button in the top bar, and the mapping panel it opens.
export function ControllerButton({ controllers }: { controllers: Controllers }) {
  useControllers(controllers);
  const [open, setOpen] = useState(false);
  const connected = controllers.devices.length > 0;
  return (
    <>
      <button
        className={`btn ctrl${connected ? ' on' : ''}`}
        onClick={() => setOpen(true)}
        title={connected ? `Controller: ${controllers.devices.join(', ')}` : 'Use a DJ controller'}
      >
        <svg viewBox="0 0 20 14" width="18" height="13" aria-hidden="true">
          <rect x="0.75" y="0.75" width="18.5" height="12.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="5.5" cy="7" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="14.5" cy="7" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <line x1="10" y1="3.5" x2="10" y2="10.5" stroke="currentColor" strokeWidth="1.3" />
        </svg>
        CTRL
      </button>
      {open && <ControllerPanel controllers={controllers} onClose={() => setOpen(false)} />}
    </>
  );
}

function ControllerPanel({ controllers: c, onClose }: { controllers: Controllers; onClose: () => void }) {
  useControllers(c);
  const [chosen, setChosen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const device = chosen && c.devices.includes(chosen) ? chosen : (c.activity?.device ?? c.devices[0] ?? null);
  const mapping = device ? c.mapping(device) : null;

  const close = useRef(onClose);
  close.current = onClose;
  // Escape closes; closing stops any Learn in progress.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (c.learning) c.learn(null);
    };
  }, [c]);

  const importFile = async (f: File) => {
    if (!device) return;
    const r = importMixxx(await f.text());
    if (!r.bindings.length) {
      setNote(`Nothing in ${f.name} could be used: its controls are all set up in scripts. Use Learn instead.`);
      return;
    }
    let m = c.mapping(device);
    const keys = new Set(r.bindings.map((b) => b.key));
    const targets = new Set(r.bindings.map((b) => b.target));
    m = { ...m, bindings: [...m.bindings.filter((b) => !keys.has(b.key) && !targets.has(b.target)), ...r.bindings] };
    c.setMapping(device, m);
    setNote(
      `Imported ${r.bindings.length} controls from “${r.device}”.` +
        (r.skipped ? ` ${r.skipped} others are set up in Mixxx scripts or aren't in this app: map the ones you want with Learn.` : ''),
    );
  };

  const row = (t: TargetInfo) => {
    const b = mapping?.bindings.find((x) => x.target === t.id);
    const learning = c.learning === t.id;
    const live = c.activity && c.activity.device === device && c.activity.target === t.id;
    return (
      <li key={t.id} className={`map-row${learning ? ' learning' : ''}${live ? ' live' : ''}`}>
        <span className="map-label">{t.label}</span>
        <span className="map-key">{learning ? (t.kind === 'button' ? 'Press a button…' : 'Move a control…') : b ? describeKey(b.key) : '—'}</span>
        <span className="map-actions">
          {b && t.kind !== 'button' && (
            <button className={`btn tiny${b.invert ? ' on' : ''}`} onClick={() => device && c.flip(device, t.id)} title="Reverse the direction">
              ⇅
            </button>
          )}
          {b && (
            <button className="btn tiny" onClick={() => device && c.forget(device, t.id)} title="Remove this mapping">
              ✕
            </button>
          )}
          <button className={`btn tiny learn${learning ? ' on' : ''}`} disabled={!device} onClick={() => c.learn(t.id)}>
            {learning ? 'Cancel' : 'Learn'}
          </button>
        </span>
      </li>
    );
  };

  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal controller-panel" role="dialog" aria-label="DJ controller">
        <header className="modal-head">
          <h2>DJ controller</h2>
          <button className="btn" onClick={onClose}>
            Done
          </button>
        </header>

        {c.status === 'unsupported' ? (
          <p className="ctrl-note">
            This browser can't talk to MIDI controllers. Use Chrome or Edge on a computer (or Chrome on Android). Safari and iPhones don't support
            it.
          </p>
        ) : c.status !== 'on' ? (
          <div className="ctrl-start">
            <p className="ctrl-note">
              Plug your controller in with USB, then connect. The browser will ask for permission to use MIDI devices.
              {c.status === 'denied' && ' Permission was refused: allow MIDI for this site in the browser settings and try again.'}
            </p>
            <button className="btn add" onClick={() => void c.enable()} disabled={c.status === 'asking'}>
              {c.status === 'asking' ? 'Connecting…' : 'Connect controller'}
            </button>
          </div>
        ) : !device ? (
          <p className="ctrl-note">No controller found. Plug it in with USB (and switch it on); it will show up here.</p>
        ) : (
          <>
            <div className="ctrl-bar">
              {c.devices.length > 1 ? (
                <select value={device} onChange={(e) => setChosen(e.target.value)} aria-label="Controller">
                  {c.devices.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              ) : (
                <strong>{device}</strong>
              )}
              <span className={`ctrl-activity${c.activity?.device === device ? ' on' : ''}`}>
                {c.activity?.device === device ? `${describeKey(c.activity.key)} = ${c.activity.value}` : 'Move something on the controller'}
              </span>
              <span className="ctrl-tools">
                <button className="btn" onClick={() => file.current?.click()} title="Use a mapping file from Mixxx, the free DJ app">
                  Import Mixxx mapping
                </button>
                <button
                  className="btn"
                  disabled={!mapping?.bindings.length}
                  onClick={() => {
                    if (confirm(`Remove every mapping for ${device}?`)) c.setMapping(device, { device, bindings: [] });
                  }}
                >
                  Clear all
                </button>
              </span>
              <input
                ref={file}
                type="file"
                accept=".xml"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importFile(f);
                  e.target.value = '';
                }}
              />
            </div>
            <p className="ctrl-note">
              Press <b>Learn</b> next to a control, then press or move the matching button, knob, fader or jog wheel.
              {note && <span className="ctrl-imported"> {note}</span>}
            </p>
            <div className="map-columns">
              {([1, 2, null] as const).map((deck) => (
                <section key={String(deck)}>
                  <h3>{deck ? `Deck ${deck}` : 'Mixer'}</h3>
                  <ul>{TARGETS.filter((t) => t.deck === deck).map(row)}</ul>
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
