# AI DJ

A web app for DJing with your own music, with AI that helps pick and mix tracks. It runs in the browser on a laptop or phone, and your music never leaves your device.

**[▶ Try the live demo](https://aadyaac.github.io/AI-DJ-/)**: open it in Chrome or Safari, press **Try it with 5 demo tracks**, then **AUTO** and listen to it mix.

![AI DJ auto-mixing two tracks: beat-synced waveforms, the coach counting down to the bass swap, and the collection rated by how well each track mixes next](docs/screenshot.png)

**What it does:** describe the vibe and the AI plans your set, then changes it mid-set as the room reacts. The Auto DJ picks each next track and tells you when and how to transition, or does it all for you, keeping two tracks' vocals apart. It has headphone cueing, hot cues, loops, echo and key lock, records your mix, works with DJ controllers, and runs on phones. Planner mode plans sets from Spotify and Apple Music playlists.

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

### Planner mode: Spotify and Apple Music
- Click **♫ Spotify / Apple Music** above your collection, choose where the songs come from, describe the vibe, and Claude orders them into a set.
- **Spotify:** connect your account (see the setup below), pick a playlist or your Liked Songs, then **Save to Spotify** as a new private playlist, or **▶ Play on Spotify** on the device Spotify is open on (Premium only).
- **Apple Music:** connect with MusicKit (needs an Apple Developer key, see below), pick a library playlist, then **Save to Apple Music** or **▶ Play here**. No developer account? In the Music app choose **File › Library › Export Playlist…** and open the file under **Playlist file or list**.
- **Any list:** open an .m3u playlist or paste songs as "Artist - Title", one per line, then **Copy list** to take the planned order anywhere.
- Streaming services don't share audio, so tempo, key and energy are **Claude's estimates** from what it knows about each song (marked with \*, and "guessed" for songs it doesn't recognise). The services also don't let other apps mix their songs, so turn on **Crossfade** in Spotify's or Apple Music's settings for smooth changes.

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
- **Vocals stay apart:** analysis finds where each track has vocals or a lead melody (bar by bar), and the planner avoids two vocals over each other.
- **Five kinds of transition**, picked per pair of tracks:
  - **long blend** (8–32 bars) when both tracks have quiet DJ-style ends: crossfade over the outro and intro
  - **quick blend** (4–8 bars) when either starts or ends at full energy, like most pop and hip-hop: the new track's mids come in gradually
  - **build** into a much more energetic track: the new track comes in thin and filtered with no bass, builds, and drops on the downbeat with a sharp bass swap and crossfader slam
  - **loop out** when the vocals would overlap: the old track loops a bar without vocals while the new one comes in over it
  - **echo out** when nothing else keeps the vocals apart, or the tempos are more than 6% apart (or wander, like live drums): the old track's last beat echoes out and the new one drops in on the bar
  - before giving up on a blend because of vocals, it tries a shorter one, or mixing a phrase earlier or later
- **Sharp bass swap:** the bass (and, when both tracks have vocals in the blend, the mids too) swaps on the exact downbeat rather than over a few seconds, so two basslines never play at once.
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
- **Headphone cueing:** the 🎧 button under each channel fader puts that deck in your headphones, even with its fader down, so you can hear the next track, line it up and pick the moment before the crowd hears it. **CUE/MIX** blends between the cued decks and the main mix, and **LEVEL** sets the headphone volume. **Set up** picks where the headphones are:
  - **Split:** one pair of headphones, with the main mix in the left ear and the cue in the right. Works with any headphones, on a computer or phone; with a splitter cable, the left side can go to the speakers.
  - **Separate output:** headphones on a second sound device, like a USB sound card (Chrome or Edge on a computer).
  - **DJ controller:** controllers with their own sound card (Pioneer DDJ, Numark, Hercules) play the speakers on outputs 1-2 and the headphones on 3-4. Pick the controller as the main output.
  - **Test** plays a beep in the headphones only. The setup is remembered.
- **Keyboard:** Z = cue, X = play for deck 1; N = cue, M = play for deck 2.
- **Quantize (Q):** cue points, hot cues and loops snap to the beat.
- **Hot cues:** four pads per deck. Tap an empty pad to store the spot, tap it again to jump there (on the beat, so a playing deck stays in time). Hold it, shift-click or right-click to clear it. They're saved per track and show as numbered flags on the waveforms.
- **Loops:** LOOP repeats 4 beats from the current beat (shown in green on the waveforms); ½ and ×2 change the size from ¼ to 32 beats, also while it loops.
- **Pads:** the row of four pads under each deck has four modes: **CUE** (hot cues), **STEM** (stems), **FX** (effects) and **SMP** (sampler), all described below.
- **Key lock (KEY):** changing a deck's tempo keeps its pitch, like "master tempo" on a CDJ, so a track sped up 5% to match the other doesn't sound higher. It's on by default. Turn it off for the vinyl sound, where speeding up raises the pitch.

### Record your mix
- **REC** in the top bar records what comes out of the master (after the limiter), with a running timer and file size. Stop it to **Download** the file and **Copy tracklist** (track names with start times, ready for a SoundCloud description).
- **Formats:** **WAV** (full quality, about 10 MB a minute; the best for SoundCloud, and the default on computers) or **Small** (compressed: .m4a on Safari and Chrome where supported, otherwise .webm; about 2 MB a minute; the default on phones).
- **CLIP** saves the last 60 seconds as a WAV at any time, even when not recording. Handy for sending someone a transition that sounded off.
- The page warns you before you close it while recording.

### DJ controller
- **Plug in a MIDI controller** (Pioneer DDJ, Numark, Hercules, Traktor and others) with USB and press **CTRL** in the top bar, then **Connect controller**. Works in Chrome and Edge on a computer, and Chrome on Android. Safari and iPhones don't support MIDI controllers.
- **Learn:** press Learn next to a control (play, cue, sync, key lock, hot cues, loops, echo, headphone cue, jog wheel, tempo fader, trim, EQ, filter, channel faders, crossfader, master, headphone cue/mix and level, Auto, record, clip), then press or move the matching part of the controller. ⇅ reverses a fader or wheel.
- **Jog wheels:** turning one while the deck plays nudges it faster or slower for a moment, to line up the beats by hand; while stopped it moves through the track. Both common ways wheels send their movement are detected by themselves.
- **Mixxx mappings:** [Mixxx](https://mixxx.org), the free DJ app, has mapping files for hundreds of controllers. **Import Mixxx mapping** takes the controls that are mapped directly in one (`.midi.xml`). Many controllers do some controls in Mixxx scripts, which can't be imported: map those with Learn.
- Mappings are saved in the browser for each controller, and it reconnects by itself next time.

### Beat grid editor
- **Fix a track's grid** when the analysis got it wrong: click the BPM on a deck (it says **BPM · GRID**) to open the editor.
- **Tempo:** nudge it by 0.05 BPM, type the exact number, halve or double it, or **TAP** along with the beat and use the tapped tempo.
- **Grid:** shift every beat earlier or later (by 10 ms or 2 ms) until the lines sit on the kicks. **CLICK** plays a metronome on the grid (a higher click on the "1") so you can hear whether it's right.
- **The "1":** **1 is here** puts the first beat of the bar where the deck is now, or move it a beat at a time. **Reset** goes back to the analysis.
- **Saved per track:** an edited BPM is underlined, and the edit is kept when the track is analysed again. Sync, loops, quantize, the section markers and Auto all use the edited grid at once.

### Stems
- **Split a track into vocals, drums, bass and melody:** switch the pads to **STEM** and press **✂ Split into stems**. Each pad then mutes or brings back that part, for acapellas, instrumentals or a drums-only intro.
- **Quick split** runs in your browser (a 3-minute song takes about 8 seconds on a laptop). It separates the parts by how sustained, how low and how central in the stereo field they are, so it's rough: good enough to take the vocals down in a blend, not a clean acapella.
- **High-quality split with [Demucs](https://github.com/facebookresearch/demucs)**, a free AI model for separating songs, if it's installed on the computer that runs the app (see the setup below). It takes longer (often a minute or more per song on a laptop), and the result is saved so each song is only split once.
- **Auto uses stems:** with AUTO on, tracks are split as they load (on computers). When both tracks have vocals in a blend, the incoming track's vocals stay muted until the downbeat where the vocals swap, so two singers never overlap, even in long blends.

### Effects and sampler
- **FX pads:** **ECHO** (a beat-timed echo that keeps ringing after you fade the deck out), **REVERB** (rings on after you stop the deck), **FLANGER** (a sweep over 8 beats) and **GATE** (chops the sound in eighth notes, in time with the track). Tap a pad to turn its effect on or off.
- **SMP pads:** an air horn, a siren, a riser and a laser zap, made by the app (no samples to download). The riser and siren stop on a second tap, and the riser lands on the next bar.
- **Controllers:** all the FX, stem and sampler pads can be mapped with Learn.

### Rate Auto's blends
- **👍 / 👎** shows in the coach banner after each blend Auto does. On 👎, say what was wrong: *Vocals clashed*, *Beats were off*, *Too long*, *Too short* or *Too abrupt*. If you're recording, **Save a clip of it** saves that moment.
- **Auto learns from the ratings:** kinds of transition you keep rating down (build-ups, loop-outs, long blends…) are used only when nothing else fits, *Too long* and *Too short* make blends shorter or longer, and *Vocals clashed* makes it stricter about two vocals overlapping. Recent ratings count more than old ones, and one bad rating doesn't rule anything out.
- **What Auto has learned** is listed under **History**, with a button to reset the ratings.

### Library
- **Add songs** by dragging them in or choosing files (MP3, WAV, M4A/AAC, FLAC, OGG).
- **Automatic analysis** of every track, in a background thread so the page stays responsive:
  - **Tempo (BPM)** and beat positions
  - **Musical key**, shown as a name ("A minor") and as a [Camelot](https://mixedinkey.com/camelot-wheel/) code ("8A"), the system DJs use for harmonic mixing
  - **Energy**, a rough 1–10 guide from loudness and danceability
- **Mix suggestions:** every track is labelled by how well it would mix after the track on the master deck: *Great mix* (compatible key and tempo), *Key match* or *Tempo match*. Clashing tracks are dimmed. Sort by Match to see the best next tracks first.
- **Load** a track with the 1 or 2 button, or double-click it. A playing deck can't be loaded over by accident.
- **Saved library:** tracks and their analysis stay in your browser between visits.
- **Crates:** your own folders of tracks (*Warm-up*, *Peak time*…). **+ New crate** makes one, ▤ on a track puts it in crates, and the chips above the table switch between them. With a crate picked and **Auto picks from this crate** on, the next-track picks, Auto and the set planner use only that crate, until everything in it has played.
- **Set history:** every set you play is saved under **⏱ History**, with the time each track started (a break of over 30 minutes starts a new set) and which of Auto's blends you liked. **Copy tracklist** or **Download .txt** for a SoundCloud or Mixcloud description, or **Save as crate** to play it again.

### On your phone
- **Phone layout:** tabs at the bottom for **Decks**, **Mixer** and **Library** (or the set plan), with the crossfader always in reach above them.
  - **Decks:** both decks side by side, like a controller, so they fit on one screen with the waveforms and the coach. Each has CUE, play, SYNC, Q, KEY and a tempo slider with the tempo change shown next to it.
  - **Mixer:** both channels side by side with big knobs, faders and level meters.
  - **Library:** big Load buttons, and the columns that fit (tempo, key, match).
- **Made for touch:** every button is at least 32 px, knobs turn by dragging up and down, and the page doesn't bounce or reload while you drag.
- **Screen stays on** while music plays.
- **iPhone silent switch:** the app asks to play like a music app, so the silent switch doesn't mute it (Safari 16.4 and later).
- **Add to Home Screen** to open it full screen with its own icon, like an app.

## How it works

- **Decoding:** the browser's Web Audio API decodes each file and converts it to mono 44.1 kHz.
- **Analysis:** [Essentia.js](https://mtg.github.io/essentia.js/), a music analysis library compiled to WebAssembly, finds the tempo and beats (`RhythmExtractor2013`), the key (`KeyExtractor`, electronic/pop profile) and danceability. It runs in a Web Worker.
- **Mixing rules** live in `src/music/camelot.ts`:
  - Two keys are compatible when they're the same, next to each other on the Camelot wheel, or relative major/minor.
  - Two tempos are compatible when one can be adjusted to the other by at most 6%, counting half and double time.
- **Storage:** files and results are saved in IndexedDB, the browser's built-in database.
- **Playback:** each deck plays through the Web Audio API: trim, 3-band EQ, filter, channel fader, crossfader (equal-power curve), master, then a limiter so two loud tracks together don't distort.
- **Key lock:** `src/audio/stretch.ts` is a time-stretcher using WSOLA (waveform-similarity overlap-add). It cuts the track into overlapping 46 ms slices and takes them from the track faster or slower than it writes them out. Each slice is moved by up to 6 ms to where it best continues the previous one, so they join smoothly. At normal speed the audio comes out unchanged. It runs on the audio thread in an AudioWorklet (`src/audio/player.worklet.ts`), and every play, tempo and key lock change is scheduled for an exact sample, so synced decks stay within about a millisecond of each other. It uses about 1% of a laptop CPU core per deck. It has tests for unchanged pitch, speed, drum-hit timing (within 2 ms) and exact playback at normal speed.
- **Vocal detection:** `src/analysis/vocals.ts` separates the sustained, pitched part of the sound from the drums (harmonic/percussive separation by median filtering), then measures how much the 300–3400 Hz harmonic part moves in pitch and level, which singing and lead lines do and pads and bass don't. It gives a 0–1 score four times a second, with tests on a synthetic song with and without a singer.
- **Recording:** `src/audio/tap.worklet.ts` sits on the master output on the audio thread. It always keeps the last 90 seconds (for CLIP) and, while recording WAV, sends the mix to the page a second at a time; `src/audio/recorder.ts` writes the WAV file (`src/audio/wav.ts`) or uses the browser's MediaRecorder for the compressed format.
- **Headphones:** `src/audio/headphones.ts` takes each cued deck after its EQ and filter (before the fader) and blends it with the main mix. It then routes the result: both mixed to mono into the two ears for split, a second audio element on another output device for separate, or a 4-channel output (1-2 speakers, 3-4 headphones) for controllers.
- **Controllers:** `src/midi/mapping.ts` reads MIDI messages, learns and stores mappings, decodes jog wheels and imports Mixxx files (with tests); `src/midi/controller.ts` connects it to Web MIDI and the decks.
- **Song structure:** `src/audio/structure.ts` rates every bar's intensity (loudness plus bass), averages it per 8-bar phrase, labels the quiet and loud parts, and plans the transition: when to start, how many bars to blend (8 to 32, as long as the outro and the next intro allow) and when to swap the bass. `src/audio/coach.ts` turns that into the coach's instructions. Both have tests.
- **Beat-matching:** `src/audio/beats.ts` fits a steady beat grid to the detected beats, then works out the playback rate and the position nudge that put one deck's beats on the other's (with tests).
- **Stems:** `src/audio/stems.ts` does the quick split with harmonic/percussive separation (median filtering on a short-time Fourier transform), then splits the harmonic part by pitch (bass below about 200 Hz) and by stereo position and voice range (vocals). It runs in a Web Worker. The deck plays the track and its stems together from one 8-channel player and mixes them back up, so with every stem on you hear the original exactly. `server/stems.ts` runs Demucs for the high-quality split. Both have tests.
- **Effects:** each deck's chain is trim, EQ, filter, gate, flanger, then the fader, with echo and reverb sends after the effects so they keep ringing when the fader goes down. The gate and flanger follow the deck's beat grid. The sampler sounds (`src/audio/sampler.ts`) are synthesized.
- **Learning from ratings:** `src/library/blendRatings.ts` weighs each rating by how recent it is and turns them into preferences that `src/audio/structure.ts` follows when it plans a transition (with tests).
- **Crates and history:** `src/library/crates.ts` and `src/library/sets.ts`, kept in the browser's local storage (with tests).
- **Waveform colors:** each 10 ms of audio is colored by its zero-crossing rate, a cheap measure of how bright the sound is.

| Path | What it does |
|---|---|
| `src/audio/` | Playback engine: decks, mixer, key lock (time-stretching on the audio thread), beat grid and sync, waveform data, song structure, transition coach and Auto mode |
| `src/analysis/` | Decoding, the analysis worker, and a queue that analyses one track at a time |
| `src/music/camelot.ts` | Key and tempo compatibility (with tests) |
| `src/music/picker.ts` | Scores and ranks the next track (with tests) |
| `src/music/setPlan.ts` | Set plans: the offline planner and following a plan (with tests) |
| `server/plan.ts` | Asks Claude to plan a set (runs on the dev server, served at `/api/plan` by `vite.config.ts`) |
| `src/library/store.ts` | Saving tracks in the browser |
| `src/library/` | Also crates, set history and blend ratings |
| `server/stems.ts` | Runs Demucs for high-quality stems (served at `/api/stems`) |
| `src/components/` | Decks, mixer, knobs, waveforms, coach banner and library table |
| `scripts/make_test_tracks.py` | Generates test songs with a known tempo, key and layout (intro, drop, break, drop, outro) |

## Online demo

The [live demo](https://aadyaac.github.io/AI-DJ-/) is this app on GitHub Pages, published by `.github/workflows/pages.yml` on every push to `main`. It has five demo tracks: original music made for this app by `scripts/make_demo_tracks.py`, with DJ-style intros, drops, breakdowns and outros, two of them with a sung lead. Everything runs in the browser, so it all works there except the parts that need a server with your keys: set planning uses the built-in planner instead of Claude, and Apple Music sign-in is off.

## Run it

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Open the address it prints (http://127.0.0.1:5173). Headphones or speakers recommended.

### On your phone

Your computer runs the app and your phone opens it over Wi-Fi:

```bash
npm run phone
```

1. Connect the phone to the same Wi-Fi as the computer.
2. Open the **Network** address it prints, starting with `https://`, on the phone.
3. The phone warns that the connection isn't private. That's because the app makes its own certificate; it is still encrypted. Continue anyway: on iPhone tap **Show Details**, then **visit this website**; on Android tap **Advanced**, then **Proceed**.
4. To open it like an app, **Add to Home Screen** (iPhone: the Share button; Android: the ⋮ menu).

Why https: phones only allow key lock, keeping the screen on and Spotify sign-in on secure pages. On a plain `http://` address the app still plays, but without key lock (the KEY button is greyed out).

Songs are stored per browser, so add them again on the phone (from Files, or Downloads on Android).

**Only use `npm run phone` on Wi-Fi you trust** (home, not a café): anyone on the same network can open the app, including the set planner, which uses your Claude account. Stop it with Ctrl+C when you're done.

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

### Setting up Spotify (Planner mode)

1. Go to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), create an app, and tick **Web API**.
2. Add the redirect URI `http://127.0.0.1:5173/`. Spotify doesn't accept `localhost`, so open the app at http://127.0.0.1:5173 from now on.
   - For your phone (`npm run phone`), also add the https Network address it prints, such as `https://192.168.1.20:5173/`. Planner mode shows the exact address to add. If your computer's address on the Wi-Fi changes, add the new one.
3. Copy the app's **Client ID** into Planner mode and click **Connect Spotify**. The Client ID isn't a secret, and sign-in uses PKCE, so there's no client secret to keep anywhere.

Apps in Spotify's development mode only work for accounts you add under **User Management** in the dashboard, and Spotify may require the app owner to have Premium.

### Setting up Demucs for high-quality stems (optional)

The quick stems work without this. For much cleaner stems, install Demucs on the computer that runs the app (it needs Python 3):

```bash
pip3 install demucs
```

Then restart `npm run dev`. The first split downloads the model (about 80 MB). The split runs on the app's own server, so it also works when you DJ from your phone. If Demucs is installed in a different Python, start the app with `DEMUCS_PYTHON=/path/to/python3`.

### Setting up Apple Music (optional)

Signing in to Apple Music from a web app needs a MusicKit key from a paid [Apple Developer](https://developer.apple.com) account (Certificates, Identifiers & Profiles › Keys › MusicKit). Download the key file, then start the app with:

```bash
export APPLE_MUSIC_TEAM_ID=your-team-id
export APPLE_MUSIC_KEY_ID=your-key-id
export APPLE_MUSIC_PRIVATE_KEY_PATH=~/keys/AuthKey_XXXXXXXXXX.p8
npm run dev
```

The app's own server signs the developer token, so the key never reaches the browser. Without a key, export playlists from the Music app instead.

## Accuracy

On the generated test songs, tempo is detected to within 0.01 BPM and the key correctly; on real recordings the beat grid sits within about 5 ms of the beats. Analysis takes about 2 seconds per minute of audio. Real songs are harder; like other DJ software, the analyzer sometimes reports the relative major/minor key (for example C major instead of A minor). Those two keys mix well together, so this rarely matters in practice.

## Known limitations

- **Key lock sounds best for small tempo changes.** Up to about ±8% it's hard to hear. Bigger changes can make sustained sounds (pads, vocals) slightly grainy, as in other DJ software's simpler key lock modes.
- **Beat grids assume a steady tempo.** Songs whose tempo wanders (live drums) are spotted and cut over instead of blended, since they can't stay in sync.
- **Finding bar 1 is a best guess** from where chords and bass notes change. On some songs it can be a beat off, which shifts the section markers.
- **Section labels are a guess from loudness and bass,** so a quiet verse can be called a break. The mix-out point is usually still sensible.
- **Vocal detection is a guess too.** Strong lead synths count as vocals, and very quiet vocals under loud drums can be missed.
- **Controllers:** the controller's lights don't follow the app yet, there are no SHIFT layers, and jog wheels nudge and move through the track but don’t scratch.
- **Headphones on a separate output** play a few hundredths of a second behind the speakers (the browser buffers a second output). The split and DJ controller setups have no delay.
- **Quick stems are rough:** reverb and wide synths can end up with the vocals, and a vocal panned to one side ends up with the melody. Use Demucs for clean stems. On the online demo only quick stems are available.
- **Crates, history and ratings are kept in this browser only.** They aren't shared between your computer and your phone.
- **Recording long WAV mixes on a phone** can run out of memory, which is why phones record the compressed format by default.

## Roadmap

1. ~~Music library with tempo, key and energy analysis~~
2. ~~Two decks: play, cue, tempo, sync, EQ, crossfader~~
3. ~~Auto DJ: picks the next track, coaches the transition, or does it for you~~
4. ~~AI set planning: describe the vibe and Claude plans the set, then adapts it mid-set ("the crowd wants more energy")~~
5. ~~Planner mode: plan sets from Spotify or Apple Music playlists and save them back~~
6. ~~Key lock: tempo changes without pitch changes~~
7. ~~Phone app: touch layout, screen stays on, Add to Home Screen~~
8. ~~Smarter transitions: vocal detection, build-ups, loop and echo outs, sharp bass swaps~~
9. ~~Hot cues, loops and echo; record the mix; DJ controller support~~
10. ~~Online demo with demo tracks~~
11. ~~Headphone cueing~~
12. ~~Beat grid editor~~
13. ~~Stems (in the browser, or Demucs)~~
14. ~~FX pads and sampler~~
15. ~~Rate Auto's blends, and Auto learns from them~~
16. ~~Crates and set history~~

**Why only your own files for mixing:** Spotify streams in DJ software like rekordbox through business partnerships. Its public developer tools, and Apple Music's, don't give other apps access to the audio itself, which mixing needs. Planner mode plans sets from those libraries, and the songs play in Spotify or Apple Music.

## License

[AGPL-3.0](LICENSE). This project uses Essentia.js, which is licensed under AGPL-3.0.
