"""Our chord symbols to Harte notation, which mir_eval scores."""

from __future__ import annotations

import re

_SYMBOL = re.compile(r"^([A-G][#b]?)([^/]*)(?:/([A-G][#b]?))?$")
_QUALITY = {
    "": "maj",
    "m": "min",
    "5": "5",
    "6": "maj6",
    "m6": "min6",
    "7": "7",
    "maj7": "maj7",
    "m7": "min7",
    "mmaj7": "minmaj7",
    "m(maj7)": "minmaj7",
    "9": "9",
    "maj9": "maj9",
    "m9": "min9",
    "dim": "dim",
    "dim7": "dim7",
    "m7b5": "hdim7",
    "aug": "aug",
    "+": "aug",
    "sus2": "sus2",
    "sus4": "sus4",
    "7sus4": "sus4(b7)",
}


def to_harte(symbol: str) -> str:
    """Unknown qualities become `X`, which mir_eval leaves out instead of guessing."""
    if symbol == "N.C.":
        return "N"
    match = _SYMBOL.match(symbol)
    if match is None:
        return "X"
    root, quality, _bass = match.groups()
    harte = _QUALITY.get(quality)
    return f"{root}:{harte}" if harte else "X"
