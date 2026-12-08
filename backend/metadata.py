"""Canonical track metadata lookup via the MusicBrainz web service.

Best-effort: YouTube titles are noisy, so the title is cleaned of common
"official video" noise before the recording search. MusicBrainz requires a
descriptive User-Agent and politely limits requests to ~1/second.
"""
import difflib
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

USER_AGENT = "MIXintheroom/1.0 ( local personal DJ app )"
_ENDPOINT = "https://musicbrainz.org/ws/2/recording/"

_NOISE = re.compile(
    r"[\(\[]\s*(official|lyrics?|audio|video|visuali[sz]er|hd|4k|8k|mv|"
    r"remaster(?:ed)?|live|radio edit|extended mix)[^\)\]]*[\)\]]",
    re.IGNORECASE,
)

_throttle_lock = threading.Lock()
_last_request = 0.0


_TAG_TAIL = re.compile(r"\s*[\[(][^\])]*[\])]\s*$")
_CREDIT = re.compile(r"^(.{2,48}?)\s+-\s+(.+)$")


def _clean_title(title: str) -> str:
    cleaned = _NOISE.sub(" ", title or "")
    cleaned = _TAG_TAIL.sub(" ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -–—")
    return cleaned or (title or "").strip()


def _split_credit(title: str) -> tuple[str, str]:
    """Split YouTube's `Artist - Title` form into (title, artist)."""
    cleaned = _clean_title(title)
    match = _CREDIT.match(cleaned)
    if match:
        return match.group(2).strip(), match.group(1).strip()
    return cleaned, ""


def _throttle() -> None:
    global _last_request
    with _throttle_lock:
        wait = 1.0 - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()


def _fetch(url: str, attempts: int = 3) -> dict:
    request = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"}
    )
    for attempt in range(1, attempts + 1):
        _throttle()
        try:
            with urllib.request.urlopen(request, timeout=12) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            # MusicBrainz is often briefly overloaded; back off and retry.
            if e.code in (429, 500, 502, 503, 504) and attempt < attempts:
                time.sleep(2.0 * attempt)
                continue
            raise
        except urllib.error.URLError:
            if attempt < attempts:
                time.sleep(2.0 * attempt)
                continue
            raise
    return {}


def _artist_credit(recording: dict) -> str:
    parts = []
    for credit in recording.get("artist-credit", []) or []:
        if isinstance(credit, dict):
            name = credit.get("name") or (credit.get("artist") or {}).get("name", "")
            join = credit.get("joinphrase") or ""
        else:
            name, join = credit, ""
        if name:
            parts.append((name, join))
    text = ""
    for i, (name, join) in enumerate(parts):
        text += name + (join or ", " if i < len(parts) - 1 else "")
    return text.strip()


def _release(recording: dict) -> dict:
    releases = recording.get("releases") or []
    for release in releases:
        if release.get("title"):
            return release
    return {}


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]", " ", (text or "").lower()).strip()


def _title_ok(query: str, candidate: str) -> bool:
    return difflib.SequenceMatcher(None, _norm(query), _norm(candidate)).ratio() >= 0.75


def _artist_ok(local: str, candidate: str) -> bool:
    """Accept when the local artist and the candidate share a meaningful token."""
    local_tokens = {t for t in _norm(local).split() if len(t) > 2}
    cand_tokens = set(_norm(candidate).split())
    return bool(local_tokens & cand_tokens)


def _pick(query_title: str, artist: str, recordings: list) -> dict | None:
    """Accept only a strong title match from the expected artist."""

    def usable(r: dict) -> bool:
        if int(r.get("score") or 0) < 70:
            return False
        if not _title_ok(query_title, r.get("title", "")):
            return False
        if artist and not _artist_ok(artist, _artist_credit(r)):
            return False
        return True

    candidates = [r for r in recordings if usable(r)]
    if not candidates:
        return None

    best = max(
        candidates,
        key=lambda r: (
            int(r.get("score") or 0),
            difflib.SequenceMatcher(None, _norm(query_title), _norm(r.get("title", ""))).ratio(),
        ),
    )
    release = _release(best)
    return {
        "mbid": best.get("id", ""),
        "title": best.get("title") or query_title,
        "artist": _artist_credit(best),
        "album": release.get("title", ""),
        "year": (release.get("date") or "")[:4],
        "score": int(best.get("score") or 0),
    }


def search(title: str, artist: str = "", uploader: str = "") -> dict | None:
    """Return canonical metadata for the best matching recording, or None.

    YouTube titles often carry the artist inline and uploader names are often
    channels, so try each artist clue in turn before giving up. A title-only
    lookup is unsafe when a real artist is known: it finds same-title songs by
    unrelated artists.
    """
    query_title, from_title = _split_credit(title)
    if not query_title:
        return None

    tried = set()
    for name in (from_title, artist, uploader):
        key = _norm(name)
        if not key or key in tried:
            continue
        tried.add(key)
        found = _pick(query_title, name, _search_records(query_title, name))
        if found:
            return found

    if not tried:
        return _pick(query_title, "", _search_records(query_title, ""))
    return None


def _search_records(query_title: str, artist: str) -> list:
    lucene = f'recording:"{query_title}"'
    if artist:
        lucene += f' AND artist:"{_clean_title(artist)}"'
    url = _ENDPOINT + "?" + urllib.parse.urlencode(
        {"query": lucene, "fmt": "json", "limit": 3}
    )
    return _fetch(url).get("recordings") or []
