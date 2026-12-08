// Web Audio API deck engine. One Deck wraps a single track with transport,
// tempo (with optional key-lock), 3-band EQ, gain, beat grid, and stems.

export class Deck {
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.dest = destination;
    this.buffer = null;
    this.startedAt = 0;      // ctx.currentTime when playback began
    this.offset = 0;         // buffer offset (s) at startedAt
    this.rate = 1;           // tempo multiplier
    this.playing = false;
    this.duration = 0;
    this.bpm = 0;
    this.beats = [];
    this.keyLock = false;
    this.keylockReady = false; // true once the worklet module is live
    this.stems = null;       // { name: AudioBuffer } when separated
    this.activeStem = null;  // null = all stems audible
    this.loop = null;        // { start, end, beats } while looping
    this.voices = [];        // active voices: { start(offset), stop() }
    this.voiceGains = {};    // stem name -> GainNode, "mix" for the full buffer
    this.stemValues = {};    // stem name -> 0..1 mix level
    this.stretchers = new Map(); // AudioBuffer -> key-lock worklet node holding its samples
    this.generation = 0;     // bumped on every voice rebuild; stale "ended" events are ignored
    this.onEnded = null;     // optional () => void, called when the track runs out

    // source -> [keylock] -> low -> mid -> high -> channel -> destination
    this.channel = ctx.createGain();
    this.channel.gain.value = 1;
    this.low = ctx.createBiquadFilter(); this.low.type = "lowshelf"; this.low.frequency.value = 320;
    this.mid = ctx.createBiquadFilter(); this.mid.type = "peaking"; this.mid.frequency.value = 1000; this.mid.Q.value = 0.8;
    this.high = ctx.createBiquadFilter(); this.high.type = "highshelf"; this.high.frequency.value = 3200;

    // DJ filter sweep: a single biquad that flips lowpass/highpass around center.
    this.fxFilter = ctx.createBiquadFilter();
    this.fxFilter.type = "lowpass"; this.fxFilter.frequency.value = 20000; this.fxFilter.Q.value = 0.7;
    // Echo: dry + feedback delay wet path.
    this.fxDry = ctx.createGain(); this.fxDry.gain.value = 1;
    this.echo = ctx.createDelay(1.0); this.echo.delayTime.value = 0.28;
    this.echoFb = ctx.createGain(); this.echoFb.gain.value = 0.35;
    this.echoWet = ctx.createGain(); this.echoWet.gain.value = 0;
    this.echo.connect(this.echoFb).connect(this.echo);

