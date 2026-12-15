# AI DJ

A web app for DJing with your own music, with AI that helps pick and mix tracks. It runs in the browser on a laptop or phone, and your music never leaves your device.

**Status: step 1 of 5 — the music library.**

## What works now

- **Add songs** by dragging them in or choosing files (MP3, WAV, M4A/AAC, FLAC, OGG).
- **Automatic analysis** of every track, in a background thread so the page stays responsive:
  - **Tempo (BPM)** and beat positions
  - **Musical key**, shown as a name ("A minor") and as a [Camelot](https://mixedinkey.com/camelot-wheel/) code ("8A"), the system DJs use for harmonic mixing
  - **Energy**, a rough 1–10 guide from loudness and danceability
- **Mix suggestions:** select a track, and every other track is labelled by how well it would mix into it:
  - *Great mix* (compatible key and tempo)
  - *Key match*
  - *Tempo match*
  - Clashing tracks are dimmed
- **Saved library:** tracks and their analysis stay in your browser between visits.
- **Works on phones** with a card layout for small screens.

## How it works

- **Decoding:** the browser's Web Audio API decodes each file and converts it to mono 44.1 kHz.
- **Analysis:** [Essentia.js](https://mtg.github.io/essentia.js/), a music analysis library compiled to WebAssembly, finds the tempo and beats (`RhythmExtractor2013`), the key (`KeyExtractor`, electronic/pop profile) and danceability. It runs in a Web Worker.
- **Mixing rules** live in `src/music/camelot.ts`:
  - Two keys are compatible when they're the same, next to each other on the Camelot wheel, or relative major/minor.
  - Two tempos are compatible when one can be adjusted to the other by at most 6%, counting half and double time.
- **Storage:** files and results are saved in IndexedDB, the browser's built-in database.

| Path | What it does |
|---|---|
| `src/analysis/` | Decoding, the analysis worker, and a queue that analyses one track at a time |
| `src/music/camelot.ts` | Key and tempo compatibility (with tests) |
| `src/library/store.ts` | Saving tracks in the browser |
| `src/components/` | Drop zone and track list |
| `scripts/make_test_tracks.py` | Generates test songs with a known tempo and key |

## Run it

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173). To try it on your phone, run `npm run dev -- --host` and open the "Network" address on a phone connected to the same Wi-Fi.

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

## Roadmap

1. ~~Music library with tempo, key and energy analysis~~
2. **Two decks:** play, tempo control, crossfader, and a sync button that beat-matches the two tracks.
3. **Auto-mix:** choose the next compatible track and perform a beat-matched transition automatically.
4. **AI DJ:** describe the vibe or the crowd ("start chill, peak at midnight") and the AI plans the set and adapts it as you go.
5. **Phone app polish, and Planner mode:** build and queue sets from Spotify or Apple Music playlists.

**Why only your own files for mixing:** Spotify and Apple Music don't give apps access to the audio, and Spotify's developer terms don't allow mixing. Planner mode will plan sets from those libraries but play songs one after another without overlapping them.

## License

[AGPL-3.0](LICENSE). This project uses Essentia.js, which is licensed under AGPL-3.0.
