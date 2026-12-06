// Persist DJ session state to localStorage. All access is defensive so a
// corrupt or unavailable store can never break the app.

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
    // storage full / disabled — session just won't persist
  }
}

// Merge a patch into the stored state and write it back.
export function patchState(patch) {
  saveState({ ...loadState(), ...patch });
}
