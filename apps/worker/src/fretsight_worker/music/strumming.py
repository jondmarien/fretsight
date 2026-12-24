"""An easier version for the strumming hand: whole chords in one pattern."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Literal

from fretsight_worker.contracts import Arrangement, Bar, ChordEvent, TabBar, TabBeat, Tuning
from fretsight_worker.music.patterns import (
    EIGHTH,
    Guitar,
    Pulse,
    Stretch,
    Style,
    ends,
    held_shapes,
    pulses,
)

PLAIN_STRUMMING = "Simple strumming"
RICH_STRUMMING = "Strumming in the song's rhythm"

type Stroke = Literal["down", "up"]

_FASTEST_EIGHTH_MS = 190.0
"""Faster eighths than this (about 158 BPM) become quarters."""
_UP_STROKE_STRINGS = 4
"""An up stroke only brushes the thin strings."""
_CHORD = 3
"""Notes struck together that count as a strum of the original."""

_SYNCOPATED: tuple[tuple[int, Stroke], ...] = (
    (0, "down"), (2, "down"), (3, "up"), (5, "up"), (6, "down"), (7, "up"),
)  # fmt: skip
"""Down, down-up, up-down-up: the folk strum, for a 4/4 bar on one chord."""
_STRAIGHT: dict[int, tuple[tuple[int, Stroke], ...]] = {
    1: ((0, "down"),),
    2: ((0, "down"),),
    3: ((0, "down"), (2, "down")),
    4: ((0, "down"), (2, "down"), (3, "up")),
    6: ((0, "down"), (2, "down"), (3, "up"), (4, "down"), (5, "up")),
}
_COMPOUND: dict[int, tuple[tuple[int, Stroke], ...]] = {
    1: ((0, "down"),),
    2: ((0, "down"),),
    3: ((0, "down"), (2, "up")),
    6: ((0, "down"), (3, "down"), (5, "up")),
}


def simple_strumming(
    original: Sequence[TabBar],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    tuning: Tuning,
    capo: int,
    *,
    style: Style | None = None,
) -> Arrangement:
    """One strumming pattern for the whole song, with a down stroke on every chord change.

    For a strummed song the strokes follow the original where it strums. For a fingerpicked one
    there are only down strokes on the beat.
    """
    guitar = Guitar(tuning, capo)
    rich = style == "strumming"
    song_pulses = pulses(bars, _FASTEST_EIGHTH_MS, slow=style == "fingerpicking")
    result = []
    for bar, pulse, stretches in zip(
        bars, song_pulses, held_shapes(chords, bars, song_pulses, guitar), strict=True
    ):
        struck = _struck_chords(original[bar.index], pulse) if rich else set()
        plan: list[tuple[int, tuple[Stroke, Stretch]]] = []
        for stretch in stretches:
            strokes = _as_played(struck, stretch, pulse) if struck else _pattern(stretch, pulse)
            plan += [(tick, (stroke, stretch)) for tick, stroke in strokes]
        beats = []
        for (tick, (stroke, stretch)), end in zip(plan, ends(plan, stretches, pulse), strict=True):
            beat_id = f"s-{bar.index}-{tick}"
            shape = stretch.shape
            strings = shape.sounding if stroke == "down" else shape.sounding[:_UP_STROKE_STRINGS]
            notes = [guitar.note(beat_id, s, shape.frets[s - 1] or 0, None) for s in strings]
            beats.append(
                TabBeat(id=beat_id, tick=tick, durationTicks=end - tick, strum=stroke, notes=notes)
            )
        result.append(TabBar(index=bar.index, beats=beats))
    name = RICH_STRUMMING if rich else PLAIN_STRUMMING
    return Arrangement(id="simple-strumming", name=name, bars=result)


def _pattern(stretch: Stretch, pulse: Pulse) -> list[tuple[int, Stroke]]:
    whole_bar = stretch.steps == 8 and not pulse.compound and pulse.step == EIGHTH
    sizes = [8] if whole_bar and stretch.tick == 0 else pulse.groups(stretch.steps)
    at = stretch.tick
    result: list[tuple[int, Stroke]] = []
    for size in sizes:
        patterns = _COMPOUND if pulse.compound else _STRAIGHT
        strokes = _SYNCOPATED if size == 8 else patterns[size]
        if pulse.step > EIGHTH:
            strokes = tuple((i, "down") for i in range(size))
        result += [(at + i * pulse.step, stroke) for i, stroke in strokes]
        at += size * pulse.step
    return result


def _struck_chords(bar: TabBar, pulse: Pulse) -> set[int]:
    """Where the original strums, or nothing when it hardly does in this bar."""
    ticks = {b.tick for b in bar.beats if len(b.notes) >= _CHORD and b.tick % pulse.step == 0}
    return ticks if len(ticks) > 1 else set()


def _as_played(struck: set[int], stretch: Stretch, pulse: Pulse) -> list[tuple[int, Stroke]]:
    """The strokes of the original. The hand keeps swinging, so the last part of a beat is an up."""
    end = stretch.tick + stretch.steps * pulse.step
    ticks = sorted({stretch.tick, *(t for t in struck if stretch.tick <= t < end)})
    per_beat = 1 if pulse.step > EIGHTH else 3 if pulse.compound else 2
    last = {t for t in ticks if per_beat > 1 and t // pulse.step % per_beat == per_beat - 1}
    return [(t, "up" if t in last and t != stretch.tick else "down") for t in ticks]
