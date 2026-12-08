# Full Spectrum Audit: dj-youtube (YouTube DJ)

**Date**: 2026-12-08
**Mode**: Repo Health
**Source**: `master` @ `c3c7958`, whole codebase (backend, frontend, scripts, README)
**Lenses Run**: 10/10
**Lenses Skipped**: none. The Backend lens is written for Rust/Tauri; it was applied to the Python/FastAPI backend instead.

**How findings were checked.** Every finding comes from reading the source. Four were additionally reproduced:

- C1 (re-download deletes audio): glob ordering and ffmpeg's same-file refusal were both run locally.
- C3 (key-lock): the worklet was run in Node with a 440 Hz sine at tempo 1.0, 1.2 and 0.8.
- R-BE4 (stem filename matching): checked against the installed `audio-separator` source; the separation itself was not run.
- Nothing was run in a browser. The app was not started, and the test suite was not executed (importing `main` writes to the real database, see C5).

---

## Master Verdict: NEEDS REWORK

Most of the codebase is in good shape: small modules, real tests on the backend, defensive persistence, a recovery manifest. But five defects break things the README presents as working. Re-pasting a URL already in the library deletes that track's audio. Key-lock outputs tremolo at every tempo and about 92% silence above 1.0x, and SYNC and AutoMix both force key-lock on. Analysis never runs automatically on load. The AutoMix button can lock permanently. And the local API accepts requests from any website. All but key-lock are fixes of a few lines; key-lock needs a different design.

## Fix Status (2026-12-08, after the audit)

C1 to C10 are fixed in the working tree (uncommitted). Recommendations R1 to R49 are untouched except where a critical fix covered them: R12 (`res.ok` checks), R16 (`sys.executable`), R17 (download cleanup), and R1 (track end is now detected by the engine).

- Checked: 48 backend tests pass, including two new ones for C1; the patched backend starts and sends no CORS headers; the frontend builds; in the browser, analysis now runs on load, key-lock plays at 1.2x and 0.8x with a loop, and there are no console errors.
- Key-lock audio quality was measured in a Node simulation (pitch, level and tempo correct from 0.5x to 1.5x; exact passthrough at 1.0x). Nobody has listened to it yet.
- Not exercised: a real YouTube download, AutoMix end to end, stem separation, and the keyboard changes (C8, C9) by hand.

## Verdict by Lens

| # | Lens | Verdict | Critical | Recommendations |
|---|------|---------|----------|-----------------|
| 1 | Design Engineer | APPROVE WITH CHANGES | 0 | 5 |
| 2 | UX Engineer | NEEDS REWORK | 4 | 7 |
| 3 | Frontend Engineer | NEEDS REWORK | 4 | 8 |
| 4 | Backend Engineer | NEEDS REWORK | 3 | 8 |
| 5 | Structural Engineer | APPROVE WITH CHANGES | 0 | 5 |
| 6 | Repo Maintainer | APPROVE WITH CHANGES | 1 | 6 |
| 7 | Production Readiness | NEEDS REWORK | 2 | 6 |
| 8 | DX Engineer | APPROVE WITH CHANGES | 1 | 5 |
| 9 | Performance Engineer | APPROVE WITH CHANGES | 0 | 6 |
| 10 | Accessibility Engineer | APPROVE WITH CHANGES | 3 | 6 |

## All Critical Issues (Must Fix)

| # | Issue | Lens(es) | File(s) | Impact | Fix |
|---|-------|----------|---------|--------|-----|
| C1 | Downloading into an id that already has a `.wav` deletes the existing audio. `download()` picks the "downloaded media" with `glob("{id}.*")`, which returns the old `{id}.wav` before the new `{id}.webm`. ffmpeg refuses `wav -> same wav`, then `media.unlink()` removes the original. | Backend, Prod Readiness | `backend/library.py:59-82`, `backend/main.py:76-78`, `backend/recover.py:33` | Pasting a URL that is already in the library, or `recover.py --force`, destroys the track's audio and leaves a stray `.webm`. Reproduced: glob returns `['abc.m4a','abc.wav','abc.webm']`; ffmpeg exits with "Output same as Input". | Download to a temp name (`{id}.dl.%(ext)s`), convert to `{id}.tmp.wav`, then `replace()` onto `{id}.wav` only on success. Never unlink the source of a failed conversion if it is the target. |
| C2 | `CORSMiddleware(allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])` on a localhost API with destructive routes. | Backend, Prod Readiness | `backend/main.py:23-25` | Any web page open in the same browser can call `DELETE /api/tracks/{id}`, wipe `/api/session`, or make the machine download arbitrary URLs via `/api/download`. Track ids are readable from `/api/tracks`. | Delete the middleware. The app is same-origin on :8765 and Vite proxies `/api` in dev, so CORS is not needed. |
| C3 | Key-lock worklet does not time-stretch correctly. It emits only the first 512 samples of each Hann-windowed frame with no overlap-add, and it tries to stretch a real-time stream that arrives at 1x. | Frontend, UX | `frontend/public/keylock-worklet.js:44-107`, `frontend/src/engine.js:147-157` | Simulated with a 440 Hz sine: at tempo 1.0 the output envelope swings 0.008 to 0.477 (tremolo, about 12 dB quieter). At 1.2x, 92% of output samples are exact zeros. At 0.8x the output queue grows without bound. SYNC and AutoMix always enable key-lock (`App.jsx:287`, `automix.js:53`), so the two headline mixing features produce broken audio. README claims this is "verified to hold pitch". | Use a stretcher that owns its input buffer (pass the AudioBuffer channel data to the worklet and let it pull at `tempo`), or adopt SoundTouch/Rubber Band WASM. Until then, make SYNC and AutoMix leave key-lock off. |
| C4 | Automatic analysis on load never runs: `api('/analyze/${id}')` sends GET, the route is POST-only. The 405 is swallowed by `.catch(() => {})`. | Frontend, UX | `frontend/src/App.jsx:441-448`, `backend/main.py:110` | No BPM, key, beat grid, Camelot badge, loop, beat-jump, SYNC or suggestions until the user clicks Analyze by hand. README step 4 says analysis is automatic. | Add `{ method: "POST" }` (or call `analyzeDeck(deckIndex)`), and surface the error. |
| C5 | `AutoMix.start()` is `async`, but `startAutoMix` treats its return value as a boolean. A Promise is always truthy. | Frontend, UX | `frontend/src/App.jsx:570-576`, `frontend/src/automix.js:38-42` | Clicking AUTOMIX with no playing deck sets `autoMixing=true` forever: the button shows "Mixing…" and stays disabled until reload. The intended error message is unreachable. | `const ok = await automixRef.current.start(from, 8)`. |
| C6 | Async results are applied to whatever is on the deck when they return, not to the track they were requested for. | Frontend, UX | `frontend/src/App.jsx:441-466`, `528-551` | Stems take 15+ minutes. If the user loads another track meanwhile, the finished stems of track X replace the audio on a deck showing track Y. Same race for analysis and waveform. | Capture `trackId` before awaiting and bail out if `deck.trackId !== trackId` when the result arrives. |
| C7 | Importing `main` starts the worker thread and runs `requeue_stale_jobs()` against the real `library/dj.db`. | Backend, Repo Maintainer, DX | `backend/main.py:28-29`, `backend/library.py:17`, `backend/tests/test_main.py:10` | Running the test suite writes to the live library database before the tests swap `DB_PATH`, and leaves a daemon thread polling whichever path is current. | Move registration and `jobs.start()` into a FastAPI `lifespan` handler; make paths injectable. |
| C8 | Space is globally captured and `preventDefault`-ed unless the target is an `INPUT`. | Accessibility | `frontend/src/App.jsx:234-249` | With focus on any button or the sort `select`, Space toggles the active deck instead of (or as well as) activating the control. Keyboard users cannot reliably press buttons with Space (WCAG 2.1.1). | Ignore the shortcut when `e.target.closest("button, a, select, textarea, input, [role=button], [role=tab]")`. |
| C9 | Core controls are mouse-only: sampler pads fire on `onMouseDown`, the waveform seeks on `onClick` of a bare canvas, deck activation is a `div onClick`. | Accessibility | `SamplerPanel.jsx:24`, `Waveform.jsx:38-45`, `DeckView.jsx:16-19` | Pads cannot be triggered from the keyboard at all; there is no keyboard seek; the canvas has no role or name (WCAG 2.1.1, 4.1.2). | Pads: add `onKeyDown` for Enter/Space (or use `onPointerDown` plus `onClick` when `e.detail === 0`). Waveform: `role="slider"` with arrow-key seek and `aria-valuetext`. |
| C10 | The Camelot wheel is `role="img"` with 24 focusable `role="button"` children. | Accessibility | `frontend/src/CamelotWheel.jsx:71-75`, `46-58` | `img` makes its children presentational, so assistive tech sees one image while keyboard focus lands on 24 unnamed stops (WCAG 4.1.2). | Use `role="group"` with `aria-label`, and `aria-pressed` on each segment. |

## Cross-Cutting Concerns

