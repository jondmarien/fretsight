"""The three arrangements of a song for one tuning and capo."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from fretsight_worker.contracts import Arrangement, Bar, ChordEvent, TabBar, Tuning
from fretsight_worker.music.fretting import Placed, Pluck, place
from fretsight_worker.music.guide import fit_shapes, guide_for
from fretsight_worker.music.simplify import simple_picking, simple_strumming
from fretsight_worker.music.tab import plucks, tab_bars
from fretsight_worker.music.timeline import bar_starts
from fretsight_worker.types import GridNote


@dataclass(frozen=True)
class Arranged:
    arrangements: list[Arrangement]
    chords: list[ChordEvent]
    """The same chords, now with a diagram each."""
    warnings: list[str]


def arrange(
    notes: Sequence[GridNote],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    tuning: Tuning,
    capo: int,
) -> Arranged:
    """Original, simple picking and simple strumming."""
    placed, shaped = assign(plucks(notes, bar_starts(bars)), chords, bars, tuning, capo)
    original = tab_bars(notes, placed.by_key, bars)
    return Arranged(
        all_three(original, shaped, bars, tuning, capo), shaped, range_warnings(placed, len(notes))
    )


def assign(
    notes: Sequence[Pluck],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    tuning: Tuning,
    capo: int,
) -> tuple[Placed, list[ChordEvent]]:
    """A string and fret for every note, and a diagram for every chord, chosen to fit each other."""
    starts = bar_starts(bars)
    shaped = fit_shapes(chords, starts, notes, tuning, capo)
    guide = guide_for(shaped, starts, notes, tuning, capo)
    return place(notes, tuning, capo, guide), shaped


def all_three(
    original: list[TabBar],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    tuning: Tuning,
    capo: int,
) -> list[Arrangement]:
    return [
        Arrangement(id="original", name="Original", bars=original),
        simple_picking(original, chords, bars, tuning, capo),
        simple_strumming(chords, bars, tuning, capo),
    ]


def range_warnings(placed: Placed, total: int) -> list[str]:
    """What had to change to make the notes playable, in plain words."""
    warnings = []
    if placed.moved:
        warnings.append(
            f"{len(placed.moved)} of {total} notes are outside the range of this tuning"
            " and were moved by an octave."
        )
    if placed.dropped:
        warnings.append(
            f"{len(placed.dropped)} of {total} notes were left out because one hand"
            " cannot play them together with the others."
        )
    return warnings
