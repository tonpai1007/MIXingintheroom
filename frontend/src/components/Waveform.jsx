import React, { useEffect, useRef } from "react";

export default function Waveform({ peaks, position, duration, beats, onSeek }) {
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
