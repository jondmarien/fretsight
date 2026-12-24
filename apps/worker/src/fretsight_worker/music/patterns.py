"""What the two easier versions share: one held shape per chord and one pulse for the whole song."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import groupby
from statistics import median
from typing import Literal

from fretsight_worker.contracts import Bar, ChordEvent, TabNote, Tuning
from fretsight_worker.music.tab import Finger
from fretsight_worker.music.timeline import ChordTrack, bar_starts, bar_ticks
from fretsight_worker.music.voicings import Voicing, easy_voicing
from fretsight_worker.types import TICKS_PER_QUARTER

type Style = Literal["fingerpicking", "strumming", "mixed"]
"""How the song is played. It decides which of the easier versions keeps more of the song."""

EIGHTH = TICKS_PER_QUARTER // 2


@dataclass(frozen=True)
class Guitar:
    tuning: Tuning
    capo: int

    def open_pitch(self, string: int) -> int:
        return self.tuning.strings[string - 1] + self.capo

    def note(self, beat_id: str, string: int, fret: int, finger: Finger | None) -> TabNote:
        return TabNote(
            id=f"{beat_id}-{string}",
            string=string,
            fret=fret,
            midi=self.open_pitch(string) + fret,
            confidence=1,
            finger=finger,
            technique=None,
            letRing=True,
            edited=False,
        )


@dataclass(frozen=True)
class Pulse:
    step: int
    """Ticks between two notes of a pattern."""
    compound: bool
    """6/8 and friends, felt in threes."""

    def groups(self, steps: int) -> list[int]:
        """Split a stretch into lengths that have a pattern."""
        if self.compound:
            sixes, rest = divmod(steps, 6)
            tail = [3, rest - 3] if rest > 3 else [rest]
            sizes = [6] * sixes + tail
        else:
            # Six straight eighths are a 3/4 bar, not four and a stray two.
            head = [6] if steps % 4 == 2 and steps > 2 else []
            fours, rest = divmod(steps - sum(head), 4)
            sizes = head + [4] * fours + [rest]
        return [size for size in sizes if size]


@dataclass(frozen=True)
class Stretch:
    """Part of a bar on one chord."""

    tick: int
    steps: int
    shape: Voicing


def pulses(bars: Sequence[Bar], fastest_ms: float, *, slow: bool = False) -> list[Pulse]:
    """The pulse of every bar: eighths, or something slower when those would be too fast.

    Decided once for the song, so the pattern does not change when the tempo drifts a little.
    """
    steps = [_step_ms(bar) for bar in bars if not bar.filler] or [_step_ms(bar) for bar in bars]
    too_fast = median(steps) < fastest_ms
    return [_pulse(bar, too_fast=too_fast, slow=slow) for bar in bars]


def _step_ms(bar: Bar) -> float:
    return (bar.endMs - bar.startMs) * EIGHTH / bar_ticks(bar)


def _pulse(bar: Bar, *, too_fast: bool, slow: bool) -> Pulse:
    ticks = bar_ticks(bar)
    compound = bar.denominator == 8 and bar.numerator % 3 == 0
    step = EIGHTH if ticks % EIGHTH == 0 else EIGHTH // 2
    slower = 3 * EIGHTH if compound else 2 * EIGHTH
    if (too_fast or (slow and not compound)) and ticks % slower == 0:
        step = slower
    return Pulse(step, compound and step == EIGHTH)


def held_shapes(
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    song_pulses: Sequence[Pulse],
    guitar: Guitar,
) -> list[list[Stretch]]:
    """For every bar, the shapes to hold and for how long. Filler bars and N.C. have none."""
    starts = bar_starts(bars)
    track = ChordTrack(chords, starts)
    shapes = {c.symbol: easy_voicing(c.symbol, guitar.tuning, guitar.capo) for c in track.chords}
    result = []
    for bar, pulse in zip(bars, song_pulses, strict=True):
        ticks = [] if bar.filler else range(0, bar_ticks(bar), pulse.step)
        held = []
        for tick in ticks:
            chord = track.at(starts[bar.index] + tick)
            held.append((tick, shapes[chord.symbol] if chord else None))
        stretches = []
        for shape, group in groupby(held, key=lambda item: item[1]):
            at = [tick for tick, _ in group]
            if shape:
                stretches.append(Stretch(at[0], len(at), shape))
        result.append(stretches)
    return result


def ends(
    plan: Sequence[tuple[int, object]], stretches: Sequence[Stretch], pulse: Pulse
) -> list[int]:
    """Each beat lasts until the next one, but not into a part without a chord."""
    stops = [s.tick + s.steps * pulse.step for s in stretches]
    ticks = [tick for tick, _ in plan]
    return [min(edge for edge in [*stops, *ticks] if edge > tick) for tick in ticks]
