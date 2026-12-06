"""Harmonic mixing: Camelot wheel mapping and compatible-key detection.

The Camelot wheel assigns each musical key a code like "8B" (C major) or "5A"
(A minor). Two keys mix harmonically when their codes are adjacent on the wheel:
  - same number, same letter (e.g. 8B -> 8B)
  - same number, switch A/B (relative major/minor, e.g. 8B <-> 8A)
  - +/-1 number, same letter (e.g. 8B -> 7B or 9B)
"""

# Number + letter for each (pitch class, mode).
# Numbering follows the Camelot wheel standard.
_MAJOR = {
    "C": "8B", "G": "9B", "D": "10B", "A": "11B", "E": "12B",
    "B": "1B", "F#": "2B", "C#": "3B", "G#": "4B", "D#": "5B",
    "A#": "6B", "F": "7B",
}
_MINOR = {
    "A": "8A", "E": "9A", "B": "10A", "F#": "11A", "C#": "12A",
    "G#": "1A", "D#": "2A", "A#": "3A", "F": "4A", "C": "5A",
    "G": "6A", "D": "7A",
}


def to_camelot(key: str) -> str | None:
    """Convert an analysis key string like 'C# maj' / 'A min' to a Camelot code."""
    if not key:
        return None
    parts = key.split()
    if len(parts) != 2:
        return None
    tonic, mode = parts[0], parts[1].lower()
    table = _MAJOR if mode.startswith("maj") else _MINOR
    return table.get(tonic)


def camelot_number(code: str) -> int | None:
    if not code:
        return None
    try:
        return int(code[:-1])
    except ValueError:
        return None


def is_harmonic(code_a: str | None, code_b: str | None) -> bool:
    """True if two Camelot codes are adjacent on the wheel (harmonic mix)."""
    if not code_a or not code_b:
        return False
    if code_a == code_b:
        return True
    na, nb = camelot_number(code_a), camelot_number(code_b)
    la, lb = code_a[-1], code_b[-1]
    if na is None or nb is None:
        return False
    # Relative major/minor: same number, swap A/B.
    if na == nb and la != lb:
        return True
    # Neighboring number on the wheel (wrap 12 <-> 1), same letter.
    if la == lb:
        diff = abs(na - nb)
        if diff == 1 or diff == 11:
            return True
    return False


def energy_boost(code_a: str | None, code_b: str | None) -> int:
    """Semitones to shift deck B to match deck A harmonically (rough guide).

    Returns 0 when already harmonic, otherwise a small +/- shift suggestion.
    This is a coarse aid, not a precise pitch calculation.
    """
    if is_harmonic(code_a, code_b):
        return 0
    na, nb = camelot_number(code_a), camelot_number(code_b)
    if na is None or nb is None:
        return 0
    diff = na - nb
    if diff > 6:
        diff -= 12
    if diff < -6:
        diff += 12
    return diff