import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { Deck, playSlice } from "./engine.js";
import { AutoMix, isHarmonic } from "./automix.js";
import { MidiManager, DEFAULT_MAP } from "./midi.js";
import { loadState, patchState } from "./persistence.js";
import { Visuals } from "./visuals.js";
import { startCyberTheme } from "./cyber.js";
import CamelotWheel from "./CamelotWheel.jsx";
import { suggestTracks } from "./camelot.js";

const API = "/api";

const fmtSize = (bytes) => {
  if (!bytes) return "";
  if (bytes > 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

// Safe stand-in for a deck before the AudioContext exists. The deck pane is
// rendered immediately, so every method it can call must be present.
const EMPTY_DECK = {
  buffer: null,
  playing: false,
  duration: 0,
  rate: 1,
  bpm: 0,
  beats: [],
  loop: null,
  activeStem: null,
  keyLock: false,
  position: () => 0,
  seek() {},
  toggle() {},
  play() {},
  pause() {},
  setLoop() { return null; },
  clearLoop() {},
  beatJump() {},
  async setKeyLock() {},
  async setStem() {},
  setStemVolume() {},
  async loadStems() { return []; },
};


async function api(path, opts) {
  const res = await fetch(API + path, opts);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
  return res.json();
}

// Poll a background job until it finishes; report intermediate status.
async function waitForJob(jobId, onStatus) {
  for (;;) {
    const job = await api(`/jobs/${jobId}`);
    if (onStatus) onStatus(job);
    if (job.status === "done") return job.result;
    if (job.status === "error") throw new Error(job.error || "Job failed");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

function Waveform({ peaks, position, duration, beats, onSeek }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !peaks?.length) return;
    const ctx = c.getContext("2d");
    const w = (c.width = c.clientWidth * 2);
    const h = (c.height = c.clientHeight * 2);
    ctx.clearRect(0, 0, w, h);
    const bw = w / peaks.length;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(0, 240, 255, 0.75)");
    grad.addColorStop(0.5, "rgba(120, 90, 255, 0.55)");
    grad.addColorStop(1, "rgba(255, 45, 149, 0.7)");
    ctx.fillStyle = grad;
    peaks.forEach((p, i) => {
      const bh = p * h * 0.9;
      ctx.fillRect(i * bw, (h - bh) / 2, bw * 0.8, bh);
    });
    if (beats?.length && duration) {
      ctx.fillStyle = "rgba(255, 45, 149, 0.22)";
      beats.forEach((b) => {
        const x = (b / duration) * w;
        ctx.fillRect(x, 0, 1.5, h);
      });
    }
    if (duration) {
      const x = (position / duration) * w;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x - 1, 0, 2.5, h);
      ctx.fillStyle = "rgba(255, 45, 149, 0.8)";
      ctx.fillRect(x + 1.5, 0, 3, h);
    }
  }, [peaks, position, duration, beats]);
  return (
    <canvas
      ref={ref}
      className="waveform"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(((e.clientX - r.left) / r.width) * duration);
      }}
    />
  );
}

function LiveWave({ deck, peaks, duration, beats, onSeek, children }) {
  const [, tick] = useState(0);
  // Poll only while audio is actually moving. A paused deck costs nothing.
  useEffect(() => {
    if (!deck.playing) return;
    const id = setInterval(() => tick((x) => x + 1), 66);
    return () => clearInterval(id);
  }, [deck.playing]);
  const pos = deck.position();
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return (
    <>
      <div className="wave-wrap">
        <Waveform peaks={peaks} position={pos} duration={duration} beats={beats} onSeek={onSeek} />
        {children}
      </div>
      <div className="time">{fmt(pos)} / {fmt(duration)}</div>
    </>
  );
}

