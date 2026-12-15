# AI DJ

A web app for DJing with your own music, with AI that helps pick and mix tracks. It runs in the browser on a laptop or phone, and your music never leaves your device.

**Status: step 4 of 5 — describe the vibe and the AI plans your set, then change it mid-set as the room reacts; the Auto DJ picks each next track, tells you when and how to transition, or does it all for you.**

## What works now

### Plan a set from a vibe
- Click **✦ Plan a set** above your collection and describe what you want, for example "rooftop party: start chill while people arrive, peak around midnight, end with feel-good tracks". Pick a length or leave it open.
- **Claude** plans the set from your collection:
  - it sees each track's title, tempo, key, energy and length
  - it shapes the energy to the vibe and keeps each change mixable
  - it can use what it knows about songs and artists from their titles
  - it gives a short reason for every pick
- The plan shows an energy chart (bars: each track's energy; dashed line: where the set should be) and a table you can load from.
- **The plan decides what's next.** The coach and Auto follow it step by step; once it's used up (or if what's playing isn't in it), the app goes back to picking by itself. The plan is saved between visits.
- **Without Claude set up**, it still works: a simpler planner reads words like *chill*, *build*, *peak* and *wind down* from your description and follows that energy shape.

### Change the plan mid-set
- While a plan is running, tell it how the room is going: tap **More energy**, **Bring it down**, **Keep this vibe**, **Change it up** or **Wrap up soon**, or type anything ("the crowd loves the vocal tracks", "30 minutes left"). The coach's **✦ Adjust** button takes you there.
- **Claude re-plans only the rest of the set.** It knows:
  - what has played
  - what's on now and how long it has left
  - how much time the set has left
  - your original vibe and your note
- The first new track mixes from the one playing, and the energy moves over a track or two instead of jumping.
- Played tracks stay at the top of the plan as history. Your changes are listed with their times. A track already waiting on the other deck is swapped if the new plan wants something else.
- **Without Claude**, an offline version shifts the energy from where the set is now: up, down, held, or towards an ending.

### What to play next
- **Best next track:** every track in your collection is scored against what's playing:
  - key: same or neighbouring key on the Camelot wheel
  - tempo: close enough to sync without an obvious speed change
  - energy: keep the floor going, nudging it up a little
  - variety: songs already played this session come last, and it avoids staying in one key too long
- With a set plan, the plan's next track comes first.
- The pick shows in the coach banner with the reason (e.g. "relative key (8B→8A), 3.2% tempo change, energy up (6→7)") and is marked **★ Next** in the collection. Click **Load** to put it on the free deck.
- **With AUTO on**, the app loads the pick onto the free deck by itself, including after each transition, so it keeps a set going. **Skip** swaps it for the next-best track.
- **Your own picks get rated too:** load something yourself and the banner says how well it mixes (Great / Good / OK / Weak match, and why). If there's a clearly better track, it names it with a **Swap** button.

### When to transition
- **Precise beat grid:** the beat tracker's tempo is often a few tenths of a BPM out, which makes two synced tracks drift apart within a few bars. The app fits its own grid to the detected beats (accurate to a few hundredths of a BPM), and checks the kicks so the grid isn't half a beat out.
- **Bars and phrases:** it finds the "one" of each bar (where chords and bass notes change) and where the 8-bar phrases start, even when a song opens with a few bars of lead-in. Tracks start on their first full phrase, so the two tracks' phrases line up.
- **Song sections:** each track is split into phrases and labelled **INTRO**, **DROP**, **BREAK** and **OUTRO** from its loudness and bass. The sections show as colored bands on the waveforms.
- **Mix-out point:** the app picks where to start the next track and marks it with **MIX ▶** on the waveforms.
- **Three kinds of transition**, picked per pair of tracks:
  - **long blend** (8–32 bars) when both tracks have quiet DJ-style ends: crossfade over the outro and intro, swapping the bass halfway
  - **quick blend** (4–8 bars) when either starts or ends at full energy, like most pop and hip-hop: the new track's vocals and melody come in gradually, so two vocals never fight for long
  - **filter cut** when the tempos are more than 6% apart, or a tempo wanders (live drums): the old track is filtered out over two bars and the new one drops in on the bar
- **Coach banner** under the waveforms:
  - "Start Deck 2 in 12 bars", with the time left
  - a 4-3-2-1 beat countdown in the last bar, then **GO**
  - tips: press SYNC, turn the incoming LOW down, and warnings when keys or tempos clash
  - during the blend: a progress line, when to swap the bass, and when to fade out
  - if you miss the point, it moves you to the next phrase
- **AUTO** does it all for you:
  - press it with nothing loaded and it starts the set (the plan's first track, or a warm-up track)
  - it keeps the other deck loaded with the best next track
  - it runs each transition: starting the next track synced and on the phrase, moving the crossfader and EQ, swapping the bass, and stopping the old track
  - if a track ends before it could mix, it starts the next one straight away
  - moving the crossfader yourself takes over
- **Auto-gain and limiter:** every track is trimmed to about the same loudness when it loads, and a limiter on the output stops two loud tracks from distorting during a blend.

### Decks and mixer
- **Two decks** with play/pause, CUE, a ±16% tempo slider, and a spinning platter showing the tempo change.
- **SYNC** matches a deck's tempo and lines its beats and bars up with the other deck (half and double time included), so phrases start together. It stays on:
  - a synced deck lines its beats up again whenever it starts playing
  - it follows the master deck's tempo slider
- **MASTER** shows which deck the other one follows.
- **Waveforms:**
  - scrolling waveforms for both decks across the top, with beat and bar lines, a centered playhead and the cue point
  - press and drag a scrolling waveform to move through the track, like holding a record (it carries on playing when you let go, back in sync)
  - the screen follows the audio clock as you hear it, smoothed so the waveforms move evenly
  - a whole-track overview under each deck that you click to jump
  - colors run from pink for bass-heavy sound to blue for bright sound
- **Beat counter** showing where each deck is in the 4-beat bar.
- **Mixer:** trim (set automatically on load), 3-band EQ (HI, MID, LOW; turn LOW all the way down to cut the bass), a FILTER knob (left muffles, right thins out), channel faders, level meters, a crossfader and master volume.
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
- **Song structure:** `src/audio/structure.ts` rates every bar's intensity (loudness plus bass), averages it per 8-bar phrase, labels the quiet and loud parts, and plans the transition: when to start, how many bars to blend (8 to 32, as long as the outro and the next intro allow) and when to swap the bass. `src/audio/coach.ts` turns that into the coach's instructions. Both have tests.
- **Beat-matching:** `src/audio/beats.ts` fits a steady beat grid to the detected beats, then works out the playback rate and the position nudge that put one deck's beats on the other's (with tests).
- **Waveform colors:** each 10 ms of audio is colored by its zero-crossing rate, a cheap measure of how bright the sound is.

| Path | What it does |
|---|---|
| `src/audio/` | Playback engine: decks, mixer, beat grid and sync, waveform data, song structure, transition coach and Auto mode |
| `src/analysis/` | Decoding, the analysis worker, and a queue that analyses one track at a time |
| `src/music/camelot.ts` | Key and tempo compatibility (with tests) |
| `src/music/picker.ts` | Scores and ranks the next track (with tests) |
| `src/music/setPlan.ts` | Set plans: the offline planner and following a plan (with tests) |
| `server/plan.ts` | Asks Claude to plan a set (runs on the dev server, served at `/api/plan` by `vite.config.ts`) |
| `src/library/store.ts` | Saving tracks in the browser |
| `src/components/` | Decks, mixer, knobs, waveforms, coach banner and library table |
| `scripts/make_test_tracks.py` | Generates test songs with a known tempo, key and layout (intro, drop, break, drop, outro) |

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

### Setting up Claude for set planning

Set planning calls Claude from the app's own server (the one `npm run dev` or `npm run preview` starts), so your API key never reaches the browser. Sign in once on the computer that runs the app:

```bash
ant auth login
```

or set an API key from the [Claude Console](https://platform.claude.com) instead:

```bash
export ANTHROPIC_API_KEY=your-key
```

Then restart `npm run dev`. Each plan is one request to Claude Opus 5.5 and costs a few cents for a typical collection. Without a sign-in or key the app uses its built-in planner and says so.

## Accuracy

On the generated test songs, tempo is detected to within 0.3 BPM and the key correctly. Analysis takes about 2 seconds per minute of audio. Real songs are harder; like other DJ software, the analyzer sometimes reports the relative major/minor key (for example C major instead of A minor). Those two keys mix well together, so this rarely matters in practice.

## Known limitations

- **Tempo changes also change pitch,** like a vinyl turntable: speeding a track up 3% raises it slightly in pitch. "Key lock", which changes tempo without changing pitch, isn't built yet.
- **Beat grids assume a steady tempo.** Live recordings or songs that speed up or slow down won't stay in sync.
- **Bar 1 is assumed to be the first detected beat.** If a song starts with a pickup, its bars (and the section and mix markers) can be off by a beat or two.
- **Section labels are a guess from loudness and bass,** so a quiet verse can be called a break. The mix-out point is usually still sensible.

## Roadmap

1. ~~Music library with tempo, key and energy analysis~~
2. ~~Two decks: play, cue, tempo, sync, EQ, crossfader~~
3. ~~Auto DJ: picks the next track, coaches the transition, or does it for you~~
4. ~~AI set planning: describe the vibe and Claude plans the set, then adapts it mid-set ("the crowd wants more energy")~~
5. **Phone app polish, and Planner mode:** build and queue sets from Spotify or Apple Music playlists.

**Why only your own files for mixing:** Spotify streams in DJ software like rekordbox through business partnerships. Its public developer tools, and Apple Music's, don't give other apps access to the audio itself, which mixing needs. Planner mode will plan sets from those libraries but play songs one after another without overlapping them.

## License

[AGPL-3.0](LICENSE). This project uses Essentia.js, which is licensed under AGPL-3.0.
