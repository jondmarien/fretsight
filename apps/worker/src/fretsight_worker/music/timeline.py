"""Positions counted from the start of the song, so bar lines do not get in the way."""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Sequence
from itertools import accumulate

from fretsight_worker.contracts import Bar, ChordEvent
from fretsight_worker.types import TICKS_PER_QUARTER


def bar_ticks(bar: Bar) -> int:
    return bar.numerator * TICKS_PER_QUARTER * 4 // bar.denominator


def bar_starts(bars: Sequence[Bar]) -> list[int]:
    """Song tick at which each bar starts, plus the end of the last bar."""
    return [0, *accumulate(bar_ticks(bar) for bar in bars)]


class ChordTrack:
    """Which chord sounds at a song tick."""

    def __init__(self, chords: Sequence[ChordEvent], starts: Sequence[int]) -> None:
        placed = [(starts[c.bar] + c.tick, c) for c in chords if c.bar < len(starts) - 1]
        placed.sort(key=lambda item: item[0])
        self.starts = [start for start, _ in placed]
        self.chords = [chord for _, chord in placed]

    def index_at(self, tick: int) -> int | None:
        i = bisect_right(self.starts, tick) - 1
        if i < 0 or tick >= self.starts[i] + self.chords[i].durationTicks:
            return None
        return i

    def at(self, tick: int) -> ChordEvent | None:
        i = self.index_at(tick)
        return None if i is None else self.chords[i]
