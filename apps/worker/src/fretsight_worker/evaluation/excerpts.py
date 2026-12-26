"""Short pieces of songs by a whole band, with what every instrument plays in them."""

from __future__ import annotations

import random
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

from fretsight_worker.evaluation.guitarset import LabelledNote, Take

SECONDS = 30
ANY_STRING = 0
"""These labels do not say on which string a note was played."""
_SAME_ATTACK = 0.05


@dataclass(frozen=True)
class Excerpt(Take):
    """The notes are those of all guitars together."""

    guitars: int
    """How many guitar parts play in it. The same part recorded twice counts twice."""
    others: list[LabelledNote]
    """What the other instruments and the singer play. No drums."""
    stem: Path | None
    """The guitars alone, if the data set has them."""


def busiest(starts: Iterable[float], end: float) -> float:
    """The start of the `SECONDS` with a guitar note in most of them. The earliest, if several."""
    seconds = {int(start) for start in starts}
    last = max(0, int(end) - SECONDS)
    return float(
        max(
            range(last + 1),
            key=lambda first: (sum(first <= s < first + SECONDS for s in seconds), -first),
        )
    )


def together(parts: Iterable[Sequence[LabelledNote]]) -> list[LabelledNote]:
    """The notes of several guitars, once each: many songs have the same part left and right."""
    merged: list[LabelledNote] = []
    latest: dict[int, float] = {}
    for note in sorted((n for part in parts for n in part), key=lambda n: (n.start, n.midi)):
        pitch = round(note.midi)
        if pitch in latest and note.start - latest[pitch] <= _SAME_ATTACK:
            continue
        latest[pitch] = note.start
        merged.append(note)
    return merged


def cut(notes: Iterable[LabelledNote], first: float) -> list[LabelledNote]:
    """The notes that start in the excerpt, in its own time."""
    return [
        LabelledNote(n.start - first, min(n.end - first, float(SECONDS)), n.midi, n.string)
        for n in notes
        if first <= n.start < first + SECONDS
    ]


def cut_spans(
    spans: Iterable[tuple[float, float, str]], first: float
) -> tuple[list[tuple[float, float]], list[str]]:
    """Chords in the time of the excerpt, those at its edges shortened."""
    inside = [
        (max(start - first, 0.0), min(end - first, float(SECONDS)), label)
        for start, end, label in spans
        if end > first and start < first + SECONDS
    ]
    return [(start, end) for start, end, _ in inside], [label for _, _, label in inside]


def halves(names: Iterable[str], count: int, seed: int = 1) -> tuple[list[str], list[str]]:
    """`count` songs, split in one half to tune on and one that only ever gives the final score."""
    picked = random.Random(seed).sample(sorted(names), count)  # noqa: S311
    return sorted(picked[: count // 2]), sorted(picked[count // 2 :])
