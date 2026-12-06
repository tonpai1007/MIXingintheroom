// Camelot-wheel helpers: compatibility scoring and next-track suggestions.
// Mirrors the rules used by AutoMix and the backend harmonic module.

function parseCamelot(code) {
  if (!code) return null;
  const n = parseInt(code.slice(0, -1), 10);
  const letter = code.slice(-1).toUpperCase();
  if (!n || n < 1 || n > 12 || (letter !== "A" && letter !== "B")) return null;
  return { n, letter };
}

function keyMatchScore(a, b) {
  const ka = parseCamelot(a);
  const kb = parseCamelot(b);
  if (!ka || !kb) return 0;
  if (ka.n === kb.n && ka.letter === kb.letter) return 60;      // same key
  if (ka.n === kb.n) return 48;                                  // relative major/minor
  if (ka.letter === kb.letter) {
    const d = Math.abs(ka.n - kb.n);
    if (d === 1 || d === 11) return 44;                          // neighbouring
    if (d === 2 || d === 10) return 26;                          // energy boost
  }
  return 0;
}

export function isCompatible(a, b) {
  const score = keyMatchScore(a, b);
  return score >= 44;
}

export function suggestTracks(tracks, { camelot, bpm, exclude, limit = 6 } = {}) {
  if (!camelot) return [];
  const skip = exclude || new Set();
  const scored = [];
  for (const track of tracks) {
    if (skip.has(track.id)) continue;
    const keyScore = keyMatchScore(camelot, track.camelot);
    if (!keyScore) continue;
    const delta = bpm && track.bpm ? Math.abs(track.bpm - bpm) : null;
    const tempoScore = delta == null ? 0 : 28 * Math.max(0, 1 - delta / 18);
    scored.push({
      track,
      keyScore,
      bpmDelta: delta,
      score: keyScore + tempoScore + (track.bpm ? 4 : 0),
    });
  }
  scored.sort((a, b) => b.score - a.score || (a.track.title || "").localeCompare(b.track.title || ""));
  return scored.slice(0, limit);
}