| Concern | Flagged By | Root Cause | Unified Fix |
|---------|-----------|------------|-------------|
| Silent failure | UX, Frontend, DX, Prod Readiness, Backend | Six `.catch(() => {})` in `App.jsx`, `except Exception` swallowing in `stems.py:154`, no logging anywhere in the backend. C4 survived because of this. | Route every caught error to the toast (frontend) and to a `logging` logger with a file handler (backend). |
| Engine state lives outside React | Frontend, UX, Design, Accessibility | `Deck` objects are mutated directly and renders are forced with counters (`deckState`, `force`, `data-v`). MIDI changes, FX sliders and track end do not reach the UI. | Give `Deck` a small `subscribe()`/`getSnapshot()` and read it with `useSyncExternalStore`. Fixes stale sliders, the track-end state and the counter hacks together. |
| The README describes a different app | Repo Maintainer, DX, UX, Design | Code moved (RoFormer stems, session API, redownload) and docs and UI copy did not. | One pass: README API table, "Demucs" wording, the "Vocals, drums, bass, other" hint, the key-lock claim, the auto-analyze claim. |
| Same rule, three implementations | Structural, Repo Maintainer | Camelot adjacency lives in `harmonic.py`, `automix.js` and `camelot.js`, with different results for ±2 keys. | Keep one frontend module; drop the unused backend helpers or expose them via the API. |
| Import-time side effects and frozen paths | Backend, Structural, DX, Prod Readiness | `main.py` starts threads on import; `stems.STEMS_DIR` and `library.LIBRARY` are bound at import. | Lifespan startup plus a single `paths` accessor. |
| Runtime data in git | Repo Maintainer, Prod Readiness | `library/dj.db` is a live WAL database that is also committed; `-wal`/`-shm` are not ignored; the repo sits in OneDrive. | Commit only `sources.tsv`; ignore `dj.db*`. |

## All Recommendations

| # | Recommendation | Lens | File(s) | Fix |
|---|---------------|------|---------|-----|
| R1 | Track end is never detected: `playing` stays true, the clock runs past the duration, the 66 ms timer keeps firing. | UX, Frontend, Perf | `engine.js:179-216` | `src.onended` on the first voice: set `playing=false`, `offset=0`, notify the UI. |
| R2 | SYNC ignores the source deck's current tempo. | UX, Frontend | `App.jsx:288` | `to.setRate((from.bpm * from.rate) / to.bpm)`, clamped to the slider range. |
| R3 | AutoMix cues the incoming track at the outgoing track's playhead time, and does not align beat phase. | UX | `automix.js:97-102` | Start the incoming track from its first beat or a cue; align its next beat to the outgoing deck's next beat. |
| R4 | AutoMix cannot be cancelled, and the crossfader fights it. | UX | `automix.js`, `MixerPanel.jsx:101` | Turn the button into "Cancel" while mixing; call `stop()` when the crossfader is moved. |
| R5 | The "Metadata updated" toast is cleared in the same tick. | UX | `App.jsx:618-621` | Remove the trailing `setBusy("")` on the success path. |
| R6 | One shared `busy` string for all operations. | UX, Frontend | `App.jsx` | Keyed busy map, or a small toast queue. |
| R7 | Hot cues cannot be cleared; FX and EQ survive a track change. | UX | `DeckView.jsx:164-169` | Alt-click or a clear mode; reset FX on load. |
| R8 | Clicking a track title loads it onto the active deck even while that deck is playing. | UX | `LibraryPanel.jsx:81` | Refuse or confirm when the target deck is playing. |
| R9 | "Reseparate" returns the cached stems; the label promises a re-run. | UX | `DeckView.jsx:179`, `stems.py:144` | Rename to "Load stems", or add a `force` flag. |
| R10 | FX slider state is local to `DeckView`, which unmounts on the mobile deck switch. The filter stays applied while the slider shows 0. | Design, Frontend | `DeckView.jsx:6`, `App.jsx:783-811` | Lift FX state into `App` (like `eqs`) or read it from the deck. |
| R11 | MIDI gain/EQ changes do not update the on-screen sliders; deck B EQ has no default mapping; learn mode has no UI. | Frontend, DX | `App.jsx:218-232`, `midi.js:84-95` | Update `deckGains`/`eqs` in `handleMidi`; add B mappings; expose learn or delete it. |
| R12 | `Deck.load` and `loadStems` do not check `res.ok`. | Frontend, DX | `engine.js:64-67`, `80-83` | Throw a named error on non-2xx. |
| R13 | Visuals effect depends on `[focusMode]` only and reads `visualOn`. | Frontend | `App.jsx:169-179` | Add `visualOn` to deps. |
| R14 | `suggestions` memo depends on a render counter and a `Set` rebuilt every render. | Frontend | `App.jsx:624-641` | Derive `loadedIds` from state. |
| R15 | Session hydration resurrects deleted entries (`{...remote, ...local}`), and whole-state POSTs can arrive out of order. | Frontend, Backend | `persistence.js:44-59`, `db.py:242-250` | Debounce; send a monotonic version and ignore older writes. |
| R16 | `library.download` runs `"python"`, `stems` runs `sys.executable`. | Backend, DX | `library.py:42` | Use `sys.executable` in both. |
| R17 | Failed or timed-out downloads leave `.part`, media and `.info.json` behind; a later glob can pick them up. | Backend, Prod Readiness | `library.py:50-62` | `try/finally` cleanup of everything matching the temp prefix. |
| R18 | Stem output matching is by substring, and the default model name contains "vocals", so both output files match the `vocals` alias. | Backend | `stems.py:53-95` | Match on the `_(Vocals)_` / `_(Instrumental)_` / `_(Other)_` token, or pass `custom_output_names` to `separate()`. Unverified at runtime. |
| R19 | Re-download overwrites a MusicBrainz-corrected title with the YouTube title. | Backend | `db.py:131-133` | Do not overwrite `title` when `mbid` is set. |
| R20 | `recover.py` passes manifest ids straight into file paths. | Backend | `recover.py:21-33`, `library.py:36-38` | Validate with the same `^[\w-]+$` check as `track_path`. |
| R21 | `find_missing_by_title` adopts any audio-less row with the same title. | Backend | `db.py:161-174`, `main.py:81-87` | Require matching duration (within a few seconds) too. |
| R22 | `list_tracks` silently truncates at 500. | Backend | `db.py:188` | Return a total, or raise the limit. |
| R23 | `/api/session` accepts an unbounded arbitrary dict. | Backend | `main.py:69-71` | Size cap and a key allow-list. |
| R24 | No job timeout or cancel; a hung separation blocks the queue until restart. | Backend, Prod Readiness | `jobs.py:53-67` | Run separation in a subprocess with a timeout; add a cancel endpoint. |
| R25 | Downloads run inside the request for up to 10 minutes while stems use the job queue. | Structural, Prod Readiness | `main.py:74-90` | Make download a job kind. |
| R26 | Camelot rules implemented three times. | Structural | `harmonic.py`, `automix.js:7-16`, `camelot.js` | One frontend module; remove the unused backend `is_harmonic`/`energy_boost` or serve them. |
| R27 | `App.jsx` is 840 lines with about 40 state hooks and 23 props passed to `MixerPanel`. | Structural, Frontend | `App.jsx` | Extract `useAudioEngine`, `useRecorder`, `useLibrary`. |
| R28 | `stems.py` raises `library.DownloadError` for stem lookups; `stems.STEMS_DIR` is frozen at import. | Structural | `stems.py:24-25`, `182-188` | A neutral `NotFound` error; compute paths at call time. |
| R29 | `.gitignore` misses `library/dj.db-wal`, `dj.db-shm`, `.opus`, `.m4a.part` variants and `reviews/`. | Repo Maintainer | `.gitignore` | Add them. |
| R30 | Unused: `flask`, `pydub`, `torchvision` (not imported by this code), `import soundfile as sf`, `Deck.nextBeat`, `Deck.beatPhase`, `MidiManager.learn/clearMap/getMap`, `harmonic.energy_boost`. | Repo Maintainer | `requirements.txt`, `analysis.py:6`, `engine.js:343-354`, `midi.js:74-80` | Remove, after confirming the three packages are not transitive needs of audio-separator. |
| R31 | README is stale: API table lacks `/api/session` and `/api/redownload`; "Demucs" throughout while RoFormer is the default; `sort=duration` undocumented. | Repo Maintainer, DX | `README.md` | Update. |
| R32 | No linter, formatter, frontend tests or CI. | Repo Maintainer | repo root | `ruff` + `eslint` + a GitHub Action running the unittest suite. |
| R33 | `yt-dlp==2026.8.19` is pinned with `--no-update`. YouTube extraction changes often. | Prod Readiness | `requirements.txt`, `library.py:43` | Loosen to `>=`, and show the yt-dlp version in `/api/health`. |
| R34 | The backend has no logging; the launcher redirects stdout/stderr to `%TEMP%` and overwrites them each start. | Prod Readiness, DX | `launch-dj.ps1:27-33` | `logging` with a rotating file under `library/logs/`. |
| R35 | The hidden backend started by the shortcut has no stop command. | DX | `launch-dj.ps1` | Add `-Stop` (kill by port) and document it. |
| R36 | Setup uses `--index-url https://download.pytorch.org/whl/cpu` for the whole requirements file. | DX | `README.md:30`, `requirements.txt:1-2` | Use `--extra-index-url` so non-torch packages come from PyPI. |
| R37 | Toasts show `Error: ...` prefixes and raw yt-dlp stderr tails. | DX, UX | `App.jsx` (all `String(e)`), `library.py:56` | Use `e.message`; map common yt-dlp failures to plain sentences. |
| R38 | `patchState` POSTs the full session on every crossfader `onChange`. | Performance | `App.jsx:251-257`, `persistence.js:36-40` | Debounce the mirror by about 500 ms; keep localStorage immediate. |
| R39 | `Waveform` reallocates the canvas backing store and redraws every bar and every beat line 15 times a second. | Performance | `Waveform.jsx:5-36`, `LiveWave.jsx:9` | Draw the static waveform once to an offscreen canvas; move the playhead as a positioned element with `transform`. |
| R40 | `/api/waveform` decodes and resamples the whole file on every load; no cache. | Performance | `analysis.py:77-88` | Cache the envelope next to the analysis JSON. |
| R41 | MP3 export encodes on the main thread; WAV/MP3 export decodes the whole take into memory. | Performance | `export.js` | Move encoding to a Web Worker. |
| R42 | The worklet allocates a `Float32Array(2048)` per frame and uses a plain array as its sample queue. | Performance | `keylock-worklet.js:66`, `30`, `75` | Superseded by C3; a rewrite should pre-allocate. |
| R43 | Decoded audio is held as 32-bit float at the context rate: roughly 115 MB per 10-minute deck, tripled with stems. | Performance | `engine.js:64-88` | Acceptable for two decks; free `deck.stems` on track change (already done) and document the ceiling. |
| R44 | Text at 9.5 px and 10 px in hints and mixer badges. | Design, Accessibility | `style.css:1156`, `1167`, `1251`, `1276` | Floor at 11 px. |
| R45 | `style.css` has two layers: original rules, then a "layout pass" that redefines 15+ selectors further down. | Design, Repo Maintainer | `style.css:895` onward | Merge each selector into one block. |
| R46 | 35 raw hex values and one-off `hsl(160 ...)`/`hsl(40 ...)` literals beside a token system. | Design | `style.css` | Promote `--danger`, `--ok-line`, `--warn-line`, `--on-accent`. |
| R47 | Toggle buttons do not expose state; errors use `role="status"`; no `<main>`, no section headings. | Accessibility | `DeckView.jsx`, `MixerPanel.jsx`, `ToastStack.jsx`, `App.jsx` | `aria-pressed`; `role="alert"` for errors; `<main>` and `aria-labelledby` on sections. |
| R48 | Deck switcher uses `role="tab"` without `tabpanel` or arrow-key behaviour. | Accessibility | `App.jsx:770-780` | Plain buttons with `aria-pressed`, or complete the tabs pattern. |
| R49 | Delete confirmation is a 4-second relabel to "SURE?" with no announcement. | Accessibility, UX | `LibraryPanel.jsx:29-38` | Announce via a live region; keep the armed state until blur. |

