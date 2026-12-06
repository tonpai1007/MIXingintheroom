// In-browser audio export. MediaRecorder gives us WebM/Opus; these helpers
// decode it and re-encode to WAV (wav-encoder, MIT) or MP3 (lamejs, LGPL).
import wavEncoder from "wav-encoder";

function toInt16(float32) {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

async function decodeBlob(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  try {
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    ctx.close();
  }
}

export async function encodeWavBlob(audioBuffer) {
  const channelData = [];
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    channelData.push(audioBuffer.getChannelData(ch));
  }
  const wav = await wavEncoder.encode({
    sampleRate: audioBuffer.sampleRate,
    channelData,
  });
  return new Blob([wav], { type: "audio/wav" });
}

export async function encodeMp3Blob(audioBuffer, kbps = 192) {
  const mod = await import("@breezystack/lamejs");
  const Mp3Encoder = mod.Mp3Encoder || mod.default?.Mp3Encoder;
  if (!Mp3Encoder) throw new Error("lamejs Mp3Encoder unavailable");

  const channels = Math.min(2, audioBuffer.numberOfChannels);
  const encoder = new Mp3Encoder(channels, audioBuffer.sampleRate, kbps);
  const left = toInt16(audioBuffer.getChannelData(0));
  const right = channels > 1 ? toInt16(audioBuffer.getChannelData(1)) : null;

  const block = 1152;
  const chunks = [];
  for (let i = 0; i < left.length; i += block) {
    const l = left.subarray(i, i + block);
    const buf = right
      ? encoder.encodeBuffer(l, right.subarray(i, i + block))
      : encoder.encodeBuffer(l);
    if (buf.length) chunks.push(buf);
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(tail);
  return new Blob(chunks, { type: "audio/mpeg" });
}

// format: "webm" | "wav" | "mp3"
export async function transcode(blob, format) {
  if (format === "webm") return blob;
  const audio = await decodeBlob(blob);
  return format === "mp3" ? encodeMp3Blob(audio) : encodeWavBlob(audio);
}
