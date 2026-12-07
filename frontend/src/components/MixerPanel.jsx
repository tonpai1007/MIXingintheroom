import React from "react";

export default function MixerPanel({
  cross,
  ready,
  applyCross,
  keyA,
  keyB,
  harmonicMix,
  masterVol,
  setMasterGain,
  deckGains,
  setChannelGain,
  linked,
  setLinked,
  recording,
  recSecs,
  toggleRecord,
  fmtClock,
  activeDeck,
  autoMixing,
  startAutoMix,
  recBlob,
  exporting,
  downloadRecording,
  discardRecording,
}) {
  return (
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
            onClick={discardRecording}
            disabled={!!exporting}
          >Discard</button>
        </div>
      )}
    </section>
  );
}
