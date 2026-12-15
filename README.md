# AI DJ

A web app for DJing with your own music, with AI that helps pick and mix tracks. It runs in the browser on a laptop or phone, and your music never leaves your device.

**Status: step 2 of 5 — two working decks and a mixer.**

## What works now

### Decks and mixer
- **Two decks** with play/pause, CUE, a ±16% tempo slider, and a spinning platter showing the tempo change.
- **SYNC** matches a deck's tempo and lines its beats up with the other deck (half and double time included). It stays on:
  - a synced deck lines its beats up again whenever it starts playing
  - it follows the master deck's tempo slider
- **MASTER** shows which deck the other one follows.
- **Waveforms:**
  - scrolling waveforms for both decks across the top, with beat and bar lines, a centered playhead and the cue point
  - a whole-track overview under each deck that you click to jump
  - colors run from pink for bass-heavy sound to blue for bright sound
- **Beat counter** showing where each deck is in the 4-beat bar.
- **Mixer:** trim, 3-band EQ (HI, MID, LOW; turn LOW all the way down to cut the bass), channel faders, level meters, a crossfader and master volume.
- **Keyboard:** Z = cue, X = play for deck 1; N = cue, M = play for deck 2.
- **Quantize (Q):** cue points snap to the nearest beat.

### Library
- **Add songs** by dragging them in or choosing files (MP3, WAV, M4A/AAC, FLAC, OGG).
- **Automatic analysis** of every track, in a background thread so the page stays responsive:
  - **Tempo (BPM)** and beat positions
  - **Musical key**, shown as a name ("A minor") and as a [Camelot](https://mixedinkey.com/camelot-wheel/) code ("8A"), the system DJs use for harmonic mixing
  - **Energy**, a rough 1–10 guide from loudness and danceability
- **Mix suggestions:** every track is labelled by how well it would mix after the track on the master deck: *Great mix* (compatible key and tempo), *Key match* or *Tempo match*. Clashing tracks are dimmed. Sort by Match to see the best next tracks first.
- **Load** a track with the 1 or 2 button, or double-click it. A playing deck can't be loaded over by accident.
- **Saved library:** tracks and their analysis stay in your browser between visits.
- **Works on phones:** the layout stacks vertically on small screens (a proper phone layout is planned).

## How it works

- **Decoding:** the browser's Web Audio API decodes each file and converts it to mono 44.1 kHz.
- **Analysis:** [Essentia.js](https://mtg.github.io/essentia.js/), a music analysis library compiled to WebAssembly, finds the tempo and beats (`RhythmExtractor2013`), the key (`KeyExtractor`, electronic/pop profile) and danceability. It runs in a Web Worker.
- **Mixing rules** live in `src/music/camelot.ts`:
  - Two keys are compatible when they're the same, next to each other on the Camelot wheel, or relative major/minor.
  - Two tempos are compatible when one can be adjusted to the other by at most 6%, counting half and double time.
- **Storage:** files and results are saved in IndexedDB, the browser's built-in database.
- **Playback:** each deck plays through the Web Audio API: trim, 3-band EQ, channel fader, crossfader (equal-power curve), master.
- **Beat-matching:** `src/audio/beats.ts` fits a steady beat grid to the detected beats, then works out the playback rate and the position nudge that put one deck's beats on the other's (with tests).
- **Waveform colors:** each 10 ms of audio is colored by its zero-crossing rate, a cheap measure of how bright the sound is.

| Path | What it does |
|---|---|
| `src/audio/` | Playback engine: decks, mixer, beat grid and sync, waveform data |
| `src/analysis/` | Decoding, the analysis worker, and a queue that analyses one track at a time |
| `src/music/camelot.ts` | Key and tempo compatibility (with tests) |
| `src/library/store.ts` | Saving tracks in the browser |
| `src/components/` | Decks, mixer, knobs, waveforms and library table |
| `scripts/make_test_tracks.py` | Generates test songs with a known tempo and key |

## Run it

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173). Headphones or speakers recommended. To try it on your phone, run `npm run dev -- --host` and open the "Network" address on a phone connected to the same Wi-Fi.

Run the tests:
```bash
npm test
```

Make test songs with a known tempo and key (needs Python with numpy):
```bash
python3 scripts/make_test_tracks.py ~/Desktop
```

## Accuracy

On the generated test songs, tempo is detected to within 0.3 BPM and the key correctly. Analysis takes about 2 seconds per minute of audio. Real songs are harder; like other DJ software, the analyzer sometimes reports the relative major/minor key (for example C major instead of A minor). Those two keys mix well together, so this rarely matters in practice.

## Known limitations

- **Tempo changes also change pitch,** like a vinyl turntable: speeding a track up 3% raises it slightly in pitch. "Key lock", which changes tempo without changing pitch, isn't built yet.
- **Beat grids assume a steady tempo.** Live recordings or songs that speed up or slow down won't stay in sync.

## Roadmap

1. ~~Music library with tempo, key and energy analysis~~
2. ~~Two decks: play, cue, tempo, sync, EQ, crossfader~~
3. **Auto-mix:** choose the next compatible track and perform a beat-matched transition automatically.
4. **AI DJ:** describe the vibe or the crowd ("start chill, peak at midnight") and the AI plans the set and adapts it as you go.
5. **Phone app polish, and Planner mode:** build and queue sets from Spotify or Apple Music playlists.

**Why only your own files for mixing:** Spotify streams in DJ software like rekordbox through business partnerships. Its public developer tools, and Apple Music's, don't give other apps access to the audio itself, which mixing needs. Planner mode will plan sets from those libraries but play songs one after another without overlapping them.

## License

[AGPL-3.0](LICENSE). This project uses Essentia.js, which is licensed under AGPL-3.0.