---

# Lens Reports

---

## 1. Design Engineer

**Verdict**: APPROVE WITH CHANGES

### Summary
A single dark "neon megacity" theme built on two hue tokens, self-hosted fonts, cut-corner buttons and audio-reactive chrome. The visual system is coherent and the motion work is careful. The problems are drift between UI copy and behaviour, a few controls whose visible state can disagree with the engine, and stylesheet layering.

### Files Reviewed
| File | Visual Role | Risk |
|------|-------------|------|
| `frontend/src/style.css` (1502 lines) | Whole visual system | Medium |
| `frontend/src/cyber.js` | Audio-reactive opacity/scale driver | Low |
| `frontend/src/components/DeckView.jsx` | Deck surface, transport, EQ, FX, stems | Medium |
| `frontend/src/components/MixerPanel.jsx` | Mixer, meters, record/export | Low |
| `frontend/src/components/LibraryPanel.jsx` | Track list, badges, actions | Low |
| `frontend/src/CamelotWheel.jsx` | SVG key wheel | Low |
| `frontend/src/components/Waveform.jsx` | Canvas waveform (hard-coded colours) | Low |

### Critical Issues (Must Fix)
None from this lens.

### Recommendations
| # | Issue | File(s) | Why | Fix |
|---|-------|---------|-----|-----|
| D1 | FX slider shows 0 while the filter/echo is still applied after a mobile deck switch (R10). | `DeckView.jsx:6`, `App.jsx:783-811` | A control whose position lies is the worst visual-state bug on a mixer. | Lift FX state to `App`. |
| D2 | Stems hint reads "Vocals, drums, bass, other — CPU, slow"; the app produces vocals + instrumental. | `DeckView.jsx:198` | Copy promises four stems. | "Vocals + instrumental — CPU, slow". |
| D3 | 9.5 px and 10 px text (R44). | `style.css:1156,1167,1251,1276` | Below a comfortable reading size on the mono face, and the hints carry real instructions ("Shift-click a pad to overwrite"). | 11 px floor. |
| D4 | Two-layer stylesheet (R45): 15+ selectors defined twice, `.midi-head` three times. | `style.css` | The effective style of `.mixer`, `.stems`, `.hotcues` can only be found by reading both halves. | Merge. |
| D5 | Raw colours outside the token set (R46), including waveform gradient colours hard-coded in JS. | `style.css`, `Waveform.jsx:14-16,23,33` | The hue tokens are the theme's main idea; the canvas ignores them. | Read `--hue-a`/`--hue-b` via `getComputedStyle` once. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | Only `.time` uses `tabular-nums`; add it to tempo, BPM, dB and percentage readouts. | Values jitter horizontally while sliders move. |
| 2 | `recpulse` animates `box-shadow`. | The only non-compositor animation in the file; a pseudo-element with `transform`/`opacity` would match the rest. |
| 3 | The `.deck.empty` state is well designed; the mixer has no equivalent before audio is enabled (disabled sliders only). | Consistency of empty states. |

### Design System Compliance
Tokens exist (`--hue-a`, `--hue-b`, `--bg`, `--panel`, `--line`, `--text`, `--muted`, `--accent`, `--accent2`, `--ok`, `--warn`) and are used 254 times. `border-radius` is consistently 0 with clip-path corners. Fragmentation is limited to 35 hex literals and a few one-off HSL values. There is no `--danger` token although `button.danger` and `.compat.bad` both need one.

### Visual State Coverage
| Component/Element | Hover | Focus | Active | Disabled | Loading | Empty | Error | Dark Mode |
|-------------------|-------|-------|--------|----------|---------|-------|-------|-----------|
| Buttons | Yes | Yes (`:focus-visible`) | Yes | Yes (0.35) | n/a | n/a | n/a | Only theme |
| Range inputs | Partial | Global outline | n/a | Yes (0.3) | n/a | n/a | n/a | Only theme |
| Text inputs / select | n/a | Yes (border + glow, outline removed) | n/a | n/a | n/a | n/a | n/a | Only theme |
| Deck | n/a | **No** (div click target) | `.active` | n/a | Toast only | Yes | Toast only | Only theme |
| Library list | Yes | Yes | n/a | Yes | Toast only | Yes (3-step guide) | Toast only | Only theme |
| Waveform | Cursor only | **No** | n/a | `.empty` | **No** (blank until peaks arrive) | Yes | **No** | Only theme |
| Camelot wheel | Yes | Yes (stroke) | `.active`/`.current` | n/a | n/a | "NO DECK" | n/a | Only theme |
| Sampler pads | Yes | Yes | Yes | Yes | n/a | Disabled pads | n/a | Only theme |
| Toasts | n/a | Yes | n/a | n/a | Pulse | n/a | Yes | Only theme |

### Verdict Details
- Design Token Fidelity: CONCERNS (minor literals, no danger token)
- Visual State Coverage: CONCERNS (waveform loading, FX state truthfulness)
- Dark Mode Parity: PASS (single dark theme by design, `color-scheme: dark` set)
- Animation Quality: PASS (transform/opacity only except `recpulse`; reduced-motion handled in CSS and in `cyber.js`)
- Visual Consistency: CONCERNS (two-layer stylesheet)

---

## 2. UX Engineer

**Verdict**: NEEDS REWORK

### Summary
The first-run path is clear and the recovery story (missing-audio banner, RE-DL, sources manifest) is unusually thoughtful. But the main mixing journey breaks at three points the user cannot diagnose: analysis does not start, SYNC/AutoMix degrade the audio, and AutoMix can lock its own button.

### User Journey Map
| Step | Trigger -> Feedback | Status |
|------|---------------------|--------|
| 1. Open app | Library loads immediately; health pill shows backend state | OK |
| 2. Enable Audio | Button becomes "Audio live"; load buttons explain themselves if audio is off | OK |
| 3. Paste URL -> Download | "Downloading from YouTube…" toast, no progress, up to 10 min, no cancel | WARN |
| 3b. Paste a URL already in the library | Existing audio is deleted, error toast (C1) | FAIL |
| 4. Load to deck | "Loading…" toast, waveform appears | OK |
| 5. Analysis | Never starts; deck says "No analysis yet" with no hint why (C4) | FAIL |
| 6. Click Analyze | BPM/key appear; no spinner while librosa runs (tens of seconds) | WARN |
| 7. Loop / beat jump | Enabled after analysis, quantized | OK |
| 8. SYNC | Toast says synced; audio becomes tremolo or mostly silent (C3); wrong ratio if source tempo is not 1.0 (R2) | FAIL |
| 9. AutoMix | Same key-lock problem; incoming track starts at an arbitrary position (R3); cannot cancel (R4); can lock forever (C5) | FAIL |
| 10. Track ends | Play button still says PAUSE, clock keeps counting (R1) | FAIL |
| 11. Separate stems | Honest status text ("can take a few minutes"), polls every 2 s | OK |
| 11b. Load another track while waiting | Stems of the old track land on the new one (C6) | FAIL |
| 12. Record -> export | REC timer, WAV/MP3/WebM/Discard afterwards | OK |
| 13. Delete track | Two-click confirm with 4 s timeout; permanent, but recoverable via RE-DL if a URL is saved | OK |
| 14. Reload page | Deck assignments, cues, crossfader restored | OK |

