# Usage: python3 scripts/make_test_tracks.py OUTPUT_FOLDER   (needs numpy)
#
# Synthetic test songs with a known tempo and key: four-on-the-floor kick,
# off-beat hi-hat, bass on the root and a chord progression in the key.
import numpy as np, wave, sys
SR = 44100
def note(midi): return 440.0 * 2 ** ((midi - 69) / 12)
def tone(freq, dur, amp, kind='saw'):
    t = np.arange(int(dur * SR)) / SR
    if kind == 'sine': w = np.sin(2*np.pi*freq*t)
    else: w = sum(np.sin(2*np.pi*freq*k*t)/k for k in range(1, 8))
    env = np.minimum(1, t/0.01) * np.exp(-t*1.5)
    return amp * w * env
def kick(dur=0.25):
    t = np.arange(int(dur*SR))/SR
    f = 50 + 120*np.exp(-t*30)
    return 0.9*np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*12)
def hat(dur=0.05):
    t = np.arange(int(dur*SR))/SR
    return 0.15*np.random.default_rng(0).standard_normal(len(t))*np.exp(-t*80)
def song(bpm, chords, bass_roots, seconds=60):
    beat = 60/bpm; n = int(seconds*SR); out = np.zeros(n + SR)
    def add(sig, start):
        i = int(start*SR); out[i:i+len(sig)] += sig[:len(out)-i]
    b = 0
    while b*beat < seconds:
        add(kick(), b*beat); add(hat(), b*beat + beat/2)
        bar = (b//4) % len(chords)
        if b % 4 == 0:
            for m in chords[bar]: add(tone(note(m), 4*beat, 0.08), b*beat)
        add(tone(note(bass_roots[bar]), beat*0.9, 0.25, 'sine'), b*beat)
        b += 1
    out = out[:n]; out /= np.abs(out).max() * 1.1
    return out
def save(path, x):
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x*32767).astype('<i2').tobytes())
d = sys.argv[1] if len(sys.argv) > 1 else '.'
# A minor (8A): Am - Dm - E - Am
save(f'{d}/Sunset Groove (124, A minor).wav', song(124, [[69,72,76],[62,65,69],[64,68,71],[69,72,76]], [45,38,40,45]))
# C major (8B): C - F - G - C
save(f'{d}/Morning Drive (128, C major).wav', song(128, [[60,64,67],[65,69,72],[67,71,74],[60,64,67]], [48,41,43,48]))
# F# minor (11A): F#m - Bm - C# - F#m
save(f'{d}/Night Shift (100, F sharp minor).wav', song(100, [[66,69,73],[59,62,66],[61,65,68],[66,69,73]], [42,47,49,42]))