    this.low.connect(this.mid).connect(this.high).connect(this.fxFilter);
    this.fxFilter.connect(this.fxDry).connect(this.channel);
    this.fxFilter.connect(this.echo).connect(this.echoWet).connect(this.channel);
    this.channel.connect(this.dest);
    this._workletReady = null;
  }

  async _ensureWorklet() {
    if (this._workletReady) return this._workletReady;
    this._workletReady = (async () => {
      if (!this.ctx.audioWorklet) return false;
      try {
        await this.ctx.audioWorklet.addModule("/keylock-worklet.js");
        return true;
      } catch {
        return false;
      }
    })();
    return this._workletReady;
  }

  async load(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Audio file unavailable (${res.status})`);
    const arr = await res.arrayBuffer();
    const buffer = await this.ctx.decodeAudioData(arr);
    this.pause();
    this._disposeStretchers();
    this.buffer = buffer;
    this.duration = this.buffer.duration;
    this.offset = 0;
    this.loop = null;
    this.stems = null;
    this.stemValues = {};
    this.activeStem = null;
  }

  // Load separated stems (map of name -> url) into buffers.
  async loadStems(manifest) {
    const entries = Object.entries(manifest.stems || {});
    const loaded = await Promise.all(
      entries.map(async ([name, url]) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Stem "${name}" unavailable (${res.status})`);
        const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
        return [name, buf];
      })
    );
    const wasPlaying = this.playing;
    const pos = this.position();
    this.pause();
    this._disposeStretchers();
    this.stems = Object.fromEntries(loaded);
    this.stemValues = {};
    for (const name of Object.keys(this.stems)) this.stemValues[name] = 1;
    this.activeStem = null;
    // If separation finished during playback, switch to the stem voices now.
    this.offset = pos;
    if (wasPlaying) this.play();
    return Object.keys(this.stems);
  }

  setAnalysis({ bpm, beats, camelot }) {
    this.bpm = bpm || 0;
    this.beats = beats || [];
    this.camelot = camelot || null;
  }

  _activeBuffer() {
    if (this.activeStem && this.stems && this.stems[this.activeStem]) {
      return this.stems[this.activeStem];
    }
    return this.buffer;
  }

  // One key-lock node per buffer. It owns a copy of the samples (the worklet
  // reads the track itself so it can run faster or slower than real time), so
  // it is created once and reused across play/seek/tempo changes.
  _stretcher(buffer) {
    let node = this.stretchers.get(buffer);
    if (!node) {
      node = new AudioWorkletNode(this.ctx, "keylock-processor", {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
      });
      const data = buffer.getChannelData(0).slice();
      node.port.postMessage({ type: "load", data }, [data.buffer]);
      this.stretchers.set(buffer, node);
    }
    return node;
  }

  _disposeStretchers() {
    for (const node of this.stretchers.values()) {
      node.port.onmessage = null;
      node.port.postMessage({ type: "dispose" });
      try { node.disconnect(); } catch {}
    }
    this.stretchers.clear();
  }

  _handleEnded(generation) {
    if (generation !== this.generation || !this.playing || this.loop) return;
    this._teardownVoices();
    this.playing = false;
    this.offset = 0;
    this.onEnded?.();
  }

  async setKeyLock(on) {
    this.keyLock = on;
    this.keylockReady = false;
    const pos = this.position();
    const wasPlaying = this.playing;
    this.pause();
    if (on) {
      const ok = await this._ensureWorklet();
      this.keylockReady = ok;
      if (!ok) this.keyLock = false; // graceful fallback
    }
    if (!this.keyLock) this._disposeStretchers(); // free the sample copies
    this.offset = pos;
    if (wasPlaying) this.play();
    return this.keyLock;
  }

  // Build one source voice for a buffer. Stems each get their own gain so the
  // mix can be balanced live; the full mix uses a single voice named "mix".
  _makeVoice(buffer, name, generation) {
    const gain = this.ctx.createGain();
    gain.gain.value = name ? (this.stemValues[name] ?? 1) : 1;
    gain.connect(this.low);
    this.voiceGains[name || "mix"] = gain;
    const isFirst = this.voices.length === 0;
    const onEnded = isFirst ? () => this._handleEnded(generation) : null;

    // With key-lock the worklet plays the buffer itself at `rate` x real time
    // without shifting pitch; otherwise a BufferSource is simply resampled.
    if (this.keyLock && this.keylockReady) {
      const node = this._stretcher(buffer);
      node.parameters.get("tempo").value = this.rate;
      node.port.onmessage = onEnded && ((e) => { if (e.data?.type === "ended") onEnded(); });
      node.connect(gain);
      const loop = this.loop ? { start: this.loop.start, end: this.loop.end } : null;
      this.voices.push({
        start: (offset) => node.port.postMessage({ type: "play", offset, loop }),
        stop: () => {
          node.port.onmessage = null;
          node.port.postMessage({ type: "stop" });
          try { node.disconnect(); } catch {}
        },
      });
      return;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    if (this.loop) {
      src.loop = true;
      src.loopStart = this.loop.start;
      src.loopEnd = this.loop.end;
    }
    src.playbackRate.value = this.rate;
    src.onended = onEnded;
    src.connect(gain);
    this.voices.push({
      start: (offset) => src.start(0, offset),
      stop: () => {
        src.onended = null;
        try { src.stop(); } catch {}
        try { src.disconnect(); } catch {}
      },
    });
  }

  _teardownVoices() {
    this.generation++;
    for (const voice of this.voices) voice.stop();
    this.voices = [];
    for (const gain of Object.values(this.voiceGains)) {
      try { gain.disconnect(); } catch {}
    }
    this.voiceGains = {};
  }

  play() {
    if (this.playing) return;
    const hasStems = !!(this.stems && Object.keys(this.stems).length);
    if (!hasStems && !this.buffer) return;
    if (this.offset >= this.duration) this.offset = 0;
    this._teardownVoices();
    const generation = this.generation;
    if (hasStems) {
      for (const [name, buffer] of Object.entries(this.stems)) {
        this._makeVoice(buffer, name, generation);
      }
    } else {
      this._makeVoice(this._activeBuffer(), null, generation);
    }
    this.startedAt = this.ctx.currentTime;
    for (const voice of this.voices) voice.start(this.offset);
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.position();
    this._teardownVoices();
    this.playing = false;
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  position() {
    if (!this.buffer) return 0;
    if (!this.playing) return this.offset;
    const elapsed = (this.ctx.currentTime - this.startedAt) * this.rate;
    if (this.loop) {
      const len = Math.max(0.001, this.loop.end - this.loop.start);
      const rel = Math.max(0, this.offset - this.loop.start);
      return this.loop.start + ((rel + elapsed) % len);
    }
    return this.offset + elapsed;
  }

  seek(sec) {
    const wasPlaying = this.playing;
    this.pause();
    let target = Math.max(0, Math.min(sec, this.duration));
    if (this.loop) {
      const len = Math.max(0.001, this.loop.end - this.loop.start);
      let rel = target - this.loop.start;
      rel = ((rel % len) + len) % len;
      target = this.loop.start + rel;
    }
    this.offset = target;
    if (wasPlaying) this.play();
  }

  setRate(r) {
    const pos = this.position();
    const wasPlaying = this.playing;
    this.pause();
    this.rate = r;
    this.offset = pos;
    if (wasPlaying) this.play();
  }

  // Isolate a stem (name) or restore all stems (null). Gains update live.
  async setStem(name) {
    if (!this.stems) { this.activeStem = name; return; }
    this.activeStem = name;
    for (const stem of Object.keys(this.stems)) {
      this.stemValues[stem] = !name || stem === name ? 1 : 0;
    }
    this._applyStemGains();
  }

  setStemVolume(name, value) {
    if (!this.stems) return;
    this.stemValues[name] = Math.max(0, Math.min(1, value));
    this.activeStem = null;
    this._applyStemGains();
  }

  _applyStemGains() {
    const now = this.ctx.currentTime;
    for (const [name, gain] of Object.entries(this.voiceGains)) {
      if (name === "mix") continue;
      gain.gain.setTargetAtTime(this.stemValues[name] ?? 1, now, 0.02);
    }
  }

  // Quantized loop: snaps the start to the beat grid at or before the playhead.
  setLoop(beats) {
    if (!this.bpm || !this.duration) return null;
    const beat = 60 / this.bpm;
    const length = Math.min(beat * beats, this.duration);
    const start = this._beatBefore(this.position());
    const end = Math.min(start + length, this.duration);
    if (end - start < 0.05) return null;
    const wasPlaying = this.playing;
    this.pause();
    this.loop = { start, end, beats };
    this.offset = start;
    if (wasPlaying) this.play();
    return this.loop;
  }

  clearLoop() {
    if (!this.loop) return;
    const wasPlaying = this.playing;
    const pos = this.position();
    this.pause();
    this.loop = null;
    this.offset = pos;
    if (wasPlaying) this.play();
  }

  // Jump by a number of beats; wraps inside an active loop.
  beatJump(beats) {
    if (!this.bpm) return;
    let target = this.position() + beats * (60 / this.bpm);
    if (this.loop) {
      const len = Math.max(0.001, this.loop.end - this.loop.start);
      let rel = target - this.loop.start;
      rel = ((rel % len) + len) % len;
      target = this.loop.start + rel;
    }
    this.seek(target);
  }

  _beatBefore(sec) {
    if (!this.beats?.length) return Math.max(0, Math.min(sec, this.duration));
    let best = null;
    for (const b of this.beats) {
      if (b <= sec + 0.02) best = b;
      else break;
    }
    return best ?? Math.max(0, Math.min(sec, this.duration));
  }

  setGain(g) { this.channel.gain.value = g; }
  setEQ(band, db) { this[band].gain.value = db; }

  // Bipolar DJ filter: -1 = lowpass sweep down, 0 = bypass, +1 = highpass sweep up.
  setFilter(amount) {
    const a = Math.max(-1, Math.min(1, amount));
    const now = this.ctx.currentTime;
    if (Math.abs(a) < 0.005) {
      this.fxFilter.type = "lowpass";
      this.fxFilter.frequency.setTargetAtTime(20000, now, 0.01);
    } else if (a < 0) {
      this.fxFilter.type = "lowpass";
      this.fxFilter.frequency.setTargetAtTime(20000 * Math.pow(0.002, -a), now, 0.01);
    } else {
      this.fxFilter.type = "highpass";
      this.fxFilter.frequency.setTargetAtTime(20 * Math.pow(1000, a), now, 0.01);
    }
  }

  // Echo/delay send: 0 = dry, 1 = maximum wet blend with feedback.
  setEcho(amount) {
    const a = Math.max(0, Math.min(1, amount));
    const now = this.ctx.currentTime;
    this.echoWet.gain.setTargetAtTime(a * 0.7, now, 0.02);
    this.echoFb.gain.setTargetAtTime(0.3 + a * 0.45, now, 0.02);
    this.fxDry.gain.setTargetAtTime(1 - a * 0.3, now, 0.02);
  }

  nextBeat(sec) {
    if (!this.beats.length) return null;
    for (const b of this.beats) if (b > sec + 0.01) return b;
    return null;
  }

  // Nearest beat at or before `sec` (for beat-aligned cueing).
  beatPhase(sec) {
    if (!this.beats.length || !this.bpm) return 0;
    const spb = 60 / this.bpm;
    return sec % spb;
  }

  slice(n) {
    if (!this.buffer) return [];
    const len = this.duration / n;
    return Array.from({ length: n }, (_, i) => ({ start: i * len, duration: len }));
  }
}

// Trigger a one-shot slice of a buffer through its own gain (for the sampler).
export function playSlice(ctx, destination, buffer, start, duration, rate = 1) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = 1;
  src.connect(g).connect(destination);
  src.start(0, start, duration);
}