### Critical Issues (Must Fix)
| # | Issue | Step in Journey | Impact on User | Fix |
|---|-------|----------------|----------------|-----|
| U1 | Auto-analysis never runs (C4). | 5 | Most deck controls stay disabled with no explanation. | POST, and show failure. |
| U2 | SYNC and AutoMix force a broken key-lock (C3). | 8, 9 | The app sounds broken exactly when the user tries to mix. | See C3. |
| U3 | AutoMix button locks on a failed start (C5). | 9 | Feature unusable until reload; no message. | `await` the result. |
| U4 | Stems/analysis applied to the wrong track (C6). | 11b | The deck title and the audio disagree. | Guard by track id. |

### Recommendations
| # | Issue | Impact | Fix |
|---|-------|--------|-----|
| 1 | Track end not handled (R1). | UI says playing when silent. | `onended`. |
| 2 | SYNC ratio ignores source tempo (R2). | Decks drift after a "successful" sync. | Include `from.rate`. |
| 3 | AutoMix cue point and cancel (R3, R4). | Unpredictable transitions that cannot be aborted. | See R3/R4. |
| 4 | Success toast for MusicBrainz never shows (R5); one `busy` slot (R6). | Feedback lost or overwritten. | See R5/R6. |
| 5 | Clicking a title replaces the active deck even while it is playing (R8). | A stray click kills the live track. | Guard. |
| 6 | No analysis progress indicator. | First analysis takes long enough to look hung. | Per-deck "Analyzing…" state. |
| 7 | "Reseparate" does nothing new (R9); hot cues cannot be cleared (R7). | Labels promise actions that do not exist. | Rename; add clear. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | Download progress (yt-dlp `--progress-template`) via the job queue. | The longest wait has the least feedback. |
| 2 | Show which deck SYNC changed on that deck, not only in a toast. | The toast is far from the tempo slider that moved. |
| 3 | The recovery banner's "FOCUS URL" could list the affected titles. | The user must scan the list for "no audio" badges. |

### Interaction Consistency Check
- Load-to-deck exists three ways (title click -> active deck, TO A, TO B) with different safety: only the buttons are explicit.
- Double-click resets FX sliders but not tempo, EQ or channel sliders.
- Delete uses an inline two-step confirm; Discard (recording) has none.
- Stem "solo" buttons and stem sliders both drive the same gains; touching a slider silently clears the solo highlight (`activeStem = null`), which is reasonable but unexplained.

### Verdict Details
- Discoverability: PASS
- Flow Completeness: CONCERNS (steps 5, 8, 9, 10)
- Error Recovery: CONCERNS (AutoMix lock, no cancel on long operations)
- Feedback & Status: CONCERNS (silent catches, lost toast)
- Consistency: CONCERNS

---

## 3. Frontend Engineer

**Verdict**: NEEDS REWORK

### Summary
React 18 + Vite, plain JavaScript, no state library. The audio engine is a set of mutable classes held in refs, and React is told to re-render with counters. The component split is sensible. The correctness problems are in the async edges and in the worklet.

### Files Reviewed
| File | Frontend Role | Risk |
|------|--------------|------|
| `src/App.jsx` | All state, all handlers, layout | High |
| `src/engine.js` | Deck transport, EQ, FX, stems, loops | High |
| `public/keylock-worklet.js` | Time-stretch | High |
| `src/automix.js` | Timed crossfade | Medium |
| `src/persistence.js` | localStorage + server mirror | Medium |
| `src/midi.js` | Web MIDI mapping | Low |
| `src/export.js`, `src/visuals.js`, `src/cyber.js`, `src/camelot.js` | Export, visuals, theme driver, suggestions | Low |
| `src/components/*` | Presentational panels | Low |

### Critical Issues (Must Fix)
| # | Issue | File(s) | Why It Breaks | Code Fix |
|---|-------|---------|---------------|----------|
| F1 | GET to a POST-only route (C4). | `App.jsx:441` | 405, swallowed. | `api(\`/analyze/${track.id}\`, { method: "POST" })` |
| F2 | Async `start()` used as a boolean (C5). | `App.jsx:573-575` | Promise is truthy. | `const ok = await automixRef.current.start(from, 8);` |
| F3 | No identity check after awaits (C6). | `App.jsx:441-466`, `536-547` | The closure holds `deck`, not the track; the deck may have been reloaded. | `if (deck.trackId !== track.id) return;` before applying. |
| F4 | Worklet output is not overlap-added and cannot stretch a 1x live input (C3). | `keylock-worklet.js:66-76`, `engine.js:147-157` | Measured: envelope 0.008-0.477 at tempo 1.0; 92% zero samples at 1.2x; unbounded queue at 0.8x. | Buffer-owning stretcher; see C3. |

### Recommendations
| # | Issue | File(s) | Why | Fix |
|---|-------|---------|-----|-----|
| 1 | No `onended` (R1). | `engine.js` | `position()` is computed from the clock and has no upper bound. | Handle end of buffer. |
| 2 | `handleMidi` is captured once inside `initAudio`. It works today because it only touches refs and setters, but it cannot see `linked`, and it does not update `deckGains`/`eqs` (R11). | `App.jsx:212-232` | Sliders disagree with the audio. | Update state in the handler; keep it ref-based. |
| 3 | `setRate` tears down and rebuilds every voice on each slider tick. | `engine.js:232-239` | Audible clicks while dragging tempo; with stems, three sources restart per tick. | Without key-lock, set `playbackRate` live and re-anchor `startedAt`/`offset`. |
| 4 | `Deck.load` replaces `buffer` while old sources keep playing; `App` then calls `seek(0)`, which happens to restart them. | `engine.js:64-74`, `App.jsx:422-427` | Correct by accident. | `pause()` inside `load()`. |
| 5 | Effect deps (R13); memo keyed on a counter (R14). | `App.jsx:169-179`, `638-641` | Stale closures waiting to happen. | See R13/R14. |
| 6 | `fetch` results unchecked in the engine (R12). | `engine.js` | A 404 becomes "Unable to decode audio data". | Check `res.ok`. |
| 7 | `waitForJob` loops forever with no abort. | `App.jsx:59-67` | A deleted job or backend restart leaves a polling loop per attempt. | AbortSignal plus a 404 exit. |
| 8 | `setEQ(band, db)` does `this[band].gain.value = db` with `band` from MIDI action names. | `engine.js:316`, `App.jsx:228` | Constrained by a regex and an allow-list today; fragile if either loosens. | Explicit map of bands. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | `<span className="version" data-v={deckState} />` exists only to consume the counter. | Remove once the engine is subscribable. |
| 2 | Add PropTypes or migrate to TypeScript. | 20-prop components with no checking. |
| 3 | `key={i}` for decks is fine; `React.StrictMode` is not enabled in `main.jsx`. | StrictMode would have exposed effect-cleanup issues early. |

### Render Path Analysis
- `App` owns about 40 `useState` hooks. Any change (toast text, health ping every 15 s, `recSecs` every 500 ms while recording, crossfader drag) re-renders `App`, both `DeckView`s, `MixerPanel`, `LibraryPanel` (full track list), `HarmonicPanel` (24 SVG segments) and `SamplerPanel`. Nothing is memoized. With a library in the low hundreds this is fine; it will be felt at the 500-row cap.
- While a deck plays, `LiveWave` re-renders itself at 15 Hz and redraws the whole canvas (R39). That is isolated from `App`, which is good.
- `cyber.js` writes element styles directly at 20 Hz, outside React. Good.
- Engine mutations (`deck.playing`, `deck.rate`, `deck.loop`, `deck.keyLock`) reach the screen only when the caller remembers `rerender()` or `setDeckState`. MIDI play does (`setDeckState`); AutoMix pausing the outgoing deck does not until `onDone` sets other state.

### Type Safety Assessment
No TypeScript, no PropTypes, no runtime validation of API responses. The backend returns loosely shaped dicts (`result` on jobs is JSON-decoded "if possible"). The practical gaps: `track.bpm` may be `null`, `t.size` is used as a truthiness flag for "has audio", `hotCues` keys are numbers in memory and strings after a JSON round trip (works because of object-key coercion).

### Verdict Details
- Component Architecture: CONCERNS (god component)
- State Management: CONCERNS (engine outside React)
- Type Safety: CONCERNS (none)
- Rendering Performance: PASS at current scale
- Bundle Impact: PASS (butterchurn, lamejs and export are lazy-imported)

---

## 4. Backend Engineer

**Verdict**: NEEDS REWORK

### Summary
Seven small Python modules: FastAPI routes, SQLite index, yt-dlp/ffmpeg download, librosa analysis, stem separation, MusicBrainz lookup, and a durable single-worker job queue. SQL is parameterized, sort keys are allow-listed, `track_path` blocks traversal, the manifest write is atomic, the job claim uses `BEGIN IMMEDIATE`. The failures are in the download file handling and the service boundary.

### Files Reviewed
| File | Backend Role | Risk |
|------|-------------|------|
| `backend/main.py` | Routes, CORS, static mount, startup | High |
| `backend/library.py` | Download, convert, file ops | High |
| `backend/stems.py` | Separation, stem files | Medium |
| `backend/db.py` | SQLite schema, queries, migration, session | Medium |
| `backend/jobs.py` | Worker thread | Medium |
| `backend/recover.py` | Manifest replay CLI | Medium |
| `backend/analysis.py`, `metadata.py`, `harmonic.py` | Analysis, lookup, key math | Low |