function DeckView({ index, deck, analysis, waveform, active, onActivate, onAnalyze, onSync, hotCues, setHotCues, onSeparate, separating, stemNames, stemMix, onStem, onStemVolume, eq, onEq, onRate, autoMixTo }) {
  const [, force] = useState((x) => x + 1);
  const [fx, setFx] = useState({ filter: 0, echo: 0 });
  const dur = deck.duration || analysis?.duration || 1;

  const rerender = () => force((x) => x + 1);

  const camelot = analysis?.camelot;
  const hasTrack = !!deck.buffer;
  const db = (v) => `${v > 0 ? "+" : ""}${v}`;

  return (
    <div
      className={`deck ${index === 0 ? "deck-a" : "deck-b"} ${active ? "active" : ""} ${hasTrack ? "" : "empty"}`}
      onClick={onActivate}
    >
      <div className="deck-head">
        <span className="deck-id">{index === 0 ? "A" : "B"}</span>
        <strong title={deck.title || undefined}>{deck.title || `Deck ${index === 0 ? "A" : "B"}`}</strong>
        <span className="meta">
          {analysis ? `${Math.round(analysis.bpm ?? 0)} BPM · ${analysis.key}` : hasTrack ? "No analysis yet" : "Empty"}
          {camelot && <b className="camelot"> · {camelot}</b>}
        </span>
        <button className="deck-analyze" onClick={onAnalyze} disabled={!hasTrack}>Analyze</button>
      </div>
      {autoMixTo === index && (
        <div className="automix-cue">AUTOMIX → deck {index === 0 ? "B" : "A"}</div>
      )}
      <LiveWave
        deck={deck}
        peaks={waveform}
        duration={dur}
        beats={analysis?.beats}
        onSeek={(s) => { deck.seek(s); rerender(); }}
      >
        {!hasTrack && (
          <div className="deck-empty">
            <span>No track loaded</span>
            <em>Choose a track from the library above</em>
          </div>
        )}
      </LiveWave>
      <div className="transport">
        <div className="transport-buttons">
          <button
            className={`play ${deck.playing ? "on" : ""}`}
            disabled={!hasTrack}
            onClick={() => { deck.toggle(); rerender(); }}
            title="Play or pause"
          >
            {deck.playing ? "PAUSE" : "PLAY"}
          </button>
          <button disabled={!hasTrack} onClick={() => { deck.seek(0); rerender(); }} title="Return to start">CUE</button>
          <button onClick={() => onSync(index)} disabled={!hasTrack || !deck.bpm}>SYNC</button>
          <button
            className={deck.keyLock ? "on" : ""}
            onClick={async () => { await deck.setKeyLock(!deck.keyLock); rerender(); }}
            disabled={!hasTrack}
            title="Key-lock: keep pitch steady when changing tempo"
          >KEY LOCK</button>
        </div>
        <label className="tempo">
          <span>TEMPO <b>{deck.rate.toFixed(2)}×</b></span>
          <input
            type="range" min="0.5" max="1.5" step="0.01" value={deck.rate}
            disabled={!hasTrack}
            onChange={(e) => { onRate(parseFloat(e.target.value)); rerender(); }}
          />
        </label>
      </div>
      <div className="control-group">
        <span className="group-label">EQ</span>
        <div className="eq">
          {["low", "mid", "high"].map((b) => (
            <label key={b}>
              <span>{b.toUpperCase()}</span>
              <input
                type="range" min="-24" max="24" step="1" value={eq[b]}
                disabled={!hasTrack}
                onChange={(e) => onEq(b, parseInt(e.target.value))}
              />
              <b>{db(eq[b])} dB</b>
            </label>
          ))}
        </div>
      </div>
      <div className="control-group">
        <span className="group-label">FX</span>
        <div className="fx">
          <label>
            <span>FILTER <b>{fx.filter === 0 ? "BYPASS" : `${fx.filter > 0 ? "HP" : "LP"} ${Math.abs(Math.round(fx.filter * 100))}%`}</b></span>
            <input
              type="range" min="-1" max="1" step="0.01" value={fx.filter}
              disabled={!hasTrack}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                setFx((f) => ({ ...f, filter: v }));
                deck.setFilter?.(v);
              }}
              onDoubleClick={() => { setFx((f) => ({ ...f, filter: 0 })); deck.setFilter?.(0); }}
              title="Lowpass left, highpass right, center = bypass (double-click to reset)"
            />
          </label>
          <label>
            <span>ECHO <b>{Math.round(fx.echo * 100)}%</b></span>
            <input
              type="range" min="0" max="1" step="0.01" value={fx.echo}
              disabled={!hasTrack}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                setFx((f) => ({ ...f, echo: v }));
                deck.setEcho?.(v);
              }}
              onDoubleClick={() => { setFx((f) => ({ ...f, echo: 0 })); deck.setEcho?.(0); }}
              title="Delay send with feedback (double-click to reset)"
            />
          </label>
        </div>
      </div>
      <div className="loop-row">
        <div className="loop-group">
          <span className="group-label">LOOP</span>
          <div className="segmented">
            {[1, 2, 4, 8].map((b) => (
              <button
                key={b}
                className={deck.loop?.beats === b ? "on" : ""}
                disabled={!deck.bpm}
                onClick={() => { deck.setLoop(b); rerender(); }}
                title={`${b}-beat loop, snapped to the beat grid`}
              >{b}</button>
            ))}
            <button className="exit" disabled={!deck.loop} onClick={() => { deck.clearLoop(); rerender(); }}>EXIT</button>
          </div>
        </div>
        <div className="loop-group">
          <span className="group-label">BEAT JUMP</span>
          <div className="segmented">
            {[-4, -1, 1, 4].map((b) => (
              <button
                key={b}
                disabled={!deck.bpm}
                onClick={() => { deck.beatJump(b); rerender(); }}
                title={`${b > 0 ? "Forward" : "Back"} ${Math.abs(b)} beat${Math.abs(b) === 1 ? "" : "s"}`}
              >{b > 0 ? `+${b}` : b}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="group-head">
        <span className="group-label">HOT CUES</span>
        <span className="hint">Shift-click a pad to overwrite</span>
      </div>
      <div className="hotcues">
        {Array.from({ length: 8 }, (_, i) => (
          <button
            key={i}
            disabled={!hasTrack}
            className={hotCues[i] != null ? "set" : ""}
            onClick={(e) => {
              const next = { ...hotCues };
              if (e.shiftKey) { next[i] = deck.position(); }
              else if (next[i] != null) { deck.seek(next[i]); }
              else { next[i] = deck.position(); }
              setHotCues(next); rerender();
            }}
          >
            {i + 1}{hotCues[i] != null ? ` ${hotCues[i].toFixed(1)}` : ""}
          </button>
        ))}
      </div>
      <div className="stems">
        <span className="group-label">STEMS</span>
        <button onClick={() => onSeparate(index)} disabled={!hasTrack || separating}>
          {separating ? "Separating…" : stemNames.length ? "Reseparate" : "Separate stems"}
        </button>
        {stemNames.length > 0 ? (
          <div className="stem-pads">
            <button
              className={!deck.activeStem ? "on" : ""}
              onClick={() => { deck.setStem(null); onStem(null); rerender(); }}
              title="Hear all stems"
            >Full</button>
            {stemNames.map((s) => (
              <button
                key={s}
                className={deck.activeStem === s ? "on" : ""}
                onClick={async () => { await deck.setStem(s); onStem(s); rerender(); }}
                title={`Solo ${s}`}
              >{s}</button>
            ))}
          </div>
        ) : (
          <span className="hint">Vocals, drums, bass, other — CPU, slow</span>
        )}
      </div>

      {stemNames.length > 0 && (
        <div className="stem-mixer">
          {stemNames.map((name) => {
            const value = stemMix?.[name] ?? 1;
            return (
              <div className="stem-row" key={name}>
                <span className="stem-name">{name}</span>
                <input
                  type="range" min="0" max="1" step="0.01" value={value}
                  aria-label={`${name} level`}
                  onChange={(e) => { onStemVolume(name, parseFloat(e.target.value)); rerender(); }}
                />
                <span className="stem-val">{Math.round(value * 100)}</span>
                <button
                  className={value === 0 ? "on" : ""}
                  onClick={() => { onStemVolume(name, value === 0 ? 1 : 0); rerender(); }}
                  title={value === 0 ? "Unmute this stem" : "Mute this stem"}
                >{value === 0 ? "MUTED" : "MUTE"}</button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const ctxRef = useRef(null);
  const masterRef = useRef(null);
  const decksRef = useRef(null);
  const gainsRef = useRef(null);
  const samplerRef = useRef(null);
  const automixRef = useRef(null);
  const midiRef = useRef(null);
  const restoredRef = useRef(false);
  const canvasRef = useRef(null);
  const visualsRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [tracks, setTracks] = useState([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [cross, setCross] = useState(0);
  const [deckGains, setDeckGains] = useState([1, 1]);
  const [masterVol, setMasterVol] = useState(1);
  const [deckState, setDeckState] = useState(0);
  const [activeDeck, setActiveDeck] = useState(0);
  const [analyses, setAnalyses] = useState({});
  const [waves, setWaves] = useState({});
  const [cues, setCues] = useState([{}, {}]);
  const [slices, setSlices] = useState([]);
  const [stemNames, setStemNames] = useState([[], []]);
  const [stemMix, setStemMix] = useState([{}, {}]);
  const [wheelKey, setWheelKey] = useState(null);
  const [separating, setSeparating] = useState([false, false]);
  const [autoMixing, setAutoMixing] = useState(false);
  const [autoMixTo, setAutoMixTo] = useState(null);
  const [midi, setMidi] = useState({ status: "off", inputs: [] });
  const [linked, setLinked] = useState(false);
  const [dual, setDual] = useState(false);
  const [eqs, setEqs] = useState([{ low: 0, mid: 0, high: 0 }, { low: 0, mid: 0, high: 0 }]);
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const [recBlob, setRecBlob] = useState(null);
  const [exporting, setExporting] = useState("");
  const recorderRef = useRef(null);
  const recBlobRef = useRef(null);
  const [visualOn, setVisualOn] = useState(false);
  const [visualBusy, setVisualBusy] = useState(false);
  const [health, setHealth] = useState(null);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("title");

  const refreshTracks = useCallback(async () => {
    try { setTracks(await api("/tracks")); } catch (e) { setError(String(e)); }
  }, []);

  // The library is read-only data; load it on mount so the app never shows an
  // empty collection while the backend already has tracks.
  useEffect(() => { refreshTracks(); }, [refreshTracks]);

  // Keep a lightweight backend health pill fresh.
  useEffect(() => {
    let alive = true;
    const ping = () => api("/health")
      .then((h) => { if (alive) setHealth(h); })
      .catch(() => { if (alive) setHealth(null); });
    ping();
    const id = setInterval(ping, 15000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const initAudio = () => {
    if (ctxRef.current) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    startCyberTheme(ctx, master);
    const gL = ctx.createGain(), gR = ctx.createGain();
    gL.connect(master); gR.connect(master);
    const dL = new Deck(ctx, gL), dR = new Deck(ctx, gR);
    const sampler = ctx.createGain(); sampler.connect(master);
    // Record tap on the master bus.
    const recDest = ctx.createMediaStreamDestination();
    master.connect(recDest);
    recorderRef.current = { dest: recDest, recorder: null, chunks: [], startAt: 0 };
    ctxRef.current = ctx; masterRef.current = master;
    decksRef.current = [dL, dR];
    gainsRef.current = [gL, gR];
    samplerRef.current = sampler;

    automixRef.current = new AutoMix(
      ctx, [dL, dR], [gL, gR],
      (v) => setCross(v),
      ({ harmonic, targetBpm, to }) => {
        setAutoMixTo(to);
        setBusy(harmonic
          ? `AutoMix: harmonic, syncing to ${targetBpm.toFixed(1)} BPM`
          : `AutoMix: keys not compatible — syncing to ${targetBpm.toFixed(1)} BPM anyway`);
      },
      () => { setAutoMixing(false); setAutoMixTo(null); setBusy(""); }
    );

    midiRef.current = new MidiManager((action, value) => handleMidi(action, value), (s) => setMidi(s));
    midiRef.current.map = { ...DEFAULT_MAP };

    setReady(true);
  };

  const handleMidi = (action, value) => {
    const decks = decksRef.current;
    if (!decks) return;
    if (action === "crossfader") { applyCross(value); return; }
    const m = action.match(/^deck([AB])\.(\w+)$/);
    if (!m) return;
    const idx = m[1] === "A" ? 0 : 1;
    const deck = decks[idx];
    const prop = m[2];
    if (prop === "gain") deck.setGain(value);
    else if (["low", "mid", "high"].includes(prop)) deck.setEQ(prop, value * 48 - 24);
    else if (prop === "play") deck.toggle();
    else if (prop === "cue") deck.seek(0);
    setDeckState((x) => x + 1);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === "INPUT") return;
      if (!decksRef.current) return;
      if (e.code === "Space") {
        e.preventDefault();
        decksRef.current[activeDeck].toggle();
        setDeckState((x) => x + 1);
      }
      if (e.key === "1") setActiveDeck(0);
      if (e.key === "2") setActiveDeck(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeDeck]);

  const applyCross = (v, store = true) => {
    setCross(v);
    const [gL, gR] = gainsRef.current;
    gL.gain.setTargetAtTime(Math.cos((v * Math.PI) / 2), ctxRef.current.currentTime, 0.01);
    gR.gain.setTargetAtTime(Math.sin((v * Math.PI) / 2), ctxRef.current.currentTime, 0.01);
    if (store) patchState({ cross: v });
  };

  const setRateFor = (index, rate) => {
    const decks = decksRef.current;
    if (!decks) return;
    if (linked) {
      decks.forEach((d) => d.buffer && d.setRate(rate));
    } else {
      decks[index].setRate(rate);
    }
    setDeckState((x) => x + 1);
  };

  const setEqFor = (index, band, value) => {
    const decks = decksRef.current;
    if (!decks) return;
    if (linked) {
      decks.forEach((d) => d.setEQ(band, value));
      setEqs((prev) => prev.map((e) => ({ ...e, [band]: value })));
    } else {
      decks[index].setEQ(band, value);
      setEqs((prev) => prev.map((e, i) => (i === index ? { ...e, [band]: value } : e)));
    }
  };

  const syncDeck = async (index) => {
    const decks = decksRef.current;
    if (!decks) return;
    const from = decks[index], to = decks[1 - index];
    if (!from.bpm || !to.buffer || !to.bpm) return;
    if (!to.keyLock) await to.setKeyLock(true);
    to.setRate(from.bpm / to.bpm);
    setDeckState((x) => x + 1);
    setBusy(`Deck ${index === 0 ? "B" : "A"} synced to ${from.bpm.toFixed(1)} BPM`);
    setTimeout(() => setBusy(""), 1500);
  };

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => {
      const rec = recorderRef.current;
      if (rec) setRecSecs(Math.floor((performance.now() - rec.startAt) / 1000));
    }, 500);
    return () => clearInterval(id);
  }, [recording]);

  const toggleRecord = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.recorder && rec.recorder.state === "recording") {
      rec.recorder.stop();
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setError("This browser cannot record audio (no MediaRecorder).");
      return;
    }
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus" : "audio/webm";
    const mr = new MediaRecorder(rec.dest.stream, { mimeType: mime });
    rec.chunks = [];
    mr.ondataavailable = (e) => { if (e.data.size) rec.chunks.push(e.data); };
    mr.onstop = () => {
      const blob = new Blob(rec.chunks, { type: mime });
      recBlobRef.current = blob;
      setRecBlob(blob);
      setRecording(false);
      setRecSecs(0);
      setBusy("Mix recorded — choose WAV, MP3, or WebM below.");
      setTimeout(() => setBusy(""), 2500);
    };
    mr.start(1000);
    rec.recorder = mr;
    rec.startAt = performance.now();
    setRecording(true);
    setRecSecs(0);
  };

  const downloadBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadRecording = async (format) => {
    const blob = recBlobRef.current;
    if (!blob) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (format === "webm") {
      downloadBlob(blob, `youtubedj-${stamp}.webm`);
      return;
    }
    setExporting(format);
    setBusy(`Encoding ${format.toUpperCase()}…`);
    setError("");
    try {
      const { transcode } = await import("./export.js");
      const out = await transcode(blob, format);
      downloadBlob(out, `youtubedj-${stamp}.${format}`);
      setBusy(`Saved ${format.toUpperCase()}.`);
      setTimeout(() => setBusy(""), 2000);
    } catch (e) {
      setError(`Export failed: ${String(e)}`);
      setBusy("");
    }
    setExporting("");
  };

  const fmtClock = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  const toggleVisuals = async () => {
    if (!ready || !canvasRef.current) return;
    if (visualOn) {
      visualsRef.current?.stop();
      setVisualOn(false);
      return;
    }
    setVisualBusy(true);
    try {
      if (!visualsRef.current) visualsRef.current = new Visuals(canvasRef.current);
      await visualsRef.current.init(ctxRef.current, masterRef.current);
      visualsRef.current.start();
      setVisualOn(true);
    } catch (e) {
      setError(`Visuals unavailable: ${String(e)}`);
    }
    setVisualBusy(false);
  };

  const nextVisual = () => visualsRef.current?.loadRandom(2.0);

  // Restore a previous session once audio and the library are ready.
  useEffect(() => {
    if (!ready || !tracks.length || restoredRef.current) return;
    restoredRef.current = true;
    const s = loadState();
    if (s.cross != null) applyCross(s.cross, false);
    const known = new Set(tracks.map((t) => t.id));
    const saved = s.deckTracks || [];
    const cleaned = saved.map((id) => (id && known.has(id) ? id : null));
    if (cleaned.some((id, i) => id !== saved[i])) patchState({ deckTracks: cleaned });
    cleaned.forEach((id, i) => {
      if (!id) return;
      const t = tracks.find((x) => x.id === id);
      if (t) loadTrack(t, i, true);
    });
  }, [ready, tracks]);

  const loadTrack = async (track, deckIndex, restore = false) => {
    const deck = decksRef.current[deckIndex];
    setBusy(`${restore ? "Restoring" : "Loading"} ${track.title || track.id}…`);
    try {
      await deck.load(`${API}/audio/${track.id}`);
      deck.title = track.title || track.id;
      deck.trackId = track.id;
      deck.activeStem = null;
      deck.stems = null;
      deck.seek(0);
      setStemNames((s) => s.map((x, i) => (i === deckIndex ? [] : x)));
      setStemMix((s) => s.map((x, i) => (i === deckIndex ? {} : x)));
      setDeckState((x) => x + 1);

      const saved = loadState();
      const savedCues = (saved.cuesByTrack || {})[track.id] || {};
      setCues((prev) => prev.map((c, i) => (i === deckIndex ? savedCues : c)));

      // Persist deck assignments.
      const assigned = [...(loadState().deckTracks || [])];
      assigned[deckIndex] = track.id;
      patchState({ deckTracks: assigned });

      api(`/analyze/${track.id}`).then((a) => {
        deck.setAnalysis(a);
        setAnalyses((s) => ({ ...s, [deckIndex]: a }));
        setTracks((ts) => ts.map((t) => t.id === track.id
          ? { ...t, bpm: a.bpm, key: a.key, camelot: a.camelot }
          : t));
        setDeckState((x) => x + 1);
      }).catch(() => {});
      api(`/waveform/${track.id}`).then((w) =>
        setWaves((s) => ({ ...s, [deckIndex]: w.waveform }))
      ).catch(() => {});

      // Restore an isolated stem if one was saved for this track.
      const savedStem = (saved.stems || {})[track.id];
      if (savedStem) {
        api(`/separate/${track.id}`, { method: "POST" }).then(async (job) => {
          const manifest = await waitForJob(job.id);
          const names = await deck.loadStems(manifest);
          if (names.includes(savedStem)) await deck.setStem(savedStem);
          setStemNames((s) => s.map((x, i) => (i === deckIndex ? names : x)));
          setStemMix((s) => s.map((x, i) => (i === deckIndex
            ? Object.fromEntries(names.map((n) => [n, n === savedStem ? 1 : 0]))
            : x)));
          setDeckState((x) => x + 1);
        }).catch(() => {});
      }
    } catch (e) { setError(String(e)); }
    setBusy("");
  };

  const download = async () => {
    if (!url.trim()) return;
    setBusy("Downloading from YouTube…"); setError("");
    try {
      await api("/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      setUrl(""); await refreshTracks();
    } catch (e) { setError(String(e)); }
    setBusy("");
  };

  const downloadLocal = async (t) => {
    if (!ready) return;
    setBusy("Saving local file…"); setError("");
    try {
      const res = await fetch(`/api/audio/${t.id}`);
      if (!res.ok) throw new Error(`Local file unavailable (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = t.file || `${t.id}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      await refreshTracks();
    } catch (e) { setError(String(e)); }
    setBusy("");
  };

  const analyzeDeck = (i) => {
    const deck = decksRef.current?.[i];
    const trackId = deck?.trackId;
    if (!trackId) return;
    api(`/analyze/${trackId}`, { method: "POST" }).then((a) => {
      deck.setAnalysis(a);
      setAnalyses((s) => ({ ...s, [i]: a }));
      setTracks((ts) => ts.map((t) => t.id === trackId
        ? { ...t, bpm: a.bpm, key: a.key, camelot: a.camelot }
        : t));
      setDeckState((x) => x + 1);
    }).catch((e) => setError(String(e)));
  };

  const separateDeck = async (i) => {
    const deck = decksRef.current?.[i];
    const trackId = deck?.trackId;
    if (!trackId) return;
    setSeparating((s) => s.map((x, j) => (j === i ? true : x)));
    setBusy("Queueing stem separation…");
    setError("");
    try {
      const job = await api(`/separate/${trackId}`, { method: "POST" });
      const manifest = await waitForJob(job.id, (j) => {
        setBusy(j.status === "running"
          ? "Separating stems (CPU) — this can take a few minutes…"
          : "Waiting for the separation worker…");
      });
      const names = await deck.loadStems(manifest);
      setStemNames((s) => s.map((x, j) => (j === i ? names : x)));
      setStemMix((s) => s.map((x, j) => (j === i
        ? Object.fromEntries(names.map((n) => [n, 1]))
        : x)));
      setDeckState((x) => x + 1);
    } catch (e) { setError(String(e)); }
    setSeparating((s) => s.map((x, j) => (j === i ? false : x)));
    setBusy("");
  };

  const makeSlices = (i) => {
    const deck = decksRef.current[i];
    setSlices(deck.slice(8));
    setDeckState((x) => x + 1);
  };

  const triggerPad = (index) => {
    const targets = dual ? [0, 1] : [activeDeck];
    for (const i of targets) {
      const deck = decksRef.current[i];
      const buffer = deck?._activeBuffer();
      if (!buffer) continue;
      const len = deck.duration / 8;
      playSlice(ctxRef.current, samplerRef.current, buffer, index * len, len, deck.rate);
    }
  };

  const startAutoMix = () => {
    // Transition from the currently-active (playing) deck to the other.
    const from = activeDeck;
    const ok = automixRef.current.start(from, 8);
    if (ok) setAutoMixing(true);
    else setError("AutoMix needs a playing deck and a loaded other deck.");
  };

  const connectMidi = async () => {
    await midiRef.current.init();
  };

  const removeTrack = async (id) => {
    try {
      await api(`/tracks/${id}`, { method: "DELETE" });
      const saved = loadState();
      const cuesByTrack = { ...(saved.cuesByTrack || {}) }; delete cuesByTrack[id];
      const stems = { ...(saved.stems || {}) }; delete stems[id];
      const deckTracks = (saved.deckTracks || []).map((x) => (x === id ? null : x));
      patchState({ cuesByTrack, stems, deckTracks });
      refreshTracks();
    } catch (e) { setError(String(e)); }
  };

  const setStemVolume = (deckIndex, name, value) => {
    const deck = decksRef.current?.[deckIndex];
    if (!deck) return;
    deck.setStemVolume(name, value);
    setStemMix((s) => s.map((m, i) => (i === deckIndex ? { ...m, [name]: value } : m)));
    setDeckState((x) => x + 1);
  };

  const setChannelGain = (i, value) => {
    decksRef.current?.[i]?.setGain(value);
    setDeckGains((gs) => gs.map((g, j) => (j === i ? value : g)));
  };

  const setMasterGain = (value) => {
    if (masterRef.current) masterRef.current.gain.value = value;
    setMasterVol(value);
  };

  const enrichTrack = async (id) => {
    setBusy("Looking up MusicBrainz…");
    setError("");
    try {
      const updated = await api(`/enrich/${id}`, { method: "POST" });
      setTracks((ts) => ts.map((t) => (t.id === id ? { ...t, ...updated } : t)));
      setBusy("Metadata updated from MusicBrainz.");
      setTimeout(() => setBusy(""), 2000);
    } catch (e) { setError(String(e)); }
    setBusy("");
  };

  const loadedIds = new Set(
    (decksRef.current || []).map((d) => d?.trackId).filter(Boolean)
  );
  const keyA = analyses[0]?.camelot || null;
  const keyB = analyses[1]?.camelot || null;
  const harmonicMix = keyA && keyB ? isHarmonic(keyA, keyB) : null;
  const activeCamelot = analyses[activeDeck]?.camelot || null;
  const activeBpm = analyses[activeDeck]?.bpm || null;
  const targetKey = wheelKey || activeCamelot;
  const suggestions = useMemo(
    () => suggestTracks(tracks, { camelot: targetKey, bpm: activeBpm, exclude: loadedIds, limit: 6 }),
    [tracks, targetKey, activeBpm, deckState]
  );

  const visibleTracks = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const list = tracks.filter((t) => {
      if (!needle) return true;
      return (t.title || "").toLowerCase().includes(needle)
        || (t.uploader || "").toLowerCase().includes(needle)
        || (t.artist || "").toLowerCase().includes(needle);
    });
    const keyRank = (t) => {
      const code = t.camelot || "";
      const n = parseInt(code, 10);
      return [Number.isNaN(n) ? 99 : n, code.slice(-1) || "Z"];
    };
    return [...list].sort((a, b) => {
      if (sortBy === "bpm") return (a.bpm ?? 9999) - (b.bpm ?? 9999);
      if (sortBy === "key") {
        const [na, la] = keyRank(a);
        const [nb, lb] = keyRank(b);
        return na - nb || la.localeCompare(lb);
      }
      if (sortBy === "recent") return (b.created_at || "").localeCompare(a.created_at || "");
      return (a.title || "").localeCompare(b.title || "");
    });
  }, [tracks, search, sortBy]);

  const deckView = (i) => (
    <DeckView
      key={i}
      index={i}
      active={activeDeck === i}
      onActivate={() => setActiveDeck(i)}
      deck={decksRef.current?.[i] || EMPTY_DECK}
      analysis={analyses[i]}
      waveform={waves[i]}
      onAnalyze={() => analyzeDeck(i)}
      onSync={syncDeck}
      onRate={(rate) => setRateFor(i, rate)}
      onEq={(band, value) => setEqFor(i, band, value)}
      eq={eqs[i]}
      autoMixTo={autoMixTo}
      hotCues={cues[i]}
      setHotCues={(c) => {
        setCues((s) => s.map((x, j) => (j === i ? c : x)));
        const id = decksRef.current?.[i]?.trackId;
        if (id) patchState({ cuesByTrack: { ...loadState().cuesByTrack, [id]: c } });
      }}
      onSeparate={separateDeck}
      separating={separating[i]}
      stemNames={stemNames[i]}
      stemMix={stemMix[i]}
      onStem={(name) => {
        const id = decksRef.current?.[i]?.trackId;
        if (id) patchState({ stems: { ...loadState().stems, [id]: name } });
        setStemMix((prev) => prev.map((m, j) => {
          if (j !== i) return m;
          const next = {};
          for (const s of stemNames[i]) next[s] = !name || s === name ? 1 : 0;
          return next;
        }));
        setDeckState((x) => x + 1);
      }}
      onStemVolume={(name, value) => setStemVolume(i, name, value)}
    />
  );

  return (
    <>
      <div className="haze" aria-hidden="true" />
      <div className="club-grid" aria-hidden="true" />
      <div className="app">
      <header>
        <h1 data-text="YouTube DJ">YouTube DJ</h1>
        {!ready && <button className="primary" onClick={initAudio}>Enable Audio</button>}
        {ready && <span className="live-badge">Audio live</span>}
        <span className="hint">Only download audio you have rights to use.</span>
        <div className="vibe" title="Master bus energy"><span /></div>
        <div className="health" title={health ? `node: ${health.node} · ffmpeg: ${health.ffmpeg}` : "backend unreachable"}>
          <span className={`dot ${health ? "ok" : "bad"}`} />
          {health ? `${tracks.length} tracks` : "backend offline"}
          {health && !health.node && <span className="warn">· node missing</span>}
          {health && !health.ffmpeg && <span className="warn">· ffmpeg missing</span>}
        </div>
      </header>

      {error && <div className="error">{error}</div>}
      {busy && <div className="busy">{busy}</div>}

      <section className="library">
        <div className="urlbar">
          <input
            placeholder="Paste a YouTube URL…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && download()}
          />
          <button className="primary" onClick={download} disabled={!!busy}>Download</button>
        </div>
        <div className="library-controls">
          <input
            placeholder="Search by title or artist…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label className="sort">
            Sort
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="title">Title</option>
              <option value="bpm">BPM</option>
              <option value="key">Key</option>
              <option value="recent">Recent</option>
            </select>
          </label>
          <span className="hint">{visibleTracks.length} / {tracks.length}</span>
        </div>
        <ul>
          {visibleTracks.map((t) => (
            <li key={t.id} className={loadedIds.has(t.id) ? "loaded" : ""}>
              <div className="track-main">
                <span className="track-title" title={t.title || t.id} onClick={() => loadTrack(t, activeDeck)}>{t.title || t.id}</span>
                {(t.artist || t.uploader) && (
                  <span className="track-sub">{t.artist || t.uploader}{t.album ? ` · ${t.album}` : ""}</span>
                )}
                {t.file ? <span className="track-file">{t.file}</span> : null}
              </div>
              <div className="track-tags">
                {loadedIds.has(t.id) && <span className="badge deck">loaded</span>}
                {t.bpm ? <span className="badge bpm">{Math.round(t.bpm)} BPM</span> : null}
                {t.camelot
                  ? <span className="badge key">{t.camelot}</span>
                  : t.key ? <span className="badge key">{t.key}</span> : null}
                {t.size ? <span className="badge" title={t.file ? `Local file: ${t.file}` : "Local file"}>{fmtSize(t.size)}</span> : null}
              </div>
              <div className="track-actions">
                <button onClick={() => loadTrack(t, 0)} disabled={!ready}>TO A</button>
                <button onClick={() => loadTrack(t, 1)} disabled={!ready}>TO B</button>
                <button onClick={() => downloadLocal(t)} disabled={!ready} title="Download the local audio file">DL</button>
                <button
                  onClick={() => enrichTrack(t.id)}
                  disabled={!!busy}
                  title="Look up canonical metadata on MusicBrainz"
                >MB</button>
                <button className="danger" onClick={() => removeTrack(t.id)}>DEL</button>
              </div>
            </li>
          ))}
          {!visibleTracks.length && (
            <li className="empty">
              {tracks.length ? (
                <span className="hint">No tracks match your search.</span>
              ) : (
                <div className="start-steps">
                  <span><b>1</b> Paste a YouTube link above</span>
                  <span><b>2</b> Download and analyze</span>
                  <span><b>3</b> Send it to deck A or B</span>
                </div>
              )}
            </li>
          )}
        </ul>
      </section>

      <section className="stage">
        {deckView(0)}

        <section className="mixer">
          <div className="mixer-head">
            <strong>Mixer</strong>
            <span className="hint">A / B blend</span>
          </div>
          <div className="mix-status">
            <span className="badge key">A {keyA || "—"}</span>
            <span className={`compat ${harmonicMix === null ? "" : harmonicMix ? "ok" : "bad"}`}>
              {harmonicMix === null
                ? "Load both decks"
                : harmonicMix ? "Harmonic keys" : "Key clash"}
            </span>
            <span className="badge key">B {keyB || "—"}</span>
          </div>
          <label className="crossfader">
            <span className="xf-head">
              <b>A</b>
              <span>{Math.round((1 - cross) * 100)}% / {Math.round(cross * 100)}%</span>
              <b>B</b>
            </span>
            <input
              type="range" min="0" max="1" step="0.01" value={cross}
              disabled={!ready}
              onChange={(e) => ready && applyCross(parseFloat(e.target.value))}
            />
          </label>
          <div className="master">
            <span className="group-label">OUTPUT</span>
            <div className="meter-row"><span>MIX</span><div className="meter"><i /></div></div>
            <div className="meter-row"><span>KICK</span><div className="meter"><i className="kick" /></div></div>
            <label className="level">
              <span>MASTER</span>
              <input
                type="range" min="0" max="1" step="0.01" value={masterVol}
                disabled={!ready}
                onChange={(e) => setMasterGain(parseFloat(e.target.value))}
              />
              <b>{Math.round(masterVol * 100)}%</b>
            </label>
          </div>
          <div className="channel-levels">
            <span className="group-label">CHANNEL LEVEL</span>
            {[0, 1].map((i) => (
              <label className="level" key={i}>
                <span>{i === 0 ? "A" : "B"}</span>
                <input
                  type="range" min="0" max="1" step="0.01" value={deckGains[i]}
                  disabled={!ready}
                  onChange={(e) => setChannelGain(i, parseFloat(e.target.value))}
                />
                <b>{Math.round(deckGains[i] * 100)}%</b>
              </label>
            ))}
          </div>
          <div className="mixer-actions">
            <button className={linked ? "on" : ""} onClick={() => setLinked(!linked)} disabled={!ready}>
              LINK EQ + TEMPO
            </button>
            <button
              className={recording ? "on rec" : ""}
              onClick={toggleRecord}
              disabled={!ready}
              title="Record the master mix and download it"
            >
              {recording ? `STOP ${fmtClock(recSecs)}` : "REC"}
            </button>
          </div>
          <span className="hint">
            {linked
              ? "One EQ and tempo control moves both decks"
              : `Controls: deck ${activeDeck === 0 ? "A" : "B"}`}
          </span>
          <button className="primary automix" onClick={startAutoMix} disabled={!ready || autoMixing}>
            {autoMixing ? "Mixing…" : "AUTOMIX · 8 BARS"}
          </button>
          {recBlob && (
            <div className="rec-export">
              <span className="group-label">Last take</span>
              <button onClick={() => downloadRecording("wav")} disabled={!!exporting}>
                {exporting === "wav" ? "Encoding WAV…" : "WAV"}
              </button>
              <button onClick={() => downloadRecording("mp3")} disabled={!!exporting}>
                {exporting === "mp3" ? "Encoding MP3…" : "MP3"}
              </button>
              <button onClick={() => downloadRecording("webm")} disabled={!!exporting}>WebM</button>
              <button
                className="danger"
                onClick={() => { recBlobRef.current = null; setRecBlob(null); }}
                disabled={!!exporting}
              >Discard</button>
            </div>
          )}
        </section>

        {deckView(1)}
      </section>

      <section className={`harmonic ${targetKey ? "" : "idle"}`}>
        <div className="harmonic-head">
          <strong>Harmonic select</strong>
          <span className="hint">
            {targetKey
              ? `Mixing from ${targetKey}${activeBpm ? ` at ${Math.round(activeBpm)} BPM` : ""}`
              : "Load a track on the active deck to get suggestions"}
          </span>
          {wheelKey && (
            <button onClick={() => setWheelKey(null)}>Follow deck</button>
          )}
        </div>
        <div className="harmonic-body">
          <CamelotWheel
            current={activeCamelot}
            selected={wheelKey}
            bpm={activeBpm}
            onPick={(code) => setWheelKey((cur) => (cur === code ? null : code))}
          />
          <div className="suggestions">
            {suggestions.map(({ track: t, bpmDelta }) => (
              <div className="suggestion" key={t.id}>
                <div className="suggestion-main">
                  <span className="track-title" title={t.title || t.id}>{t.title || t.id}</span>
                  <span className="track-sub">{t.artist || t.uploader || t.id}</span>
                </div>
                <div className="track-tags">
                  <span className="badge key">{t.camelot || t.key || "?"}</span>
                  {t.bpm ? <span className="badge bpm">{Math.round(t.bpm)} BPM</span> : null}
                  {bpmDelta != null ? <span className="badge">{Math.round(bpmDelta)} Δ</span> : null}
                </div>
                <div className="track-actions">
                  <button onClick={() => loadTrack(t, 0)} disabled={!ready}>TO A</button>
                  <button onClick={() => loadTrack(t, 1)} disabled={!ready}>TO B</button>
                </div>
              </div>
            ))}
            {!suggestions.length && (
              <div className="suggestions-note">
                {targetKey ? (
                  <>
                    <strong>No compatible tracks yet</strong>
                    <span>Add more analyzed tracks, or pick another key on the wheel.</span>
                  </>
                ) : (
                  <>
                    <strong>No active key</strong>
                    <span>Load a track on either deck. The wheel and suggestions follow the active deck.</span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="sampler-panel">
        <div className="section-head">
          <strong>Slice sampler</strong>
          <span className="hint">Fire one-shot slices from the active deck</span>
        </div>
        <div className="sampler">
          <button onClick={() => makeSlices(activeDeck)} disabled={!ready}>
            SLICE DECK {activeDeck === 0 ? "A" : "B"}
          </button>
          <div className="pads">
            {Array.from({ length: 8 }, (_, i) => (
              <button key={i} disabled={!slices[i]} onMouseDown={() => triggerPad(i)}>
                {i + 1}
              </button>
            ))}
          </div>
          <button className={dual ? "on" : ""} onClick={() => setDual(!dual)} disabled={!ready}>
            DUAL PADS
          </button>
        </div>
      </section>

      <div className="utility-row">
        <section className={`visuals ${visualOn ? "on" : "off"}`}>
          <div className="visuals-head">
            <strong>Visuals</strong>
            <button
              className={visualOn ? "on" : ""}
              onClick={toggleVisuals}
              disabled={!ready || visualBusy}
            >
              {visualBusy ? "Loading…" : visualOn ? "VISUALS ON" : "VISUALS OFF"}
            </button>
            <button onClick={nextVisual} disabled={!visualOn}>NEXT VISUAL</button>
            <span className="hint">MilkDrop visuals reacting to the master mix (WebGL)</span>
          </div>
          <canvas ref={canvasRef} className="visual-canvas" aria-label="Audio-reactive visuals" />
        </section>

        <section className="midi">
          <div className="midi-head">
            <strong>MIDI Controller</strong>
            <button onClick={connectMidi} disabled={!ready || midi.status === "ready"}>
              {midi.status === "ready" ? "Connected" : "Connect"}
            </button>
            <span className="midi-status">{midi.status}</span>
          </div>
          {midi.inputs.length > 0 && (
            <div className="midi-inputs">Inputs: {midi.inputs.join(", ")}</div>
          )}
          {midi.status === "unsupported" && (
            <div className="hint">This browser lacks Web MIDI. Use Chrome/Edge over HTTPS or localhost.</div>
          )}
        </section>
      </div>

      <span className="version" data-v={deckState} />
      </div>
    </>
  );
}