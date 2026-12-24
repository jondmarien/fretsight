"""The key of a song, from its chords and notes."""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from fretsight_worker.contracts import ChordEvent, Key
from fretsight_worker.music.theory import common_name, parse_chord, pitch_class
from fretsight_worker.types import TICKS_PER_QUARTER, GridNote

# How well each scale degree fits a key (Temperley's revision of Krumhansl and Kessler).
_PROFILES = {
    "major": np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0]),
    "minor": np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0]),
}
_ROOT = 2.0
"""The root says more about the key than the other chord tones."""
_HOME = 0.2
"""Songs start and, above all, end on the tonic chord."""
_CLEAR_LEAD = 0.25
"""A lead over the second-best key at which the answer is as good as certain."""


def find_key(chords: Sequence[ChordEvent], notes: Sequence[GridNote]) -> Key | None:
    """The best major or minor key, or None when there is nothing to go by."""
    heard = np.zeros(12)
    parsed = [(parse_chord(event.symbol), event.durationTicks) for event in chords]
    known = [(chord, length) for chord, length in parsed if chord]
    for chord, length in known:
        for tone in chord.tones:
            heard[tone] += length / TICKS_PER_QUARTER * (_ROOT if tone == chord.root else 1)
    if notes:
        played = np.zeros(12)
        for note in notes:
            played[note.midi % 12] += note.confidence
        # Notes only refine the picture that the chords give.
        share = 0.3 * heard.sum() if known else 1.0
        heard += played / max(played.sum(), 1e-9) * share
    if heard.sum() <= 0 or np.ptp(heard) == 0:
        return None

    scores: dict[tuple[int, str], float] = {}
    for mode, profile in _PROFILES.items():
        for tonic in range(12):
            scores[tonic, mode] = float(np.corrcoef(heard, np.roll(profile, tonic))[0, 1])
    if known:
        for chord, weight in ((known[0][0], _HOME / 2), (known[-1][0], _HOME)):
            scores[chord.root, "minor" if chord.minor else "major"] += weight
    ranked = sorted(scores, key=lambda key: (-round(scores[key], 9), key))
    tonic, mode = ranked[0]
    lead = scores[ranked[0]] - scores[ranked[1]]
    confidence = min(max(scores[ranked[0]], 0.0), 1.0) * (0.5 + 0.5 * min(lead / _CLEAR_LEAD, 1))
    return Key.model_validate(
        {
            "tonic": common_name(tonic, minor=mode == "minor"),
            "mode": mode,
            "confidence": round(confidence, 2),
        }
    )


def transpose_key(key: Key | None, semitones: int) -> Key | None:
    if key is None or semitones % 12 == 0:
        return key
    tonic = common_name(pitch_class(key.tonic) + semitones, minor=key.mode == "minor")
    return key.model_copy(update={"tonic": tonic})
