// Butterchurn (MilkDrop) visualizer manager. Loaded lazily so the heavy WebGL
// code (and its `window` dependency) never runs until the user enables visuals.

export class Visuals {
  constructor(canvas) {
    this.canvas = canvas;
    this.viz = null;
    this.presets = {};
    this.keys = [];
    this.presetIndex = 0;
    this.raf = null;
    this.running = false;
    this._onResize = () => this.resize();
  }

  async init(ctx, audioNode) {
    if (this.viz) {
      this.connect(audioNode);
      return true;
    }
    const bmod = await import("butterchurn");
    const pmod = await import("butterchurn-presets");
    const butterchurn = bmod.default ?? bmod;
    const presetsLib = pmod.default ?? pmod;
    const presets =
      typeof presetsLib.getPresets === "function"
        ? presetsLib.getPresets()
        : presetsLib.default?.getPresets
          ? presetsLib.default.getPresets()
          : {};
    this.presets = presets;
    this.keys = Object.keys(presets);

    const ratio = Math.min(window.devicePixelRatio || 1, 1);
    this.viz = butterchurn.createVisualizer(ctx, this.canvas, {
      width: Math.max(1, Math.floor(this.canvas.clientWidth * ratio)),
      height: Math.max(1, Math.floor(this.canvas.clientHeight * ratio)),
      pixelRatio: ratio,
    });
    this.connect(audioNode);
    this.loadRandom(0);
    window.addEventListener("resize", this._onResize);
    return true;
  }

  connect(audioNode) {
    if (this.viz && audioNode) {
      try { this.viz.connectAudio(audioNode); } catch { /* already connected */ }
    }
  }

  loadRandom(blend = 2.0) {
    if (!this.viz || !this.keys.length) return;
    const i = Math.floor(Math.random() * this.keys.length);
    this.presetIndex = i;
    this.viz.loadPreset(this.presets[this.keys[i]], blend);
  }

  resize() {
    if (!this.viz) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * ratio));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * ratio));
    this.canvas.width = w;
    this.canvas.height = h;
    try { this.viz.setRendererSize(w, h); } catch { /* ignore */ }
  }

  start() {
    if (!this.viz || this.running) return;
    this.running = true;
    this.resize();
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      try { this.viz.render(); } catch { /* transient GPU/preset errors */ }
    };
    loop();
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  destroy() {
    this.stop();
    window.removeEventListener("resize", this._onResize);
    try { this.viz?.disconnectAudio?.(); } catch { /* ignore */ }
    this.viz = null;
  }
}
