// Persist DJ session state to localStorage, mirrored into SQLite so a lost
// browser profile does not lose cues. All access is defensive by design.

const KEY = "youtubedj:v1";

export function loadState() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full / disabled — local copy just won't persist
  }
}

function mirrorState(state) {
  try {
    fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // backend offline — localStorage still has the state
  }
}

// Merge a patch into the stored state and write it back.
export function patchState(patch) {
  const state = { ...loadState(), ...patch };
  saveState(state);
  mirrorState(state);
}

// Load the server's copy, keeping newer local values on a fresh profile.
// A missing or unreachable backend is fine: local state stays authoritative.
export async function hydrateState() {
  try {
    const res = await fetch("/api/session");
    if (!res.ok) return;
    const remote = await res.json();
    if (!remote || typeof remote !== "object") return;
    const local = loadState();
    const merged = { ...remote };
    for (const [key, value] of Object.entries(local)) {
      merged[key] = value && typeof value === "object" && !Array.isArray(value)
        && remote[key] && typeof remote[key] === "object" && !Array.isArray(remote[key])
        ? { ...remote[key], ...value }
        : value;
    }
    saveState(merged);
    if (JSON.stringify(merged) !== JSON.stringify(remote)) mirrorState(merged);
  } catch {
    // offline — nothing to hydrate
  }
}
