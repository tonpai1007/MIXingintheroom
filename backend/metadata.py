"""Canonical track metadata lookup via the MusicBrainz web service.

Best-effort: YouTube titles are noisy, so the title is cleaned of common
"official video" noise before the recording search. MusicBrainz requires a
descriptive User-Agent and politely limits requests to ~1/second.
"""
import json
import re
import threading
import time
import urllib.parse
import urllib.request

USER_AGENT = "YouTubeDJ/1.0 ( local personal DJ app )"
_ENDPOINT = "https://musicbrainz.org/ws/2/recording/"

_NOISE = re.compile(
    r"[\(\[]\s*(official|lyrics?|audio|video|visuali[sz]er|hd|4k|8k|mv|"
    r"remaster(?:ed)?|live|radio edit|extended mix)[^\)\]]*[\)\]]",
    re.IGNORECASE,
)

_throttle_lock = threading.Lock()
_last_request = 0.0


def _clean_title(title: str) -> str:
    cleaned = _NOISE.sub(" ", title or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -–—")
    return cleaned or (title or "").strip()


def _throttle() -> None:
    global _last_request
    with _throttle_lock:
        wait = 1.0 - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()


def _fetch(url: str) -> dict:
    _throttle()
    request = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=12) as response:
        return json.loads(response.read().decode("utf-8"))


def _artist_credit(recording: dict) -> str:
    parts = []
    for credit in recording.get("artist-credit", []) or []:
        if isinstance(credit, dict):
            name = credit.get("name") or (credit.get("artist") or {}).get("name", "")
            if name:
                parts.append(name)
        elif isinstance(credit, str):
            parts.append(credit)
    return "".join(parts).strip()


def _release(recording: dict) -> dict:
    releases = recording.get("releases") or []
    for release in releases:
        if release.get("title"):
            return release
    return {}


def search(title: str, artist: str = "") -> dict | None:
    """Return canonical metadata for the best matching recording, or None."""
    query_title = _clean_title(title)
    if not query_title:
        return None
    lucene = f'recording:"{query_title}"'
    if artist:
        lucene += f' AND artist:"{_clean_title(artist)}"'
    url = _ENDPOINT + "?" + urllib.parse.urlencode(
        {"query": lucene, "fmt": "json", "limit": 3}
    )
    data = _fetch(url)
    recordings = data.get("recordings") or []
    if not recordings:
        return None

    best = max(recordings, key=lambda r: int(r.get("score") or 0))
    release = _release(best)
    return {
        "mbid": best.get("id", ""),
        "title": best.get("title") or query_title,
        "artist": _artist_credit(best),
        "album": release.get("title", ""),
        "year": (release.get("date") or "")[:4],
        "score": int(best.get("score") or 0),
    }
