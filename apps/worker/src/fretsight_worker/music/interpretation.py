"""Turns what the interpreter said into the same terms as our own measurements.

The API has checked the answer, but it speaks in indexes into the evidence, and the evidence comes
from another part of the worker. So an index that does not exist is skipped, never trusted.
"""

from __future__ import annotations

from collections.abc import Sequence

from fretsight_worker.contracts import Bar, Interpretation, Section
from fretsight_worker.music.sections import section_list
from fretsight_worker.music.theory import parse_chord
from fretsight_worker.types import RawChord, RawNote

_UNCONFIRMED = 0.5
"""Confidence of a chord that our own model heard differently."""


_SURE_ENOUGH = 0.4


def sure_notes(notes: Sequence[RawNote]) -> list[RawNote]:
    """Without the notes the model itself doubts. Removes about a quarter of the false ones."""
    return [note for note in notes if note.confidence >= _SURE_ENOUGH]


def real_notes(notes: Sequence[RawNote], interpretation: Interpretation) -> list[RawNote]:
    """Without the notes that Astra or the model doubts: each finds false notes the other misses."""
    false = set(interpretation.falseNotes)
    return sure_notes([note for i, note in enumerate(notes) if i not in false])


def interpreted_chords(
    interpretation: Interpretation,
    beats_ms: Sequence[float],
    measured: Sequence[RawChord],
    bars: Sequence[Bar],
) -> list[RawChord]:
    """Its chords in audio time, each lasting until the next one or the end of the music.

    An answer without any chord says nothing about the harmony, so the measured ones stay.
    """
    starts = {c.startBeat: c.symbol for c in interpretation.chords if c.startBeat < len(beats_ms)}
    if not starts:
        return list(measured)
    end = max((bar.endMs for bar in bars if not bar.filler), default=bars[-1].endMs)
    changes = [(beats_ms[beat], symbol) for beat, symbol in sorted(starts.items())]
    stops = [at for at, _ in changes[1:]] + [end]
    return [
        RawChord(at, stop, symbol, _confidence(at, stop, symbol, measured))
        for (at, symbol), stop in zip(changes, stops, strict=True)
        if stop > at
    ]


def _confidence(start: float, end: float, symbol: str, measured: Sequence[RawChord]) -> float:
    """That of the measured chord it agrees with, up to extensions."""
    chord = parse_chord(symbol)
    agreeing = [
        heard.confidence
        for heard in measured
        if heard.start_ms < end and heard.end_ms > start and _alike(symbol, heard.symbol)
    ]
    return max([_UNCONFIRMED, *agreeing]) if chord else _UNCONFIRMED


def _alike(a: str, b: str) -> bool:
    first, second = parse_chord(a), parse_chord(b)
    if first is None or second is None:
        return False
    return (first.root, first.minor) == (second.root, second.minor)


def interpreted_sections(
    interpretation: Interpretation, beats_ms: Sequence[float], bars: Sequence[Bar]
) -> list[Section]:
    """Its sections, moved to the nearest bar line. Empty when it named none."""
    named: dict[int, str] = {}
    for section in sorted(interpretation.sections, key=lambda s: s.startBeat):
        name = section.name.strip()
        if name and section.startBeat < len(beats_ms):
            named[_nearest_bar(beats_ms[section.startBeat], bars)] = name
    if not named:
        return []
    starts = sorted(named)
    silent = all(bar.filler for bar in bars[: starts[0]])
    parts = [
        # Silence before the first section belongs to it. Music does not.
        (named[start], 0 if start == starts[0] and silent else start, end)
        for start, end in zip(starts, [*starts[1:], len(bars)], strict=True)
    ]
    if parts[0][1] > 0:
        parts.insert(0, ("Intro", 0, parts[0][1]))
    return section_list(parts)


def _nearest_bar(ms: float, bars: Sequence[Bar]) -> int:
    return min(bars, key=lambda bar: abs(bar.startMs - ms)).index
