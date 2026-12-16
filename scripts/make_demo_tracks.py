"""Makes the demo tracks for the online demo (public/demo/).

Original music, synthesised from scratch here, so the demo has something
to mix without using anyone else's songs. Each track has the shape of a
DJ-friendly dance track: a drums-only intro, a build, a drop with bass and
a lead, a breakdown, a second drop and a drums-only outro. Some have a
sung-style lead line (a voice-like formant synth with vibrato), so the
app's vocal detection has something to find.

Needs numpy, scipy and ffmpeg (with libmp3lame):
    python3 scripts/make_demo_tracks.py
"""

import json
import os
import subprocess
import tempfile
import wave

import numpy as np
from scipy.signal import lfilter

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'demo')


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


class Song:
    def __init__(self, bpm, seed):
        self.bpm = bpm
        self.beat = 60 / bpm
        self.bar = 4 * self.beat
        self.rng = np.random.default_rng(seed)

    def buffer(self, bars):
        return np.zeros((int(bars * self.bar * SR) + SR, 2))

    def add(self, out, sig, start, pan=0.0):
        i = int(round(start * SR))
        if i >= len(out):
            return
        n = min(len(sig), len(out) - i)
        left = np.cos((pan + 1) * np.pi / 4)
        right = np.sin((pan + 1) * np.pi / 4)
        out[i:i + n, 0] += sig[:n] * left * 1.41
        out[i:i + n, 1] += sig[:n] * right * 1.41

    # ---- Instruments ----

    def kick(self):
        t = np.arange(int(0.35 * SR)) / SR
        f = 45 + 110 * np.exp(-t * 28)
        body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7)
        click = self.rng.standard_normal(len(t)) * np.exp(-t * 400) * 0.25
        return 0.95 * np.tanh(1.6 * (body + click))

    def clap(self):
        t = np.arange(int(0.25 * SR)) / SR
        noise = self.rng.standard_normal(len(t))
        env = np.exp(-t * 22) + 0.6 * np.exp(-((t - 0.012) % 0.011) * 300) * (t < 0.035)
        return 0.32 * bandpass(noise, 1200, 2.5) * env

    def hat(self, open_=False):
        t = np.arange(int((0.18 if open_ else 0.04) * SR)) / SR
        noise = highpass(self.rng.standard_normal(len(t)), 7000)
        return (0.13 if open_ else 0.09) * noise * np.exp(-t * (18 if open_ else 90))

    def saw(self, freq, dur, voices=1, detune=0.0):
        t = np.arange(int(dur * SR)) / SR
        out = np.zeros(len(t))
        for v in range(voices):
            d = 1 + detune * (v - (voices - 1) / 2) / max(1, voices - 1)
            ph = self.rng.random()
            out += 2 * ((freq * d * t + ph) % 1) - 1
        return out / voices

    def bass(self, freq, dur):
        t = np.arange(int(dur * SR)) / SR
        sub = np.sin(2 * np.pi * freq * t)
        grit = lowpass(self.saw(freq, dur), 400) * 0.35
        env = np.minimum(1, t / 0.005) * np.minimum(1, (dur - t) / 0.02)
        return 0.42 * (sub + grit) * env

    def pad(self, freqs, dur, cutoff):
        sig = sum(self.saw(f, dur, voices=3, detune=0.012) for f in freqs) / len(freqs)
        t = np.arange(len(sig)) / SR
        env = np.minimum(1, t / 0.4) * np.minimum(1, (dur - t) / 0.5)
        return 0.16 * lowpass(sig, cutoff) * env

    def pluck(self, freq, dur):
        t = np.arange(int(dur * SR)) / SR
        sig = self.saw(freq, dur, voices=2, detune=0.006)
        return 0.11 * lowpass(sig, 2600) * np.exp(-t * 9)

    def voice(self, freq, dur, vowel):
        # A sung-style line: a buzzy source through vowel formants, with
        # vibrato that grows into the note.
        t = np.arange(int(dur * SR)) / SR
        vib = 1 + 0.012 * np.sin(2 * np.pi * 5.3 * t) * np.minimum(1, t / 0.35)
        phase = np.cumsum(freq * vib) / SR
        src = sum(np.sin(2 * np.pi * k * phase) / k for k in range(1, 30))
        formants = {'a': (800, 1150, 2900), 'o': (450, 800, 2830), 'e': (400, 2000, 2550), 'i': (300, 2300, 3000)}[vowel]
        sig = sum(bandpass(src, f, 6) * g for f, g in zip(formants, (1, 0.6, 0.25)))
        env = np.minimum(1, t / 0.06) * np.minimum(1, (dur - t) / 0.08)
        return 0.5 * sig * env / (np.abs(sig).max() + 1e-9)


