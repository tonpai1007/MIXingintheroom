import React from "react";

export default function ToastStack({ error, busy, onDismissError }) {
  if (!error && !busy) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {error && (
        <div className="toast error">
          <span>{error}</span>
          <button onClick={onDismissError} aria-label="Dismiss error">×</button>
        </div>
      )}
      {busy && (
        <div className="toast busy">
          <span className="toast-pulse" aria-hidden="true" />
          <span>{busy}</span>
        </div>
      )}
    </div>
  );
}
