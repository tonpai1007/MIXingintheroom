// Dynamic neon driver. Samples the master bus and updates a handful of
// decorative elements directly (opacity/transform). Writing inherited CSS
// custom properties here would force a full-document style recalc every frame,
// which is what made playback stutter.

const root = document.documentElement;

let analyser = null;
let bins = null;
let raf = 0;
let started = false;
let energy = 0;
let kick = 0;
let lastFrame = 0;

const FRAME_MS = 1000 / 20;
const els = {};
const seen = { haze: NaN, grid: NaN, mix: NaN, kick: NaN, vibe: NaN };

function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function cacheEls() {
  if (els.haze) return;
  els.haze = document.querySelector(".haze");
  els.grid = document.querySelector(".club-grid");
  els.mix = document.querySelector(".master .meter i:not(.kick)");
  els.kick = document.querySelector(".master .meter i.kick");
  els.vibe = document.querySelector(".vibe > span");
}

function setOpacity(el, key, value, epsilon = 0.01) {
  if (!el || Math.abs(value - seen[key]) < epsilon) return;
  el.style.opacity = value.toFixed(3);
  seen[key] = value;
}

function setScale(el, key, value, epsilon = 0.01) {
  if (!el || Math.abs(value - seen[key]) < epsilon) return;
  el.style.transform = `scaleX(${value.toFixed(3)})`;
  seen[key] = value;
}

function paintStatic() {
  cacheEls();
  setOpacity(els.haze, "haze", 0.62, 0);
  setOpacity(els.grid, "grid", 0.12, 0);
  setScale(els.mix, "mix", 0.2, 0);
  setScale(els.kick, "kick", 0.05, 0);
  setScale(els.vibe, "vibe", 0.35, 0);
}

function frame(now) {
  raf = 0;
  if (!analyser) return;
  raf = requestAnimationFrame(frame);
  if (now - lastFrame < FRAME_MS) return;
  lastFrame = now;

  analyser.getByteFrequencyData(bins);

  let bass = 0;
  for (let i = 1; i < 10; i++) bass += bins[i];
  bass /= 9 * 255;

  let sum = 0;
  for (let i = 0; i < bins.length; i++) sum += bins[i];
  const instant = sum / (bins.length * 255);

  energy += (instant - energy) * 0.12;
  kick = Math.max(kick * 0.86, bass > 0.55 ? Math.min(1, (bass - 0.55) / 0.35) : 0);

  cacheEls();
  setOpacity(els.haze, "haze", 0.55 + energy * 0.45);
  setOpacity(els.grid, "grid", 0.08 + energy * 0.3, 0.008);
  setScale(els.mix, "mix", 0.05 + energy * 0.95);
  setScale(els.kick, "kick", 0.02 + kick * 0.98);
  setScale(els.vibe, "vibe", Math.max(0.05, Math.min(1, energy * 2.8 + kick * 0.3)));
}

export function startCyberTheme(ctx, master) {
  if (started || !ctx || !master) return;
  started = true;

  try {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.78;
    bins = new Uint8Array(analyser.frequencyBinCount);
    master.connect(analyser);
    // Silent sink so the analyser branch is always pulled by the graph.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    analyser.connect(sink).connect(ctx.destination);
  } catch {
    return;
  }

  root.classList.add("cyber-live");

  if (reducedMotion()) {
    paintStatic();
    return;
  }

  raf = requestAnimationFrame(frame);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf && analyser) {
      raf = requestAnimationFrame(frame);
    }
  });
}
