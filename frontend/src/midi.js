// Web MIDI controller support. Connects to hardware DJ controllers and maps
// MIDI messages to deck actions. Supports a default map plus a simple "learn"
// mode to capture a control for an action on the fly.

// Action ids map to handlers registered by the app via onAction.
export class MidiManager {
  constructor(onAction, onState) {
    this.onAction = onAction;  // (action, value) => void
    this.onState = onState;    // (state) => void  {inputs, status}
    this.access = null;
    this.learnTarget = null;   // action id awaiting a CC/note binding
    this.map = {};             // action -> {type:'cc'|'note', ch, num}
    this._last = new Map();    // dedupe note/CC repeats
    this.enabled = false;
  }

  async init() {
    if (!navigator.requestMIDIAccess) {
      this.onState({ status: "unsupported", inputs: [] });
      return false;
    }
    try {
      this.access = await navigator.requestMIDIAccess();
    } catch {
      this.onState({ status: "denied", inputs: [] });
      return false;
    }
    this.enabled = true;
    this._bindInputs();
    this.access.onstatechange = () => this._bindInputs();
    this.onState(this._state("ready"));
    return true;
  }

  _bindInputs() {
    if (!this.access) return;
    for (const input of this.access.inputs.values()) {
      input.onmidimessage = (e) => this._onMessage(input, e);
    }
    this.onState(this._state("ready"));
  }

  _state(status) {
    const inputs = this.access
      ? [...this.access.inputs.values()].map((i) => i.name || "MIDI input")
      : [];
    return { status, inputs };
  }

  _onMessage(input, e) {
    const [status, data1, data2] = e.data;
    const type = (status & 0xf0) === 0xb0 ? "cc" : (status & 0xf0) === 0x90 ? "note" : null;
    if (!type) return;
    const ch = status & 0x0f;
    const num = data1;
    const value = type === "cc" ? data2 / 127 : (data2 > 0 ? 1 : 0);

    // Learn mode: bind the next moved control to the pending action.
    if (this.learnTarget) {
      this.map[this.learnTarget] = { type, ch, num };
      this.learnTarget = null;
      this.onState(this._state("bound"));
      return;
    }

    for (const [action, m] of Object.entries(this.map)) {
      if (m.type === type && m.ch === ch && m.num === num) {
        this.onAction(action, value);
      }
    }
  }

  // Begin learning: the next MIDI CC/note binds to `action`.
  learn(action) {
    this.learnTarget = action;
    this.onState(this._state("learning"));
  }

  clearMap() { this.map = {}; }
  getMap() { return this.map; }
}

// Default controller map (common 8-knob / jog layout). App can override.
export const DEFAULT_MAP = {
  "crossfader": { type: "cc", ch: 0, num: 1 },
  "deckA.gain": { type: "cc", ch: 0, num: 16 },
  "deckB.gain": { type: "cc", ch: 0, num: 17 },
  "deckA.low": { type: "cc", ch: 0, num: 18 },
  "deckA.mid": { type: "cc", ch: 0, num: 19 },
  "deckA.high": { type: "cc", ch: 0, num: 20 },
  "deckA.play": { type: "note", ch: 0, num: 36 },
  "deckB.play": { type: "note", ch: 0, num: 37 },
  "deckA.cue": { type: "note", ch: 0, num: 38 },
  "deckB.cue": { type: "note", ch: 0, num: 39 },
};