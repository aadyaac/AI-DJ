# AI DJ

A DJ app for the browser that mixes your own music, with AI that plans the set, picks each next track and handles the transitions. It works on a laptop or a phone, and your music never leaves your device.

**[▶ Try the live demo](https://aadyaac.github.io/AI-DJ-/)**: press **Try it with 5 demo tracks**, then **AUTO**, and listen to it mix.

![AI DJ mixing two tracks: beat-synced waveforms, the transition coach, and the collection rated by how well each track mixes next](docs/screenshot.png)

## Features

**AI DJ**
- **Set planning with Claude:** describe the vibe ("sunset session, end deep") and Claude orders your tracks into a set. Mid-set, tell it how the room is reacting and it re-plans the rest.
- **Auto DJ:** picks the next track by key, tempo and energy, finds where to mix out, and does the transition itself. It chooses among five transition styles: long blend, short blend, build-up, loop-out and echo-out.
- **Learns your taste:** rate each blend 👍 / 👎 and Auto adapts its transitions to what you like.
- **Spotify and Apple Music planner:** plan a set from a playlist and save it back as a new playlist.

**DJ tools**
- Two decks with sync, key lock, 3-band EQ, filters, crossfader and headphone cueing
- Hot cues, loops, a beat grid editor, and FX (echo, reverb, flanger, gate) plus a sampler
- **Stems:** split any track into vocals, drums, bass and melody, in the browser or with Demucs. Auto uses them so two vocals never overlap.
- Record your mix to WAV, connect a MIDI controller (with MIDI learn), and keep your tracks in crates with a saved history of every set

## How it works

| | |
|---|---|
| **Analysis** | [Essentia.js](https://mtg.github.io/essentia.js/) (WebAssembly) in a Web Worker finds tempo, beats and key. The app fits its own beat grid, finds bars, 8-bar phrases and song sections, and detects vocals. |
| **Playback** | Web Audio with a custom AudioWorklet that does WSOLA time-stretching (key lock) and plays 8 channels per deck (track plus stems), with every change scheduled to the exact sample. |
| **Transitions** | `src/audio/structure.ts` plans each blend: when to start, how long, when to swap the bass and vocals, and which style suits the two tracks. |
| **AI** | Claude (Anthropic API) plans and re-plans sets from the app's own server, so no API key reaches the browser. If Claude isn't set up, a built-in planner takes over. |
| **Stack** | React 19, TypeScript, Vite, Vitest (145 tests), IndexedDB, Web MIDI. The demo is deployed to GitHub Pages by GitHub Actions. |

## Run it

Needs [Node.js](https://nodejs.org) 20+.

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. Run `npm test` for the tests.

### Optional setup

- **Claude set planning:** run `ant auth login` (or `export ANTHROPIC_API_KEY=...`) on the computer that runs the app, then restart it.
- **Cleaner stems:** `pip3 install demucs`, then restart. The first split downloads the model (about 80 MB).
- **Spotify:** create an app at [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) with the redirect URI `http://127.0.0.1:5173/`, then paste its Client ID into Planner mode.
- **Apple Music:** start the app with `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_PRIVATE_KEY_PATH` set from a MusicKit key. Without one, export a playlist from the Music app and open the file.
- **On your phone:** run `npm run phone` and open the `https://` Network address it prints on a phone on the same Wi-Fi. The phone warns about the certificate: continue anyway. Only do this on Wi-Fi you trust.

## Limitations

- Only your own audio files can be mixed. Spotify and Apple Music don't let other apps access their audio, so for those the app plans the set and the songs play in Spotify or Apple Music.
- Beat grids assume a steady tempo, and section labels and vocal detection are best guesses.
- Crates, history and ratings are stored per browser.

## License

[AGPL-3.0](LICENSE) (Essentia.js is AGPL-3.0).