### Critical Issues (Must Fix)
| # | Issue | File(s) | Failure Mode | Code Fix |
|---|-------|---------|-------------|----------|
| B1 | Download into an existing id deletes the existing wav (C1). | `library.py:59-82` | `glob` picks `{id}.wav`; ffmpeg refuses in-place; `media.unlink()` deletes it. Reached from `/api/download` with a known URL and from `recover.py --force`. | Temp names + `replace()` on success. |
| B2 | Open CORS (C2). | `main.py:23-25` | Cross-site requests can delete tracks, overwrite the session, start downloads. | Remove the middleware. |
| B3 | Import-time side effects (C7). | `main.py:28-29`, `library.py:17` | Tests and any tooling that imports `main` touch the live DB and start a thread. | `lifespan`. |

### Recommendations
| # | Issue | File(s) | Why | Fix |
|---|-------|---------|-----|-----|
| 1 | `"python"` vs `sys.executable` (R16). | `library.py:42` | With a venv, downloads may run a different interpreter than the server. | `sys.executable`. |
| 2 | No cleanup on download failure (R17). | `library.py:50-62` | Partial files accumulate and can be picked up by the next glob. | `finally`. |
| 3 | Stem matching by substring (R18). | `stems.py:83-95` | `audio-separator` names outputs `{base}_({stem})_{model}`; the default model is `vocals_mel_band_roformer`, so `"vocals"` is in both names. If the non-vocal file is listed first, it is written as `vocals.wav`, the second lookup hits the now-deleted file, the exception is swallowed (`stems.py:154`), and Demucs silently re-does the whole job. | Match the parenthesised stem token. |
| 4 | `except Exception` around the primary separator records the error only if Demucs also fails. | `stems.py:150-165` | A permanent misconfiguration doubles every separation with no trace. | Log it. |
| 5 | Title overwritten on re-download (R19); adoption by title only (R21). | `db.py`, `main.py` | Metadata regressions and wrong-row adoption. | See R19/R21. |
| 6 | Manifest ids unvalidated (R20). | `recover.py` | `../x` in a TSV row becomes a path. | Validate. |
| 7 | Session endpoint unbounded (R23); 500-row cap (R22). | `main.py`, `db.py` | Silent limits. | See R22/R23. |
| 8 | No job timeout (R24); `handler(job["track_id"])` runs in the only worker thread. | `jobs.py` | One hang stops all separation. | Subprocess with timeout. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | `LIKE` wildcards in `q` are not escaped. | `%` in a search matches everything; harmless. |
| 2 | `warnings.filterwarnings("ignore")` at import in `analysis.py` is process-wide. | Hides deprecation warnings from every library. |
| 3 | `_migrate()` assigns `meta = {}` twice and imports `harmonic` inside a loop. | Tidy. |
| 4 | `PRAGMA journal_mode=WAL` is executed on every connection. | Persistent setting; once is enough. |
| 5 | `re.match(r"^[\w-]+$", ...)` accepts a trailing newline; use `fullmatch`. | Hardening. |

### Error Path Analysis
- **Download**: yt-dlp non-zero -> `DownloadError(stderr[-500:])` -> 400 -> toast `Error: <raw stderr tail>`. Timeout -> "Download timed out". Conversion failure -> `DownloadError(ffmpeg stderr)`, source file already deleted.
- **Analyze**: missing file -> 404; librosa exception -> 500 "Analysis failed: …"; frontend auto path discards it (C4), manual path shows it.
- **Separate**: handler exception -> `finish_job(..., "error", error=str(e))` -> polled by the UI -> toast. First-stage errors are hidden unless the fallback also fails.
- **Enrich**: any exception -> 503 with a clear message; no match -> 404. Good.
- **Session**: `json.loads` failures per key are skipped silently; acceptable.
- **Worker**: any handler exception is caught; an exception inside `db.claim_next_job()` itself (e.g. locked DB beyond 30 s) is not, and would kill the thread until the next `enqueue` restarts it.
- **Everywhere**: nothing is logged.

### Resource Lifecycle Audit
| Resource | Allocated In | Cleaned Up In | Error Path Cleanup | Risk |
|----------|-------------|---------------|-------------------|------|
| SQLite connections | `db.connect()` / `_connect()` | `finally: close()` | Yes | Low |
| yt-dlp subprocess | `library.download` | `subprocess.run` with 600 s timeout | Process yes, files no | Medium |
| Downloaded media + `.info.json` | `library.download` | Unlinked on success | **No** | Medium |
| ffmpeg subprocess | `library.download`, `stems._to_mono_wav` | 300 s timeout | Yes | Low |
| Demucs subprocess | `stems._separate_with_demucs` | 7200 s timeout; intermediates removed | Intermediates left on failure | Low |
| RoFormer model in memory | `Separator.load_model` per job | Garbage collection | n/a | Low (reloaded every job) |
| Worker thread | `jobs._ensure_worker` | Daemon; never joined | Restarted on next enqueue | Low |
| Stem directory | `_stems_dir` (created before work starts) | `delete_stems` on track delete | Empty/partial dir remains on failure | Low |

### Verdict Details
- Error Handling: CONCERNS (swallowed primary error, no logging)
- Concurrency Safety: PASS (single worker, atomic claim; concurrent downloads of one URL can race)
- Resource Management: CONCERNS (download temp files)
- IPC Correctness: CONCERNS (analyze method mismatch with the client; README API table incomplete)
- File System Safety: CONCERNS (B1; unvalidated manifest ids)

---

## 5. Structural Engineer

**Verdict**: APPROVE WITH CHANGES

### Summary
Two layers with a narrow HTTP seam. The backend modules have clear single jobs. The frontend keeps the audio engine free of React. Structure problems are concentrated in three places: `App.jsx`, duplicated domain rules, and module-level state on the backend.

### Files Reviewed
| File | Structural Role | Layer | Risk |
|------|----------------|-------|------|
| `backend/main.py` | Composition root + routes | API | Medium |
| `backend/library.py` | File store; thin pass-through to `db` | Domain | Low |
| `backend/db.py` | Tracks, jobs and session in one module | Storage | Low |
| `backend/stems.py` | Depends on `library` for paths and its error type | Domain | Medium |
| `frontend/src/App.jsx` | State, orchestration, layout | UI | High |
| `frontend/src/engine.js` | Audio graph | Engine | Low |
| `frontend/src/automix.js`, `camelot.js` | Two copies of harmonic rules | Domain | Medium |

### Critical Issues (Must Fix)
None from this lens.

### Recommendations
| # | Issue | Why | Fix |
|---|-------|-----|-----|
| 1 | Camelot rules in three places (R26). `automix.isHarmonic` treats ±2 as a clash; `camelot.keyMatchScore` scores ±2 as an "energy boost" suggestion. The mixer strip and the suggestion list can disagree about the same pair. | One requirement, three edit sites. | Single `camelot.js`; `automix.js` imports from it. |
| 2 | `App.jsx` god component (R27). | Every feature edit touches one 840-line file; C4, C5 and C6 are all in it. | Hooks per concern. |
| 3 | Paths frozen at import (R28). `stems.STEMS_DIR = library.LIBRARY / "stems"` is computed once, so tests that swap `library.LIBRARY` must mock `stems` separately (`test_main.py:91`). | Hidden coupling between test setup and module load order. | Functions that compute paths from one source. |
| 4 | Two execution models for long work (R25): stems on the job queue, downloads inline. | The queue exists and is durable; the longest network operation does not use it. | `jobs.register("download", ...)`. |
| 5 | `library.py` forwards six functions to `db.py` unchanged, while `main.py` also calls `db` directly (`find_by_source_url`, `write_source_manifest`, `get_session`). | The facade is not a boundary. | Either route everything through `library`, or drop the pass-throughs. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | Split `db.py` into tracks / jobs / session sections or files. | 400 lines, three concerns. |
| 2 | `/keylock-worklet.js` is loaded by absolute path from `public/`. | Works with the current mount; breaks if the app is ever served under a sub-path. |
| 3 | `API = "/api"` in `App.jsx` and literal `"/api/session"` in `persistence.js`, `/api/audio` in `downloadLocal`. | One constant. |

