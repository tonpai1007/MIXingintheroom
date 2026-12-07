import React from "react";

export default function UtilityRow({
  canvasRef,
  visualOn,
  visualBusy,
  ready,
  toggleVisuals,
  nextVisual,
  midi,
  connectMidi,
  focusMode = false,
}) {
  return (
    <div className={`utility-row ${focusMode ? "focus" : ""}`}>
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

      {!focusMode && <section className="midi">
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
      </section>}
    </div>
  );
}
