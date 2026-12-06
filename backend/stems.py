"""Stem separation via Demucs. Splits a track into vocals + instrumental.

Demucs runs on CPU here (slow). Results are cached per track id so a track is
only separated once. Each stem is written as a mono 44.1k wav alongside the
original. Two-stems mode is used because acapella + instrumental are the
DJ-useful outputs and are much faster than full 4-stem separation.
"""
import re
import shutil
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg

import library

STEMS = ["vocals", "instrumental"]
STEMS_DIR = library.LIBRARY / "stems"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def _stems_dir(track_id: str) -> Path:
    d = STEMS_DIR / track_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def are_separated(track_id: str) -> bool:
    d = STEMS_DIR / track_id
    return all((d / f"{s}.wav").exists() for s in STEMS)


def separate(track_id: str) -> dict:
    """Run Demucs on a track and return a stem manifest. Cached after first run."""
    if are_separated(track_id):
        return _manifest(track_id)

    src = library.track_path(track_id)
    out_dir = _stems_dir(track_id)

    # Demucs writes to out_dir/htdemucs/<name>/<stem>.wav
    cmd = [
        sys.executable, "-m", "demucs",
        "--two-stems", "vocals",
        "-n", "htdemucs",
        "-o", str(out_dir),
        str(src),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=7200)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip()[-800:] or "demucs failed")

    # Locate the produced folder (named after the source file stem).
    folder = next(out_dir.glob(f"*/{src.stem}"), None)
    if folder is None:
        wavs = list(out_dir.rglob("*.wav"))
        if not wavs:
            raise RuntimeError("demucs produced no stems")
        folder = wavs[0].parent

    # Normalize into out_dir/<stem>.wav (mono 44.1k) for consistent serving.
    for wav in folder.glob("*.wav"):
        stem = "instrumental" if wav.stem == "no_vocals" else wav.stem
        if stem not in STEMS:
            continue
        dst = out_dir / f"{stem}.wav"
        subprocess.run(
            [FFMPEG, "-y", "-loglevel", "error", "-i", str(wav),
             "-ac", "1", "-ar", "44100", str(dst)],
            check=True, capture_output=True, timeout=300,
        )

    if not are_separated(track_id):
        raise RuntimeError("demucs did not produce both stems")

    # Remove demucs intermediate folders (whole tree, not per-file unlink).
    for child in out_dir.iterdir():
        if child.is_dir():
            shutil.rmtree(child, ignore_errors=True)

    return _manifest(track_id)


def _manifest(track_id: str) -> dict:
    d = STEMS_DIR / track_id
    return {
        "id": track_id,
        "stems": {s: f"/api/stems/{track_id}/{s}.wav" for s in STEMS
                  if (d / f"{s}.wav").exists()},
    }


def stem_path(track_id: str, stem: str) -> Path:
    if not re.match(r"^[\w-]+$", track_id) or stem not in STEMS:
        raise library.DownloadError("Invalid stem request")
    p = STEMS_DIR / track_id / f"{stem}.wav"
    if not p.exists():
        raise library.DownloadError("Stem not found")
    return p


def delete_stems(track_id: str) -> None:
    shutil.rmtree(STEMS_DIR / track_id, ignore_errors=True)