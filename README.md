# MIXintheroom

A djay-style web DJ app that pulls audio from YouTube (via yt-dlp), analyzes it
(BPM / key / beat grid via librosa), and lets you mix, beat-match, loop, hot-cue,
and sample two decks in the browser (Web Audio API).

> Only download and use audio you have the rights to.

## Architecture

- `backend/` — FastAPI service
  - `library.py` — yt-dlp download + ffmpeg conversion to mono 44.1 kHz wav
  - `analysis.py` — BPM, key, beat/bar grid, waveform envelope (librosa)
  - `db.py` — SQLite library index + durable job table (queries by BPM/key)
  - `jobs.py` — single-worker background queue for heavy Demucs runs
  - `metadata.py` — MusicBrainz canonical metadata lookup
  - `recover.py` — replay `sources.tsv` to restore missing audio
  - `main.py` — REST API + serves the built frontend
- `frontend/` — React + Vite, Web Audio API engine (`src/engine.js`)
  - `src/export.js` — in-browser WAV (`wav-encoder`) and MP3 (`@breezystack/lamejs`) export
  - `src/cyber.js` — audio-reactive theme driver (master-bus analyser → CSS vars)
  - `public/fonts/` — self-hosted Chakra Petch + Share Tech Mono
- `library/` — downloaded wav + cached analysis (gitignored); `dj.db` and `sources.tsv` are committed

## Setup

```powershell
# Backend
cd backend
python -m pip install -r requirements.txt --index-url https://download.pytorch.org/whl/cpu

# Frontend
cd ../frontend
npm install
npm run build
```

Requires **Node.js** on PATH (yt-dlp uses it as the JS runtime for YouTube).
ffmpeg is bundled via `imageio-ffmpeg` (pip) — no system install needed.

## Run

```powershell
# One command: rebuild the frontend (optional) and serve at :8765
.\run.ps1 -Build

# Or manually
cd backend
python -m uvicorn main:app --host 127.0.0.1 --port 8765

# Open http://127.0.0.1:8765
```

The single **MIXintheroom** shortcut on the Desktop runs `launch-dj.ps1 -Dev`: it starts the backend hidden if needed, starts the Vite dev server on `:5173` if needed, then opens the app in the default browser. Both servers can be started independently with `launch-dj.ps1` (built app on `:8765`) if you don't want hot reload.

## Test

```powershell
cd backend
python -m unittest discover -s tests -t . -v
```

With the backend running, `cd frontend && npm run smoke` loads a generated test tone onto deck A in headless Chrome and checks play/cue with zero console errors. It removes its own track and session data afterwards.

For frontend hot-reload during development:

```powershell
# Terminal 2
cd frontend
npm run dev      # http://localhost:5173 (proxies /api -> :8765)
```

## Use

