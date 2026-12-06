// WSOLA (Waveform Similarity Overlap-Add) time-stretch audio processor.
// Preserves pitch while changing tempo. Unlike naive OLA, it searches for the
// best-matching waveform segment near the expected read position, which avoids
// the phasing/combing artifacts on tonal and vocal material.
//
// tempo = 1 -> passthrough; >1 faster (shorter); <1 slower (longer).
class WSOLAProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "tempo", defaultValue: 1, minValue: 0.5, maxValue: 1.5 }];
  }

  constructor() {
    super();
    this.L = 2048;              // frame length
    this.Hs = this.L >> 2;      // synthesis hop (512)
    this.DELTA = 256;           // waveform-similarity search range (+/- samples)
    this.SIZE = 16384;          // ring buffer (power of 2)
    this.MASK = this.SIZE - 1;

    this.in = new Float32Array(this.SIZE);
    this.w = 0;                 // absolute samples written
    this.readPos = 0;           // absolute input position of next frame
    this.prev = null;           // previous frame (raw) for correlation
    this.win = new Float32Array(this.L);
    for (let i = 0; i < this.L; i++) {
      this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.L - 1));
    }
    this.outFrame = new Float32Array(this.L);
    this.outIdx = 0;            // next sample to emit from outFrame
    this.queue = [];            // pending output samples
    this.qHead = 0;

    this.port.onmessage = (e) => {
      if (e.data === "reset") {
        this.w = 0; this.readPos = 0; this.prev = null;
        this.outFrame.fill(0); this.outIdx = this.L;
        this.queue.length = 0; this.qHead = 0;
      }
    };
  }

  _at(abs) { return this.in[abs & this.MASK]; }

  _produceFrame(tempo) {
    const { L, Hs, DELTA } = this;
    // Need enough lookahead: frame + search margin must be available.
    if (this.readPos + L + DELTA > this.w) return false;

    const overlap = L - Hs;
    let shift = 0;
    if (this.prev) {
      let best = -Infinity;
      for (let t = -DELTA; t <= DELTA; t++) {
        const p = this.readPos + t;
        if (p < 0 || p + L > this.w) continue;
        let corr = 0;
        for (let i = 0; i < overlap; i++) {
          corr += this.prev[i + Hs] * this._at(p + i);
        }
        if (corr > best) { best = corr; shift = t; }
      }
    }

    const start = this.readPos + shift;
    // Copy and window into outFrame (reset it first — we emit Hs then advance).
    const frame = new Float32Array(L);
    for (let i = 0; i < L; i++) frame[i] = this._at(start + i);
    this.outFrame.fill(0);
    for (let i = 0; i < L; i++) this.outFrame[i] = frame[i] * this.win[i];
    this.outIdx = 0;
    this.prev = frame;
    this.readPos += Hs * tempo;

    // Append first Hs windowed samples to the output queue.
    for (let i = 0; i < Hs; i++) this.queue.push(this.outFrame[i]);
    return true;
  }

  process(inputs, outputs, params) {
    const input = inputs[0];
    const output = outputs[0];
    const N = output[0].length;
    const tempo = params.tempo[0];

    if (input && input[0]) {
      const ch = input[0];
      for (let i = 0; i < N; i++) {
        this.in[this.w & this.MASK] = ch[i];
        this.w++;
      }
    }

    // Produce as many frames as the buffered input allows.
    let guard = 0;
    while (this._produceFrame(tempo) && guard++ < 8) {}

    // Pull N samples from the queue (silence if underfilled).
    for (let i = 0; i < N; i++) {
      const idx = this.qHead++;
      output[0][i] = idx < this.queue.length ? this.queue[idx] : 0;
    }
    // Compact the queue periodically.
    if (this.qHead > 8192) {
      this.queue = this.queue.slice(this.qHead);
      this.qHead = 0;
    }
    return true;
  }
}
registerProcessor("keylock-processor", WSOLAProcessor);