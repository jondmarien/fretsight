"""Model chord labels (`A:min7/b3`) to our symbols (`Am7/C`)."""

from __future__ import annotations

import re
from collections.abc import Iterable

from fretsight_worker.types import RawChord

NO_CHORD = "N.C."

_QUALITIES = {
    "": "",
    "maj": "",
    "min": "m",
    "dim": "dim",
    "aug": "aug",
    "5": "5",
    "sus2": "sus2",
    "sus4": "sus4",
    "sus4(b7)": "7sus4",
    "sus4(b7,9)": "9sus4",
    "6": "6",
    "maj6": "6",
    "min6": "m6",
    "7": "7",
    "maj7": "maj7",
    "min7": "m7",
    "minmaj7": "mMaj7",
    "dim7": "dim7",
    "hdim7": "m7b5",
    "maj(9)": "add9",
    "min(9)": "madd9",
    "9": "9",
    "maj9": "maj9",
    "min9": "m9",
    "11": "11",
    "maj11": "maj11",
    "min11": "m11",
    "13": "13",
    "maj13": "maj13",
    "min13": "m13",
}

_LETTERS = "CDEFGAB"
_NATURAL = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_MAJOR_SCALE = (0, 2, 4, 5, 7, 9, 11)
_SHARP_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
_FLAT_NAMES = ("C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B")

_LABEL = re.compile(
    r"(?P<root>[A-G][#b]?)(?::(?P<quality>[^/]*))?(?:/(?P<bass>(?P<shift>[#b]*)(?P<degree>\d+)))?"
)


def to_symbol(label: str) -> str:
    """Raises ValueError for a label outside the vocabulary: guessing would hide a model change."""
    if label in ("N", "X"):
        return NO_CHORD
    match = _LABEL.fullmatch(label)
    if match is None or (match["quality"] or "") not in _QUALITIES:
        raise ValueError(f"Unknown chord label {label!r}")
    root = match["root"]
    symbol = root + _QUALITIES[match["quality"] or ""]
    if match["bass"] is None:
        return symbol
    bass = _bass_note(root, match["shift"], int(match["degree"]))
    return symbol if bass == root else f"{symbol}/{bass}"


def _bass_note(root: str, shift: str, degree: int) -> str:
    """Spell a scale degree above the root: the b3 of A is C, the 3 of D is F#."""
    if not 1 <= degree <= 13:
        raise ValueError(f"Unknown bass degree {degree}")
    octaves, step = divmod(degree - 1, 7)
    semitones = octaves * 12 + _MAJOR_SCALE[step] + _accidental(shift)
    pitch = (_NATURAL[root[0]] + _accidental(root[1:]) + semitones) % 12

    letter = _LETTERS[(_LETTERS.index(root[0]) + step) % 7]
    distance = (pitch - _NATURAL[letter] + 6) % 12 - 6
    if abs(distance) <= 1:
        return letter + {-1: "b", 0: "", 1: "#"}[distance]
    # Double accidentals are correct on paper and unreadable on a chord sheet.
    return (_SHARP_NAMES if distance > 0 else _FLAT_NAMES)[pitch]


def _accidental(text: str) -> int:
    return text.count("#") - text.count("b")


def merge_repeats(chords: Iterable[RawChord]) -> list[RawChord]:
    """Join neighbours that ended up with the same symbol, weighting confidence by length."""
    merged: list[RawChord] = []
    for chord in chords:
        if chord.end_ms <= chord.start_ms:
            continue
        last = merged[-1] if merged else None
        if last is None or last.symbol != chord.symbol or last.end_ms != chord.start_ms:
            merged.append(chord)
            continue
        before, added = last.end_ms - last.start_ms, chord.end_ms - chord.start_ms
        confidence = (last.confidence * before + chord.confidence * added) / (before + added)
        merged[-1] = RawChord(last.start_ms, chord.end_ms, chord.symbol, confidence)
    return merged


def frames_to_chords(
    labels: list[str], confidence: list[float], frame_ms: float, duration_ms: float
) -> list[RawChord]:
    """One label (in our notation) per frame to a list of chords that ends with the audio."""
    return merge_repeats(
        RawChord(
            start_ms=min(index * frame_ms, duration_ms),
            end_ms=min((index + 1) * frame_ms, duration_ms),
            symbol=label,
            confidence=min(max(value, 0.0), 1.0),
        )
        for index, (label, value) in enumerate(zip(labels, confidence, strict=True))
    )
