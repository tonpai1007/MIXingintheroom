import React, { useEffect, useRef } from "react";

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function Waveform({ peaks, position, duration, beats, onSeek, label = "Track position", disabled = false }) {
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
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(position)}
      aria-valuetext={`${clock(position)} of ${clock(duration)}`}
      onClick={(e) => {
        if (disabled) return;
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(((e.clientX - r.left) / r.width) * duration);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        const step = e.shiftKey ? 30 : 5;
        let target = null;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") target = position + step;
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown") target = position - step;
        else if (e.key === "Home") target = 0;
        if (target == null) return;
        e.preventDefault();
        onSeek(Math.max(0, Math.min(duration, target)));
      }}
    />
  );
}
