// WSOLA (Waveform Similarity Overlap-Add) time-stretch player.
//
// Changes tempo without changing pitch. The processor owns a copy of the
// track's samples and reads them at `tempo` x real time, so it can run ahead
// of or behind the clock; a node that only sees a live 1x input stream cannot.
//
// Each output hop (HS samples) takes one windowed frame of L samples from the
// track. Frames are spaced HS * tempo apart in the track, nudged by up to
// +/-DELTA samples to the position that best continues the previous frame, and
// overlap-added at 50% with a periodic Hann window (which sums to exactly 1).
//
// Messages:
//   { type: "load", data: Float32Array }             mono samples at the context rate
//   { type: "play", offset: sec, loop: {start,end} | null }
//   { type: "stop" }
//   { type: "dispose" }                              lets the node be collected
// Posts { type: "ended" } when a non-looping track runs out.
const L = 2048;        // frame length
const HS = L >> 1;     // output hop (50% overlap)
const DELTA = 256;     // similarity search range, +/- samples
const STEP = 2;        // search and correlation decimation

class WSOLAProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "tempo", defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: "k-rate" }];
  }

  constructor() {
    super();
    this.data = null;
    this.playing = false;
    this.alive = true;
    this.pos = 0;          // nominal track position of the next frame (samples, fractional)
    this.prev = -1;        // track position of the previous frame, -1 = none yet
    this.loopStart = 0;
    this.loopEnd = 0;      // 0 = no loop
    this.ola = new Float32Array(L);
    this.outIdx = HS;      // samples of the current hop already emitted
    this.win = new Float32Array(L);
    for (let i = 0; i < L; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / L);

    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === "load") {
        this.data = m.data;
      } else if (m.type === "play") {
        const rate = sampleRate;
        this.pos = Math.max(0, (m.offset || 0) * rate);
        this.prev = -1;
        this.ola.fill(0);
        this.outIdx = HS;
        if (m.loop && m.loop.end > m.loop.start) {
          this.loopStart = Math.floor(m.loop.start * rate);
          this.loopEnd = Math.max(this.loopStart + 1, Math.floor(m.loop.end * rate));
        } else {
          this.loopStart = 0;
          this.loopEnd = 0;
        }
        this.playing = true;
      } else if (m.type === "stop") {
        this.playing = false;
      } else if (m.type === "dispose") {
        this.playing = false;
        this.alive = false;
        this.data = null;
      }
    };
  }

  // Track sample at an absolute index; wraps inside an active loop.
  _at(i) {
    if (this.loopEnd && i >= this.loopEnd) {
      i = this.loopStart + ((i - this.loopStart) % (this.loopEnd - this.loopStart));
    }
    return i >= 0 && i < this.data.length ? this.data[i] : 0;
  }

  _nextFrame(tempo) {
    let start = Math.round(this.pos);

    if (this.prev >= 0) {
      // The samples that would naturally follow the previous frame; pick the
      // candidate near `start` that looks most like them.
      const natural = this.prev + HS;
      let best = -Infinity;
      let shift = 0;
      for (let t = -DELTA; t <= DELTA; t += STEP) {
        let corr = 0;
        let energy = 1e-9;
        for (let i = 0; i < HS; i += STEP) {
          const c = this._at(start + t + i);
          corr += this._at(natural + i) * c;
          energy += c * c;
        }
        // Normalised, so a louder neighbour cannot beat the true continuation;
        // the smallest shift wins ties, which makes tempo 1.0 a passthrough.
        const score = corr / Math.sqrt(energy);
        if (score > best + 1e-9 || (Math.abs(score - best) <= 1e-9 && Math.abs(t) < Math.abs(shift))) {
          best = score;
          shift = t;
        }
      }
      start += shift;
    }

    this.ola.copyWithin(0, HS);
    this.ola.fill(0, L - HS);
    for (let i = 0; i < L; i++) this.ola[i] += this._at(start + i) * this.win[i];

    this.prev = start;
    this.pos += HS * tempo;
    this.outIdx = 0;

    if (this.loopEnd && this.pos >= this.loopEnd) {
      const len = this.loopEnd - this.loopStart;
      this.pos -= len;
      this.prev -= len;
    }
  }

  process(_inputs, outputs, params) {
    const out = outputs[0];
    const ch0 = out[0];
    if (!ch0) return this.alive;
    if (!this.playing || !this.data) return this.alive; // output stays silent

    const tempo = params.tempo[0];
    for (let i = 0; i < ch0.length; i++) {
      if (this.outIdx >= HS) {
        if (!this.loopEnd && this.pos >= this.data.length + L) {
          this.playing = false;
          this.port.postMessage({ type: "ended" });
          break;
        }
        this._nextFrame(tempo);
      }
      ch0[i] = this.ola[this.outIdx++];
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0);
    return this.alive;
  }
}

registerProcessor("keylock-processor", WSOLAProcessor);
