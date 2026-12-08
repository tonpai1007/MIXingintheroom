"""Stem separation via pretrained AI models (audio-separator) with Demucs fallback.

Splits a track into vocals + instrumental. The default model is a RoFormer
from Ultimate Vocal Remover (better vocal separation than htdemucs, slower on
CPU). Results are cached per track id so a track is only separated once. Each
stem is written as a mono 44.1k wav alongside the original.

Set STEM_MODEL to any model name supported by `audio-separator --list_models`,
e.g. vocals_mel_band_roformer.ckpt (default), model_bs_roformer_ep_317_sdr_12.9755.ckpt,
or htdemucs.yaml to force Demucs through audio-separator.
"""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg

import library

STEMS = ["vocals", "instrumental"]
STEMS_DIR = library.LIBRARY / "stems"
STEM_MODELS_DIR = library.LIBRARY / "stems" / "models"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()

# Pretrained model used by audio-separator for separation. Override with the
# STEM_MODEL environment variable. See `audio-separator --list_models` for
# available options (models are downloaded on first use).
STEM_MODEL = os.environ.get("STEM_MODEL", "vocals_mel_band_roformer.ckpt")


def _stems_dir(track_id: str) -> Path:
    d = STEMS_DIR / track_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def _models_dir() -> Path:
    STEM_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    return STEM_MODELS_DIR


def _separator_available() -> bool:
    try:
        import audio_separator.separator  # noqa: F401
        return True
    except Exception:
        return False


def _find_output_file(produced, aliases):
    """Return the produced file whose stem contains any alias (case-insensitive)."""
    for alias in aliases:
        for name, path in produced.items():
            if alias in name:
                return path
    return None


def _to_mono_wav(src: Path, dst: Path) -> None:
    """Convert any stereo/mono audio to mono 44.1k PCM wav."""
    subprocess.run(
        [FFMPEG, "-y", "-loglevel", "error", "-i", str(src),
         "-ac", "1", "-ar", "44100", str(dst)],
        check=True, capture_output=True, timeout=300,
    )


def _separate_with_audio_separator(src: Path, out_dir: Path) -> None:
    from audio_separator.separator import Separator

    separator = Separator(
        output_dir=str(out_dir),
        model_file_dir=str(_models_dir()),
        output_format="WAV",
    )
    separator.load_model(model_filename=STEM_MODEL)
    output_files = separator.separate(str(src))

    # Produced files may be named like <track>_Vocals.wav; match loosely.
    produced = {Path(p).stem.lower(): Path(p) for p in output_files}
    name_map = {
        "vocals": ["vocals"],
        "instrumental": ["instrumental", "no_vocals", "inst", "other"],
    }
    for stem, aliases in name_map.items():
        matched = _find_output_file(produced, aliases)
        if matched is None:
            continue
        dst = out_dir / f"{stem}.wav"
        if matched.resolve() != dst.resolve():
            _to_mono_wav(matched, dst)
            matched.unlink(missing_ok=True)


def _separate_with_demucs(src: Path, out_dir: Path) -> None:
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

    for wav in folder.glob("*.wav"):
        stem = "instrumental" if wav.stem == "no_vocals" else wav.stem
        if stem not in STEMS:
            continue
        dst = out_dir / f"{stem}.wav"
        if wav.resolve() != dst.resolve():
            _to_mono_wav(wav, dst)

    # Remove demucs intermediate folders (whole tree, not per-file unlink).
    for child in out_dir.iterdir():
        if child.is_dir():
            shutil.rmtree(child, ignore_errors=True)


def are_separated(track_id: str) -> bool:
    d = STEMS_DIR / track_id
    return all((d / f"{s}.wav").exists() for s in STEMS)


def separate(track_id: str) -> dict:
    """Separate a track into vocals + instrumental. Cached after first run.

    Tries audio-separator (configurable STEM_MODEL) first, falls back to the
    bundled Demucs CLI if audio-separator is unavailable or fails.
    """
    if are_separated(track_id):
        return _manifest(track_id)

    src = library.track_path(track_id)
    out_dir = _stems_dir(track_id)

    last_error = None
    if _separator_available():
        try:
            _separate_with_audio_separator(src, out_dir)
        except Exception as e:
            last_error = e

    if not are_separated(track_id):
        try:
            _separate_with_demucs(src, out_dir)
        except Exception as e:
            if last_error:
                raise RuntimeError(
                    f"audio-separator failed ({last_error}); demucs also failed ({e})"
                ) from e
            raise

    if not are_separated(track_id):
        raise RuntimeError("stem separation did not produce both stems")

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