### Dependency Map
```
frontend
  main.jsx -> App.jsx
                |-- engine.js (Deck, playSlice)      <- no React, no fetch wrapper
                |-- automix.js (isHarmonic copy #2)  -> engine Deck instances
                |-- camelot.js (rules copy #3)       <- CamelotWheel.jsx
                |-- midi.js, visuals.js (lazy butterchurn), cyber.js, export.js (lazy)
                |-- persistence.js  --HTTP-->  /api/session
                `-- components/* (props only)
                        |
                      HTTP /api
                        v
backend
  main.py  -> library.py -> db.py
     |          ^            ^
     |          |            |
     |-> stems.py (uses library.LIBRARY, library.DownloadError)
     |-> jobs.py -----------> db.py
     |-> analysis.py, metadata.py
     `-> harmonic.py (rules copy #1; only to_camelot is used at runtime)
  recover.py -> library.py, db.py
```
No cycles. The concerning arrows are `stems -> library` (error type and frozen path) and the three copies of the harmonic rules.

### Boundary Crossing Analysis
| Crossing | From -> To | Clean? | Notes |
|----------|-----------|--------|-------|
| UI -> API | `App.jsx` `api()` -> FastAPI | Mostly | One method mismatch (C4); no shared schema. |
| Engine -> API | `Deck.load(url)` fetches audio itself | Acceptable | Bypasses `api()` so errors are unchecked (R12). |
| Persistence -> API | `persistence.js` -> `/api/session` | Clean | Whole-state replace semantics on both sides. |
| API -> storage | `main.py` -> `library` and `db` | Leaky | Both are called directly. |
| Worker -> handlers | `jobs._handlers` registry | Clean | Good seam for adding job kinds. |
| Backend -> CLI tools | `subprocess` to yt-dlp, ffmpeg, demucs | Clean | Interpreter choice inconsistent (R16). |

### Verdict Details
- Dependency Direction: PASS
- Module Coupling: CONCERNS (`stems` -> `library`, import-time state)
- Cohesion: CONCERNS (`App.jsx`, `db.py`)
- Layer Boundaries: PASS
- Change Propagation: CONCERNS (harmonic rules)

---

## 6. Repo Maintainer

**Verdict**: APPROVE WITH CHANGES

### Summary
57 tracked files, 20 commits, consistent naming, a backend test suite of about 50 cases, and a README that explains decisions. Health issues: runtime data in version control, documentation drift, some dead weight, and no automated checks.

### Files Reviewed
| File | Convention Status | Risk |
|------|------------------|------|
| `.gitignore` | Incomplete for SQLite sidecars | Medium |
| `library/dj.db` (tracked) | Live database in git; 7 commits touch it; pack is 17.95 MiB | Medium |
| `backend/requirements.txt` | Pinned; three packages not imported by this code | Low |
| `README.md` | Detailed, partly stale | Medium |
| `backend/tests/*` | unittest, temp-dir isolation, but `main` import has side effects | Medium |
| `frontend/package.json` | No lint, no test script beyond `smoke` | Low |
| `frontend/src/CamelotWheel.jsx` | Component outside `components/` | Low |

### Critical Issues (Must Fix)
| # | Issue | File(s) | Convention Violated | Fix |
|---|-------|---------|-------------------|-----|
| M1 | Test run mutates the developer's real database (C7). | `backend/main.py`, `backend/tests/test_main.py` | Tests must be hermetic. | Lifespan startup; fixtures set paths before import-time work. |

### Recommendations
| # | Issue | Why | Fix |
|---|-------|-----|-----|
| 1 | `library/dj.db` is tracked and is the running WAL database (the working tree was dirty with it at audit time). `dj.db-wal`/`dj.db-shm` are not ignored (R29). | Every session dirties the tree; binary diffs grow the pack; a stray `git add -A` during a run commits sidecar files. | Track `sources.tsv` only. If the DB must be versioned, commit a `sqlite3 .dump` instead. |
| 2 | Dead code and unused dependencies (R30). | Install size (torchvision alone is large) and reader confusion. | Remove after checking transitive needs. |
| 3 | README drift (R31), plus stale docstrings: `jobs.py:3` and `main.py:153` say Demucs. | The README is the only documentation. | Update. |
| 4 | No lint/format/CI (R32). | C4 and C5 are the kind of defect `eslint` (`no-floating-promises`-style rules) or one integration test catches. | Add minimal tooling. |
| 5 | No frontend tests; `npm run smoke` needs a running backend and headless Chrome and does not exercise analyze. | The broken path (C4) is outside the smoke test. | Add analyze to the smoke script; unit-test `camelot.js`, `persistence.js`, `automix.isHarmonic`. |
| 6 | Two-layer `style.css` (R45). | Maintenance cost. | Merge. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | Add a LICENSE (the README notes lamejs is LGPL). | Clarifies terms if the repo is ever shared. |
| 2 | Move `CamelotWheel.jsx` into `components/`. | It is the only component at `src/` root. |
| 3 | `.impeccable/` is ignored but `reviews/` is not; decide whether audit output is tracked. | This report lives there. |
| 4 | `README` test command uses `-t .`; note it must run from `backend/`. | Module imports are bare (`import db`). |

### Convention Compliance Checklist
| Convention | Status | Notes |
|-----------|--------|-------|
| File placement | Mostly | `CamelotWheel.jsx` at `src/` root |
| Naming conventions | PASS | snake_case Python, PascalCase components, camelCase modules |
| Barrel exports | n/a | Not used; direct imports throughout |
| Import ordering | PASS | Consistent by hand |
| Type imports separated | n/a | No TypeScript |
| Path aliases used | n/a | Relative imports, shallow tree |
| No dead code left | CONCERNS | See R30 |
| Structured logging | FAIL | No logging at all in the backend; no `console` use in the frontend |
| No lint suppressions | PASS | One `# noqa: F401` for an availability probe, justified |
| CLAUDE.md present | No | None in the repo |

### Reuse Opportunities
- `automix.isHarmonic` duplicates `camelot.keyMatchScore >= 44`.
- `App.downloadBlob` and the inline anchor code in `downloadLocal` do the same thing.
- `library.FFMPEG` and `stems.FFMPEG` each resolve the binary; `stems._to_mono_wav` and the conversion in `library.download` are the same ffmpeg call.
- The loop-wrap arithmetic appears three times in `engine.js` (`position`, `seek`, `beatJump`).

### Verdict Details
- File Organization: PASS
- Naming Consistency: PASS
- Import Hygiene: PASS
- Code Reuse: CONCERNS
- Lint Compliance: CONCERNS (no linter configured)

---

## 7. Production Readiness

**Verdict**: NEEDS REWORK

### Summary
"Production" here is one Windows machine, a desktop shortcut and a browser tab. The relevant risks are data loss, dependence on fast-moving external tools, and being able to tell what went wrong afterwards. The recovery manifest and metadata-only track handling are strong. One data-loss path and an open local API keep this from passing.

### Files Reviewed
| File | Production Role | Risk |
|------|----------------|------|
| `backend/library.py` | Only writer of audio files | High |
| `backend/main.py` | Network boundary | High |
| `backend/db.py` | Durable state, schema migration | Medium |
| `backend/jobs.py` | Crash recovery for long jobs | Low |
| `launch-dj.ps1`, `run.ps1` | Process start | Medium |
| `backend/requirements.txt` | External tool versions | Medium |

### Critical Issues (Must Fix)
| # | Issue | File(s) | Production Failure Mode | Fix |
|---|-------|---------|------------------------|-----|
| P1 | Re-download destroys existing audio (C1). | `library.py` | A user action that looks safe ("add this URL again") removes a file; cues survive, audio does not. Recoverable only if the URL still resolves. | Temp + rename. |
| P2 | Any origin can drive the API (C2). | `main.py` | Library deletion or forced downloads from an unrelated browser tab. | Remove CORS. |

### Recommendations
| # | Issue | Why | Fix |
|---|-------|-----|-----|
| 1 | yt-dlp pinned and `--no-update` (R33). The pin is `2026.8.19`; today is 2026-12-08. | Download is the entry point of the app and breaks when YouTube changes. | Loosen the pin; surface the version. |
| 2 | No logs (R34). | A failed overnight separation leaves only a truncated error string in the jobs table. | File logging. |
| 3 | Partial files after failures (R17). | Disk fills with orphan media; next glob may pick the wrong file. | Cleanup. |
| 4 | Job hang blocks the queue (R24). | Requires noticing and restarting a hidden process. | Timeout. |
| 5 | The project lives under `OneDrive\Desktop`. A WAL-mode SQLite database and multi-hundred-MB wavs/stems/models sit in a synced folder. | Sync clients can lock or duplicate `-wal`/`-shm` files mid-write and will upload every download and model. | Move `library/` outside OneDrive (env var for the path), or exclude it from sync. |
| 6 | `--host 127.0.0.1` is correct, but nothing checks the `Host`/`Origin` header. | After removing CORS, DNS-rebinding remains a theoretical route. | Optional: reject requests whose `Host` is not `127.0.0.1:port`/`localhost:port`. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | `launch-dj.ps1` opens the browser even if the health check never succeeded. | Show a message box pointing at the log instead. |
| 2 | `ErrorActionPreference = "SilentlyContinue"` in the launcher. | Hides a missing `python`/`npm`. |
| 3 | `/api/health` could report free disk space and yt-dlp/audio-separator availability. | The pill already exists. |

### Failure Mode Analysis
| Scenario | What Fails | User Impact | Recovery | Handled? |
|----------|-----------|-------------|----------|----------|
| Backend restarts mid-separation | Job left `running` | Job re-queued on start | Automatic | Yes |
| Backend offline | All `/api` calls | Pill shows offline; library reloads when back | Automatic | Yes |
| Audio file deleted from disk | `track_path` raises | "no audio" badge, RE-DL button, banner | One click if URL saved | Yes |
| Browser profile lost | localStorage gone | Cues/decks restored from `/api/session` | Automatic | Yes |
| Same URL downloaded again | Existing wav unlinked | Track becomes "no audio" | RE-DL repeats the same failure until fixed | **No** (C1) |
| yt-dlp outdated | Download returns 400 | Raw stderr in a toast | Manual `pip install -U yt-dlp` | Partly |
| Download times out (10 min) | Partial files remain | "Download timed out" | Manual cleanup | **No** |
| Disk full during convert | ffmpeg fails; source already deleted | Error toast | Re-download | Partly |
| Separation hangs | Worker blocked | "Separating…" forever | Restart hidden process | **No** |
| DB schema from an older version | `_ensure_columns` adds `source_url` | None | Automatic | Yes (for that one column) |
| Malicious page in another tab | CORS allows it | Tracks deleted / session wiped | `recover.py` if URLs saved | **No** (C2) |
| MusicBrainz down | 503 with a clear message | Toast | Retry | Yes |

### Environment Checklist
| Concern | Dev | Prod | Gap? |
|---------|-----|------|------|
| File paths | Relative to repo | Same repo, same paths | No |
| Network | Vite :5173 proxying `/api` | FastAPI :8765 serving `dist` | No (CORS not needed in either) |
| Permissions | User profile | Same | OneDrive sync interference |
| Config | `STEM_MODEL` env var | Not set by the launcher | Default only via shortcut |
| Build output | Vite dev | `frontend/dist`, built on first launch if missing | Stale `dist` is never rebuilt by `launch-dj.ps1` |
| Interpreter | `python` on PATH | Same, and `sys.executable` for demucs | Mismatch possible (R16) |

### Verdict Details
- E2E Flow: CONCERNS
- Error Recovery: CONCERNS
- Data Integrity: CONCERNS (C1; manifest write itself is atomic)
- Environment Parity: PASS
- Observability: CONCERNS (none)

---

## 8. DX Engineer

**Verdict**: APPROVE WITH CHANGES

### Summary
Two audiences: the person running the app and the person changing it. Setup is short and the launcher scripts are considerate (health-poll before opening the browser, `-Build`, `-Port`). The rough edges are error text, a test suite that is not safe to run, and a background process with no off switch.

### Files Reviewed
| File | DX Role | Risk |
|------|---------|------|
| `README.md` | Setup, run, test, API reference | Medium |
| `run.ps1`, `launch-dj.ps1` | Start scripts | Medium |
| `backend/recover.py` | Only CLI | Low |
| `frontend/scripts/smoke.mjs` | End-to-end check | Low |
| `frontend/src/App.jsx` | Error text shown to the user | Medium |

### Critical Issues (Must Fix)
| # | Issue | Impact on Developer | Fix |
|---|-------|-------------------|-----|
| X1 | `python -m unittest discover` imports `main`, which starts the job worker and rewrites job status in the real database (C7). | The documented test command has side effects on personal data. | Lifespan startup. |

### Recommendations
| # | Issue | Why | Fix |
|---|-------|-----|-----|
| 1 | Hidden backend with no stop (R35). | After a code change the old server keeps serving; the only fix is Task Manager. | `launch-dj.ps1 -Stop`, `-Restart`. |
| 2 | `--index-url` for all requirements (R36). | fastapi, librosa, yt-dlp etc. are not hosted on the PyTorch index; the documented command can fail or resolve unexpected builds. | `--extra-index-url`. |
| 3 | Error text (R37). | See the table below. | Wrap with the action and a next step. |
| 4 | Shortcuts: Space, 1, 2 and Esc exist; they are listed in the README but nowhere in the UI. No shortcuts for cue, sync, loop, crossfader. | A DJ tool is driven by hands on keys. | A "?" overlay and a few more bindings. |
| 5 | MIDI: fixed default map, learn mode implemented but not reachable; map not persisted (README lists it under next steps). | A controller that does not match the default map cannot be used. | Minimal learn UI; store the map in session state. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | `recover.py --dry-run`. | Shows what would be downloaded before a long run. |
| 2 | `STEM_MODEL` is read at import; document that the backend must be restarted, and echo the active model in `/api/health`. | Otherwise it is unclear which model produced a cached stem. |
| 3 | `run.ps1` warns when `dist` is missing but starts anyway. | Offer to build. |
| 4 | Print the log file paths from `launch-dj.ps1` on failure. | They are in `%TEMP%` and undocumented. |

### Error Message Audit
| Error Scenario | Current Message | What Developer Needs | Suggested Message |
|---------------|----------------|---------------------|-------------------|
| Download fails | `Error: <last 500 chars of yt-dlp stderr>` | What failed and whether it is their URL or the tool | "Download failed: YouTube refused the request. yt-dlp may be out of date (installed 2026.8.19)." plus details on expand |
| Bad URL | `Error: URL must start with http(s)://` | Fine apart from the prefix | "Paste a full link starting with https://" |
| Track audio 404 on load | `Error: EncodingError: Unable to decode audio data` | That the file is missing | "Audio file for <title> is missing on the server. Use RE-DL." |
| Auto-analysis fails | Nothing | That it failed | "Analysis failed for <title>: <reason>. Click Analyze to retry." |
| AutoMix preconditions | Nothing (button locks) | The existing message, shown | "AutoMix needs a playing deck and a loaded other deck." |
| Stem job fails twice | `Error: audio-separator failed (...); demucs also failed (...)` | Good content | Keep; drop the prefix |
| MusicBrainz unreachable | "MusicBrainz is busy or unreachable (…). Try again in a minute." | Good | Keep |
| Backend down | Pill: "backend offline" | How to start it | Tooltip: "Run launch-dj.ps1 or the desktop shortcut" |

### Developer Journey
- **First use**: clone, two install commands, `run.ps1 -Build`. Friction: the pip index flag; a multi-GB torch install with no warning in the README; Node required at runtime for yt-dlp.
- **Daily use**: desktop shortcut runs dev mode (Vite + hidden backend). Friction: backend code changes are not picked up (no `--reload`, no stop command).
- **Power use**: `STEM_MODEL`, `recover.py`, `/api/tracks?sort=`. Friction: no way to re-run separation with a different model without deleting the stem folder by hand.

### Verdict Details
- Error Quality: CONCERNS
- Defaults & Config: PASS
- Keyboard Experience: CONCERNS
- Discoverability: PASS
- Workflow Integration: CONCERNS (tests, process control)

---

## 9. Performance Engineer

**Verdict**: APPROVE WITH CHANGES

### Summary
The author has already done real performance work: the theme driver writes element styles at 20 Hz instead of CSS variables on the root, pauses when the tab is hidden, and the heavy libraries are lazy. What remains is chatter on the session endpoint, canvas work per frame, and repeated server-side decoding.

### Files Reviewed
| File | Performance Role | Risk |
|------|-----------------|------|
| `frontend/src/persistence.js` | Network write per state patch | Medium |
| `frontend/src/components/Waveform.jsx`, `LiveWave.jsx` | 15 Hz canvas redraw per playing deck | Medium |
| `frontend/public/keylock-worklet.js` | Audio-thread allocation | Medium |
| `frontend/src/engine.js` | Decoded buffers, voice rebuilds | Medium |
| `frontend/src/export.js` | Main-thread encode | Medium |
| `backend/analysis.py` | Full-file decode per waveform request | Medium |
| `backend/db.py` | Connection per call, `stat` per row | Low |
| `frontend/src/cyber.js` | 20 Hz analyser read | Low |

### Critical Issues (Must Fix)
None from this lens. (C3 is a correctness failure with a performance component: unbounded queue growth below 1.0x.)

### Recommendations
| # | Issue | File(s) | Why | Fix |
|---|-------|---------|-----|-----|
| 1 | Session POST per crossfader event (R38). Each one is `DELETE FROM session` plus re-insert of every key, on a new connection. | `App.jsx:256`, `persistence.js`, `db.py:242-250` | A slow drag is dozens of requests per second; with MIDI CC it is more. Responses can also land out of order. | Debounce the mirror; `keepalive` flush on `pagehide`. |
| 2 | Canvas reallocated every tick (R39): assigning `c.width`/`c.height` clears and reallocates the backing store; then 400 bars plus every beat line (about 1,200 for a 10-minute track at 120 BPM) are filled. | `Waveform.jsx:9-28` | Roughly 24,000 `fillRect` calls per second per playing deck for a picture that changes only at the playhead. | Static layer once; playhead as a transformed element. |
| 3 | Waveform endpoint uncached (R40). `librosa.load(sr=8000)` decodes and resamples the full wav each time a track is loaded, and runs a Python-level loop over buckets. | `analysis.py:77-88` | Seconds of CPU per load, repeated on every page reload that restores decks. | Cache; compute with `soundfile` blocks or `np.maximum.reduceat`. |
| 4 | Tempo slider rebuilds voices per tick (Frontend rec. 3). | `engine.js:232-239` | Node churn and clicks. | Live `playbackRate`. |
| 5 | Export on the main thread (R41). | `export.js:36-58` | A one-hour take is about 150,000 encode blocks with the UI frozen, after decoding ~1.3 GB of float samples (stereo, 48 kHz). | Worker; warn on long takes. |
| 6 | `_as_track` calls `stat()` per row on every list; `App` refetches the full list after each download/delete. | `db.py:117-122` | Fine at hundreds of rows on local disk; slower on a synced folder. | Cache size in the DB at download time. |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | Health ping every 15 s runs `shutil.which("node")` and a `COUNT(*)`. | Cache `which` at startup. |
| 2 | `Separator.load_model` per job. | Keep the model warm between consecutive jobs. |
| 3 | The fixed `scanlines 0.27s linear infinite` overlay animates a full-viewport layer continuously. | Cheap (transform), but it keeps the compositor awake when idle. |
| 4 | `recBlob` holds the last take in memory until discarded. | Document or cap. |

### Resource Budget
| Resource | Current | After Fixes | Concern? |
|----------|---------|-------------|----------|
| Network calls per crossfader drag | One POST per input event | One per pause in movement | Yes |
| Network calls while idle | 1 health ping / 15 s | Same | No |
| Polling during separation | 1 request / 2 s per waiting deck | Same | No |
| Timers while playing | 66 ms per playing deck, 20 Hz rAF theme, 50 ms during AutoMix | Same minus canvas cost | Minor |
| Memory per loaded deck | ~115 MB per 10 min at 48 kHz mono float; about 3x with stems | Same | Watch on long sets |
| Memory growth per hour | Bounded, except the worklet queue below 1.0x (C3) and the retained recording blob | Bounded | Yes until C3 |
| Startup | Tracks + health + session fetch; fonts self-hosted | Same | No |
| Bundle | Core app small; butterchurn/presets/lamejs/export split out | Same | No |

### Hot Path Analysis
- **Audio thread**: with key-lock on, `_produceFrame` runs a 513-candidate cross-correlation over 1,536 samples (about 790k multiply-adds) per 512 output samples, per voice, and allocates a 2,048-sample array each time. With stems that is two or three voices. This is heavy for an AudioWorklet and allocation there risks GC glitches.
- **Main thread, playing**: `LiveWave` tick -> `Waveform` effect -> full redraw (rec. 2).
- **Main thread, dragging a slider**: `App` re-render (all panels) + engine call; crossfader adds a POST (rec. 1); tempo adds voice rebuild (rec. 4).
- **Backend, track load**: audio stream (FileResponse) + analyze (cached JSON) + waveform (uncached decode, rec. 3).

### Verdict Details
- Memory Management: CONCERNS (large decoded buffers; C3 queue)
- IPC Efficiency: CONCERNS (session mirror)
- I/O Patterns: CONCERNS (waveform decode)
- Startup Impact: PASS
- Long-Session Stability: CONCERNS (track-end timer never stops, R1)

---

## 10. Accessibility Engineer

**Verdict**: APPROVE WITH CHANGES

### Summary
Better than most hobby audio tools: native buttons and range inputs, labels wrapping sliders, `aria-label`s on per-track actions, a global `:focus-visible` ring, `lang="en"`, decorative layers marked `aria-hidden`, and reduced-motion handled in both CSS and JS. The gaps are a global key handler that interferes with native controls and three custom widgets with no keyboard or semantics.

### Files Reviewed
| File | A11y Role | Risk |
|------|----------|------|
| `frontend/src/App.jsx` | Global shortcuts, page structure, deck switcher | High |
| `frontend/src/components/SamplerPanel.jsx` | Pads | High |
| `frontend/src/components/Waveform.jsx` | Seek surface | High |
| `frontend/src/CamelotWheel.jsx` | SVG button grid | High |
| `frontend/src/components/DeckView.jsx` | Deck activation, toggles | Medium |
| `frontend/src/components/ToastStack.jsx` | Live region | Medium |
| `frontend/src/components/LibraryPanel.jsx` | List, confirm-delete | Low |
| `frontend/src/style.css` | Focus, contrast, motion | Low |

### Critical Issues (Must Fix)
| # | Issue | WCAG Criterion | File(s) | Impact | Fix |
|---|-------|---------------|---------|--------|-----|
| A1 | Global Space handler (C8). | 2.1.1 Keyboard, 2.1.4 Character Key Shortcuts | `App.jsx:234-249` | Space on a focused button or select triggers deck play/pause; the native action is suppressed or doubled depending on the browser. Single-key `1`/`2` shortcuts also fire inside the sort `select` and cannot be turned off. | Skip when the target is interactive; offer a toggle for single-key shortcuts. |
| A2 | Mouse-only pads and waveform; deck activation on a `div` (C9). | 2.1.1, 4.1.2 | `SamplerPanel.jsx:24`, `Waveform.jsx:38-45`, `DeckView.jsx:16-19` | Sampler unusable by keyboard; no keyboard seek; canvas unnamed. (Deck activation has `1`/`2` as an alternative.) | See C9. |
| A3 | `role="img"` wrapping focusable buttons (C10). | 4.1.2 Name, Role, Value | `CamelotWheel.jsx` | 24 tab stops that a screen reader does not expose. | `role="group"`. |

### Recommendations
| # | Issue | WCAG Criterion | Fix |
|---|-------|---------------|-----|
| 1 | Toggles (KEY LOCK, LINK EQ + TEMPO, DUAL PADS, FOCUS MODE, loop lengths, stem solo, REC) show state by a CSS class only (R47). | 4.1.2 | `aria-pressed`. |
| 2 | Errors are announced politely with `role="status"`; the toast container unmounts when empty, so the live region is created at the same time as its first message and may not be announced (R47). | 4.1.3 Status Messages | Keep the region mounted; `role="alert"` for errors. |
| 3 | No `<main>`; one `h1`; sections titled with `<strong>` (R47). | 1.3.1, 2.4.1 | Landmarks and `h2`s. |
| 4 | Incomplete tabs pattern on the deck switcher (R48). | 4.1.2 | Buttons with `aria-pressed`. |
| 5 | 9.5-10 px text (R44); disabled controls at 0.3-0.35 opacity are the default state of most of the page before "Enable Audio". | 1.4.4 (resize is fine), readability | Raise sizes; consider 0.5 opacity. |
| 6 | Delete confirm times out after 4 s and is conveyed by a label change only (R49). FILTER/ECHO reset is double-click only. | 2.2.1 Timing, 2.1.1 | Announce; add a keyboard reset (e.g. Home key or a reset button). |

### Nice-to-Haves
| # | Suggestion | Rationale |
|---|------------|-----------|
| 1 | Range inputs: add `aria-valuetext` ("+3 dB", "1.05×", "LP 40%"). | Raw numbers like `0.37` are announced otherwise. |
| 2 | Track title is a `span role="button"`. | A real `<button>` gets Space/Enter and focus for free. |
| 3 | Skip link to the decks. | The library list (five buttons per track) precedes the decks in tab order. |
| 4 | Hot cue buttons announce "Hot cue 3" but not whether it is set or its time. | Add to the label. |
| 5 | The `h1` glitch animation flashes at well under 3 Hz and is disabled under reduced motion. | No action; noted as checked. |

### Keyboard Navigation Walkthrough
| Step | Action | Expected Focus | Expected Announcement | Handled? |
|------|--------|---------------|----------------------|----------|
| 1 | Tab from page top | Enable Audio | "Enable Audio, button" | Yes |
| 2 | Enter | Stays | "Audio live" (not announced: plain span) | Partly |
| 3 | Tab to URL field, paste, Enter | URL input | "YouTube URL, edit" | Yes |
| 4 | Wait for download | n/a | Toast via `role="status"` | Partly (region mounts with content) |
| 5 | Tab through library | Title, TO A, TO B, DL, MB, DEL per track | Per-track `aria-label`s | Yes (long tab sequence) |
| 6 | Space on "TO A" | TO A | Should activate | **No** once audio is live (A1) |
| 7 | Enter on "TO A" | TO A | Activates; "Loading…" toast | Yes |
| 8 | Tab to PLAY, Enter | PLAY | Label changes to PAUSE | Yes |
| 9 | Seek | Waveform | n/a | **No** (A2) |
| 10 | Adjust tempo/EQ with arrows | Sliders | Value announced as raw number | Partly |
| 11 | Tab to Camelot wheel | 24 segments | "Mix in 8B" visible to sighted keyboard users only | **No** for AT (A3) |
| 12 | Trigger a sampler pad | Pad button | "Play slice 1, button" | **No** (A2) |
| 13 | Esc | n/a | Exits focus mode | Yes |

### ARIA Checklist
| Element | Role | Label | States | Keyboard | Notes |
|---------|------|-------|--------|----------|-------|
| Transport buttons | button | Text | None (`aria-pressed` missing on KEY LOCK) | Enter; Space broken (A1) | |
| Tempo / EQ / FX / level sliders | slider (native) | Wrapping `<label>` | Native value | Arrows | No `aria-valuetext` |
| Stem level sliders | slider (native) | `aria-label` | Native | Arrows | Good |
| Hot cues | button | `aria-label` | Set/unset not exposed | Enter | Shift-click overwrite has no keyboard path other than Shift+Enter (works) |
| Sampler pads | button | `aria-label` | Disabled | **None** | `onMouseDown` only |
| Waveform | none (canvas) | None | None | **None** | |
| Camelot segments | button inside img | `aria-label` + `<title>` | None | Enter/Space handler present | Hidden by parent `role="img"` |
| Deck switcher | tab / tablist | `aria-label` on list | `aria-selected` | Tab only | No tabpanel, no arrows |
| Track title | button (span) | Text | n/a | Enter/Space handler | Use `<button>` |
| Delete | button | Dynamic `aria-label` | Armed state via label | Enter | 4 s timeout |
| Toasts | status | Text | `aria-live="polite"` | Dismiss button labelled | Errors should be alerts |
| Recovery banner | status | Text | n/a | Button | Good |
| Visuals canvas | none | `aria-label` | n/a | n/a | Decorative; could be `aria-hidden` |
| Haze / grid layers | n/a | `aria-hidden` | n/a | n/a | Good |

### Verdict Details
- Screen Reader Compatibility: CONCERNS
- Keyboard Navigation: CONCERNS
- Focus Management: PASS (no modals; focus mode does not move focus)
- Color Contrast: PASS for body and muted text on the panel backgrounds by inspection of the tokens (`#e8f4ff` and `#8b9cc2` on `#0a0e1a`); not measured with a tool; disabled states are intentionally low
- Motion Sensitivity: PASS
