"""Durable single-worker job queue backed by SQLite.

Heavy jobs (Demucs stem separation) are enqueued and executed on a background
thread. Clients poll GET /api/jobs/{id} for status and result. This replaces
asyncio.to_thread (which ties up a request) with a persistent queue, without
requiring an external Redis/RQ service.
"""
import threading
import uuid

import db

_handlers: dict = {}
_worker: threading.Thread | None = None
_start_lock = threading.Lock()
_wake = threading.Event()


def register(kind: str, fn) -> None:
    _handlers[kind] = fn


def enqueue(track_id: str, kind: str) -> dict:
    """Return an existing queued/running job for this track, or create one."""
    existing = db.find_active_job(track_id, kind)
    if existing:
        return existing
    _ensure_worker()
    job = db.create_job(uuid.uuid4().hex[:12], track_id, kind)
    _wake.set()
    return job


def get(job_id: str) -> dict | None:
    return db.get_job(job_id)


def start() -> None:
    """Start the worker at app startup so stale jobs are requeued."""
    _ensure_worker()


def _ensure_worker() -> None:
    global _worker
    with _start_lock:
        if _worker and _worker.is_alive():
            return
        db.requeue_stale_jobs()
        _worker = threading.Thread(target=_run, name="dj-worker", daemon=True)
        _worker.start()


def _run() -> None:
    while True:
        job = db.claim_next_job()
        if job is None:
            _wake.wait(timeout=2.0)
            _wake.clear()
            continue
        try:
            handler = _handlers.get(job["kind"])
            if handler is None:
                raise RuntimeError(f"No handler for job kind '{job['kind']}'")
            result = handler(job["track_id"])
            db.finish_job(job["id"], "done", result=result)
        except Exception as e:  # keep the worker alive on any job failure
            db.finish_job(job["id"], "error", error=str(e))