1. Click **Enable Audio** (browser autoplay policy).
2. Paste a YouTube URL → **Download**.
3. Click **→ A** or **→ B** to load a track onto a deck.
4. Analyze runs automatically; the waveform shows the beat grid.
5. Mix with the **crossfader**, adjust **tempo** and **3-band EQ**.
6. Click a **hot cue** to set/jump; **Shift+click** to overwrite.
7. **Slice deck** → tap the 8 **pads** to fire samples.
8. Keys: **Space** play/pause active deck, **1**/**2** select active deck.

## Features

- **Two decks** with tempo, 3-band EQ, equal-power crossfader, waveform + beat grid.
- **Hot cues** (8) and a **slice sampler** (8 pads).
- **Key-lock** (pitch-preserving time-stretch via a WSOLA AudioWorklet — waveform-similarity OLA, verified to hold pitch across tempo changes).
- **Harmonic mixing**: Camelot key detection + `is_harmonic` adjacency (shown per deck).
- **Stem separation** (Demucs): acapella + instrumental, with per-stem volume, mute, and solo on a deck. CPU separation of a 10-min track takes ~15-20 min the first time; results are cached.
- **Quantized loops + beat jump** — 1/2/4/8-beat loops snap to the analyzed beat grid; jump ±1 or ±4 beats (a bar) and loops wrap automatically.
- **AutoMix**: checks Camelot compatibility, pitch-syncs both decks to a common BPM (with key-lock so pitch is preserved), then a beat-aligned 8-bar equal-power crossfade.
- **MIDI controller** support (Web MIDI) with a default map; connect from the MIDI panel.
- **LINK EQ + TEMPO** toggle — one EQ/tempo control moves both decks together.
- **SYNC** button — beat-matches the other deck to this deck's BPM (key-lock engaged so pitch is preserved).
- **DUAL PADS** toggle — pad 1–8 fires the matching slice from *both* decks at once for layering.
- **Record mix** — captures the master bus (MediaRecorder) and downloads the set as a `.webm` file.
- **Per-deck FX** — a bipolar FILTER sweep (lowpass ↔ highpass, center = bypass, double-click to reset) and a feedback ECHO send, built from native Web Audio nodes.
- **Butterchurn visuals** — MilkDrop presets rendered in WebGL, reacting to the master mix; toggle and cycle presets from the Visuals panel. Loaded lazily so it costs nothing until enabled.
- **Session persistence**: cues per track, deck assignments, crossfader, and stem selection live in localStorage and are mirrored to SQLite via `/api/session`, so a lost browser profile can be recovered.
- **SQLite library** — metadata is indexed in `library/dj.db`; `/api/tracks?q=&sort=bpm|key|recent` queries by BPM/key. The library panel adds search, sort, and BPM/Camelot badges.
- **Background stem queue** — Demucs runs on a durable single-worker queue (no Redis needed). `POST /api/separate` returns a job; the UI polls `/api/jobs/{id}` and applies the manifest when done.
- **MusicBrainz metadata** — the **MB** button canonicalizes a track's title/artist/album/year from MusicBrainz.
- **Recovery manifest** — `library/sources.tsv` lists every track id, title and saved YouTube URL; it is rewritten after downloads and deletions. Run `cd backend && python recover.py` (add `--force` to re-download existing files) to restore missing audio into the same rows.
- **WAV / MP3 export** — after recording, download the take as WAV (`wav-encoder`, MIT) or MP3 (`@breezystack/lamejs`, LGPL) in addition to WebM.
- **Health pill** — the header shows backend reachability plus Node/ffmpeg availability from `/api/health`.
- **Key-compatibility strip** — shows both decks' Camelot keys and whether the pair is harmonic (using the AutoMix rules).
- **Camelot wheel + next-track suggestions** — the wheel highlights keys compatible with the active deck; click any key to see library tracks ranked by key distance, then BPM closeness, and send one to deck A or B.
- **Neon megacity theme** — cyan/magenta chrome, cut-corner panels, perspective club grid and scanlines. Hues drift slowly while idle; once audio is enabled the master-bus analyser (`src/cyber.js`) drives `--energy`/`--kick`, so glows, borders, the background grid and the header meter pulse with the mix. Respects `prefers-reduced-motion`.

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET  | `/api/health` | status, track count, node/ffmpeg presence |
| GET  | `/api/tracks?q=&sort=` | list/query library (`sort=title\|bpm\|key\|recent`) |
| POST | `/api/download` | `{url}` → download + convert |
| POST | `/api/analyze/{id}` | BPM/key/beats + Camelot (cached, indexed in SQLite) |
| GET  | `/api/waveform/{id}` | peak envelope |
| GET  | `/api/audio/{id}` | stream wav |
| POST | `/api/separate/{id}` | queue Demucs separation → job |
| GET  | `/api/jobs/{job_id}` | poll job status/result |
| GET  | `/api/stems/{id}/{stem}.wav` | stream a stem |
| POST | `/api/enrich/{id}` | MusicBrainz title/artist/album/year lookup |
| DEL  | `/api/tracks/{id}` | remove track + stems + DB row |

## Next steps

- Per-stem key/tempo analysis and acapella sampling
- Velocity-sensitive pad triggering and per-pad volume
- Saved MIDI maps per controller

## OSS tools considered

- **SQLite** — adopted (stdlib `sqlite3`, no dependency) for the library index and job table.
- **RQ/Celery + Redis** — replaced by the durable SQLite single-worker queue in `jobs.py`; no external Redis service is required.
- **MusicBrainz** — adopted for metadata enrichment.
- **lamejs / wav-encoder** — adopted for in-browser MP3/WAV export (`@breezystack/lamejs` is the maintained, bundler-friendly fork).
- **three.js / PixiJS** — skipped: Butterchurn already provides GPU MilkDrop visuals; a second visualizer engine would duplicate code and bundle weight.
- **ffmpeg.wasm** — skipped: ~30 MB WASM plus `SharedArrayBuffer`/COOP-COEP headers for a conversion path that lamejs + wav-encoder already cover.