# ---- Simple filters, good enough for a demo ----

def lowpass(x, cutoff):
    # Two one-pole low-passes in a row (12 dB/octave).
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = lfilter([1 - a], [1, -a], x)
    return lfilter([1 - a], [1, -a], y)


def highpass(x, cutoff):
    return x - lowpass(x, cutoff)


def bandpass(x, center, q):
    w = 2 * np.pi * center / SR
    alpha = np.sin(w) / (2 * q)
    b0, b2 = alpha, -alpha
    a0, a1, a2 = 1 + alpha, -2 * np.cos(w), 1 - alpha
    return lfilter([b0 / a0, 0, b2 / a0], [1, a1 / a0, a2 / a0], x)


def make(spec):
    s = Song(spec['bpm'], spec['seed'])
    sections = [('intro', 16), ('build', 8), ('drop', 16), ('break', 16), ('build', 8), ('drop', 16), ('outro', 16)]
    total = sum(b for _, b in sections)
    out = s.buffer(total)
    chords, roots, melody = spec['chords'], spec['roots'], spec['melody']
    kick = s.kick()
    bar0 = 0
    for name, bars in sections:
        for b in range(bars):
            bar = bar0 + b
            t0 = bar * s.bar
            chord = chords[bar % len(chords)]
            root = roots[bar % len(roots)]
            drums = name in ('intro', 'drop', 'outro') or (name == 'build' and b >= 4)
            for beat in range(4):
                tb = t0 + beat * s.beat
                if drums:
                    s.add(out, kick, tb)
                    s.add(out, s.hat(), tb + s.beat / 2, pan=0.3)
                    if name != 'intro' or b >= 8:
                        s.add(out, s.hat(open_=True), tb + s.beat / 2, pan=-0.2)
                if drums and beat in (1, 3) and name != 'outro' or (name == 'outro' and b < 8 and beat in (1, 3)):
                    s.add(out, s.clap(), tb)
                if name == 'build' and b >= 4:
                    # Snare roll speeding up into the drop.
                    step = s.beat / (2 if b < 6 else 4)
                    k = 0
                    while k * step < s.beat:
                        s.add(out, s.clap() * (0.4 + 0.6 * (b - 4) / 4), tb + k * step)
                        k += 1
                for sixteenth in range(4):
                    if drums and name != 'intro':
                        s.add(out, s.hat() * 0.5, tb + sixteenth * s.beat / 4, pan=0.5)
            if name in ('drop', 'build', 'break'):
                cutoff = {'drop': 3500, 'build': 900 + 300 * b, 'break': 1400}[name]
                s.add(out, s.pad([hz(m) for m in chord], s.bar, cutoff), t0, pan=-0.15)
            if name == 'drop':
                # Off-beat bass, ducked under the kick.
                for beat in range(4):
                    s.add(out, s.bass(hz(root), s.beat * 0.45), t0 + beat * s.beat + s.beat / 2)
                for k in range(8):
                    m = chord[(k * 2 + bar) % len(chord)] + 12
                    s.add(out, s.pluck(hz(m), s.beat / 2), t0 + k * s.beat / 2, pan=0.35 if k % 2 else -0.35)
            # The lead line: in the drops (and quietly in the break), sung
            # on vocal tracks.
            if name in ('drop', 'break') and (b // 4) % 2 == (1 if name == 'break' else 0):
                phrase = melody[(b // 2) % len(melody)]
                for k, (m, beats) in enumerate(phrase):
                    start = t0 + (b % 2) * 0  # one short phrase per bar
                    at = start + sum(x for _, x in phrase[:k]) * s.beat
                    dur = beats * s.beat * 0.95
                    if spec['vocal']:
                        sig = s.voice(hz(m), dur, 'aoei'[k % 4])
                    else:
                        sig = lowpass(s.saw(hz(m), dur, voices=2, detune=0.01), 3200) * 0.16
                        sig *= np.minimum(1, np.arange(len(sig)) / (0.01 * SR))
                    s.add(out, sig * (0.6 if name == 'break' else 1.0), at, pan=0.0)
        bar0 += bars

    # Sidechain: duck everything but the kick a little on each beat, then
    # a soft master limiter.
    t = np.arange(len(out)) / SR
    duck = 1 - 0.35 * np.exp(-((t % s.beat) / 0.09))
    out *= duck[:, None]
    out = np.tanh(out * 1.3)
    out /= np.abs(out).max() / 0.95
    return out[: int(total * s.bar * SR)]


def save_mp3(x, path):
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
        tmp = f.name
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((x * 32767).astype('<i2').tobytes())
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, '-codec:a', 'libmp3lame', '-b:a', '160k', path], check=True)
    os.remove(tmp)


# Keys chosen so they mix (neighbours on the Camelot wheel), tempos within a
# few BPM, energy that can go up and down.
SPECS = [
    {
        'title': 'Glasshouse',
        'bpm': 122,
        'seed': 1,
        'vocal': False,
        # A minor (8A): Am F C G
        'chords': [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]],
        'roots': [33, 29, 36, 31],
        'melody': [[(76, 1), (74, 0.5), (72, 1.5), (69, 1)], [(72, 1), (71, 1), (67, 2)]],
    },
    {
        'title': 'Neon Tide',
        'bpm': 124,
        'seed': 2,
        'vocal': True,
        # C major (8B): C G Am F
        'chords': [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]],
        'roots': [36, 31, 33, 29],
        'melody': [[(67, 1.5), (69, 0.5), (67, 1), (64, 1)], [(64, 1), (65, 1), (67, 2)]],
    },
    {
        'title': 'Afterglow',
        'bpm': 124,
        'seed': 3,
        'vocal': False,
        # E minor (9A): Em C G D
        'chords': [[52, 55, 59], [48, 52, 55], [55, 59, 62], [50, 54, 57]],
        'roots': [28, 24, 31, 26],
        'melody': [[(71, 1), (74, 1), (71, 0.5), (69, 1.5)], [(67, 1), (66, 1), (64, 2)]],
    },
    {
        'title': 'Satellite Hearts',
        'bpm': 126,
        'seed': 4,
        'vocal': True,
        # G major (9B): G D Em C
        'chords': [[55, 59, 62], [50, 54, 57], [52, 55, 59], [48, 52, 55]],
        'roots': [31, 26, 28, 24],
        'melody': [[(71, 1), (72, 0.5), (71, 1.5), (67, 1)], [(74, 1.5), (72, 0.5), (71, 2)]],
    },
    {
        'title': 'Night Drive',
        'bpm': 120,
        'seed': 5,
        'vocal': False,
        # D minor (7A): Dm Bb F C
        'chords': [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55]],
        'roots': [26, 22, 29, 24],
        'melody': [[(69, 1), (65, 1), (67, 1), (62, 1)], [(65, 1.5), (64, 0.5), (62, 2)]],
    },
]


def main():
    os.makedirs(OUT, exist_ok=True)
    listing = []
    for spec in SPECS:
        name = f"{spec['title']}.mp3"
        print('making', name)
        save_mp3(make(spec), os.path.join(OUT, name))
        listing.append({'file': name, 'title': spec['title']})
    with open(os.path.join(OUT, 'tracks.json'), 'w') as f:
        json.dump(listing, f, indent=2)
        f.write('\n')


if __name__ == '__main__':
    main()
