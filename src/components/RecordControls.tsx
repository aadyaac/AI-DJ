import { useEffect, useRef, useState } from 'react';
import type { AudioEngine } from '../audio/engine';
import { download, tracklistText, type Recording } from '../audio/recorder';
import { useAnimationFrame } from '../hooks';

function clock(seconds: number): string {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function size(bytes: number): string {
  return bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(bytes > 1e8 ? 0 : 1)} MB`;
}

// REC and CLIP in the top bar, and the finished recording to save.
export function RecordControls({ engine, onMessage }: { engine: AudioEngine; onMessage: (m: string) => void }) {
  const rec = engine.recorder;
  const timer = useRef<HTMLSpanElement>(null);
  // The last recording, until closed (also when stopped from a controller).
  const [closed, setClosed] = useState<Recording | null>(null);
  const done = rec.last && rec.last !== closed ? rec.last : null;
  const [busy, setBusy] = useState(false);

  useAnimationFrame(() => {
    if (timer.current && rec.recording) timer.current.textContent = `${clock(rec.seconds)} · ${size(rec.bytes)}`;
  });

  // Closing the tab would lose the recording.
  useEffect(() => {
    if (!rec.recording) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [rec.recording]);

  const toggle = async () => {
    if (busy) return;
    if (!rec.recording) {
      try {
        engine.startRecording();
      } catch (e) {
        onMessage(e instanceof Error ? e.message : 'Couldn’t start recording.');
      }
      return;
    }
    setBusy(true);
    try {
      await engine.stopRecording();
    } finally {
      setBusy(false);
    }
  };

  const clip = async () => {
    try {
      const c = await rec.clip(60);
      if (c.seconds < 1) {
        onMessage('Nothing to clip yet: play something first.');
        return;
      }
      download(c.blob, c.name);
      onMessage(`Saved the last ${Math.round(c.seconds)} s as ${c.name}`);
    } catch (e) {
      onMessage(e instanceof Error ? e.message : 'Couldn’t save a clip.');
    }
  };

  const copyTracklist = async (r: Recording) => {
    try {
      await navigator.clipboard.writeText(tracklistText(r.tracklist));
      onMessage('Tracklist copied');
    } catch {
      onMessage('Couldn’t copy the tracklist');
    }
  };

  return (
    <div className="rec-controls">
      {!rec.recording && (
        <select
          className="rec-format"
          value={rec.format}
          onChange={(e) => rec.setFormat(e.target.value as 'wav' | 'compressed')}
          title="WAV: full quality, about 10 MB a minute (best for SoundCloud). Small: compressed, about 2 MB a minute."
          aria-label="Recording format"
        >
          <option value="wav" disabled={!rec.canRecord('wav')}>
            WAV
          </option>
          <option value="compressed" disabled={!rec.canRecord('compressed')}>
            Small
          </option>
        </select>
      )}
      <button
        className={`btn rec${rec.recording ? ' on' : ''}`}
        onClick={() => void toggle()}
        disabled={busy}
        title={rec.recording ? 'Stop recording' : 'Record the mix to a file'}
      >
        <i className="rec-dot" />
        {rec.recording ? <span ref={timer}>00:00</span> : busy ? 'Saving…' : 'REC'}
      </button>
      <button
        className="btn clip"
        onClick={() => void clip()}
        disabled={!rec.canClip}
        title={
          rec.canClip
            ? 'Save the last 60 seconds as a WAV, e.g. a transition that sounded off'
            : 'Clips need the https page (npm run phone on a phone)'
        }
      >
        CLIP
      </button>

      {done && !rec.recording && (
        <div className="rec-done" role="dialog" aria-label="Recording ready">
          <strong>Mix recorded</strong>
          <span>
            {clock(done.seconds)} · {size(done.blob.size)} · {done.name.split('.').pop()!.toUpperCase()}
          </span>
          {done.tracklist.length > 0 && <pre className="tracklist">{tracklistText(done.tracklist)}</pre>}
          <div className="rec-actions">
            <button className="btn add" onClick={() => download(done.blob, done.name)}>
              Download
            </button>
            {done.tracklist.length > 0 && (
              <button className="btn" onClick={() => void copyTracklist(done)}>
                Copy tracklist
              </button>
            )}
            <button className="btn" onClick={() => setClosed(done)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
