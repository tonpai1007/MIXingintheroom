// AutoMix: beat-aligned automatic transitions between two decks.
// - checks Camelot compatibility before mixing
// - pitch-syncs both decks to a common BPM (with key-lock so pitch is preserved)
// - cues the incoming deck to a beat, then ramps an equal-power crossfade
//   over a whole number of bars, mirroring the crossfader in the UI.

export function isHarmonic(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const na = parseInt(a.slice(0, -1), 10), nb = parseInt(b.slice(0, -1), 10);
  const la = a.slice(-1), lb = b.slice(-1);
  if (!na || !nb) return false;
  if (na === nb && la !== lb) return true;        // relative major/minor
  if (la === lb && (Math.abs(na - nb) === 1 || Math.abs(na - nb) === 11)) return true;
  return false;                                   // neighboring keys / wrap
}

export class AutoMix {
  constructor(ctx, decks, gains, onCross, onInfo, onDone) {
    this.ctx = ctx;
    this.decks = decks;        // [deckA, deckB]
    this.gains = gains;        // [gainA, gainB]
    this.onCross = onCross;    // (value 0..1) => update UI crossfader
    this.onInfo = onInfo;      // ({harmonic, targetBpm, ...}) => status
    this.onDone = onDone;      // () => finished
    this.timer = null;
    this.uiTimer = null;
    this.active = false;
  }

  stop() {
    this.active = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.uiTimer) { clearInterval(this.uiTimer); this.uiTimer = null; }
  }

  // Transition from `fromIndex` (must be playing) to the other deck.
  async start(fromIndex, bars = 8) {
    const toIndex = 1 - fromIndex;
    const from = this.decks[fromIndex];
    const to = this.decks[toIndex];
    if (!from.playing || !to.buffer) return false;

    this.stop();
    this.active = true;

    const harmonic = isHarmonic(from.camelot, to.camelot);

    // Pitch-sync to a common tempo. Prefer the outgoing deck's BPM.
    const targetBpm = from.bpm || to.bpm || 120;
    for (const deck of [from, to]) {
      if (!deck.bpm) continue;
      if (deck.setKeyLock && !deck.keyLock) await deck.setKeyLock(true);
      deck.setRate(targetBpm / deck.bpm);
    }

    this.onInfo({ harmonic, targetBpm, from: fromIndex, to: toIndex, bars });

    const spb = 60 / targetBpm;
    const barLen = spb * 4;

    if (!to.playing) {
      to.seek(this._nextBeat(to, from));
      to.play();
    }

    const duration = barLen * bars;
    const startAt = this.ctx.currentTime;
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const when = startAt + t * duration;
      this.gains[fromIndex].gain.setTargetAtTime(Math.cos((t * Math.PI) / 2), when, 0.02);
      this.gains[toIndex].gain.setTargetAtTime(Math.sin((t * Math.PI) / 2), when, 0.02);
    }

    const uiStart = fromIndex === 0 ? 0 : 1;
    const uiEnd = 1 - uiStart;
    this.uiTimer = setInterval(() => {
      const t = Math.min(1, (this.ctx.currentTime - startAt) / duration);
      this.onCross(uiStart + (uiEnd - uiStart) * t);
    }, 50);

    this.timer = setTimeout(() => {
      this.stop();
      this.gains[toIndex].gain.setValueAtTime(1, this.ctx.currentTime);
      this.gains[fromIndex].gain.setValueAtTime(0, this.ctx.currentTime);
      from.pause();
      this.onCross(uiEnd);
      this.onDone({ harmonic, targetBpm });
    }, duration * 1000 + 100);

    return true;
  }

  // Cue the incoming deck near the outgoing deck's playhead, snapped to a beat.
  _nextBeat(to, from) {
    const pos = from.position();
    if (!to.beats.length) return pos;
    const b = to.beats.find((x) => x > pos + 0.05);
    return b == null ? pos : b;
  }
}