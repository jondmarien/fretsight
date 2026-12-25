"""Moves detected notes and chords from audio time to the bar grid."""

from __future__ import annotations

import math
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass, replace
from itertools import chain, islice, pairwise, takewhile
from statistics import median

from fretsight_worker.contracts import Bar, ChordEvent
from fretsight_worker.music.theory import MAX_SYMBOL, NO_CHORD, parse_chord
from fretsight_worker.music.timeline import bar_starts, bar_ticks
from fretsight_worker.types import GRID_TICKS, TICKS_PER_QUARTER, GridNote, RawChord, RawNote

LOWEST_NOTE, HIGHEST_NOTE = 33, 91
"""Beyond any guitar we support; notes outside are detection errors or other instruments."""

_STRUM_GAP_MS = 30.0
_STRUM_SPREAD_MS = 80.0
_SHORTEST_NOTE_MS = 40.0
_FAINTEST = 0.35
_OVERTONES = (12, 19, 24, 28, 31)
_OVERTONE_SHARE = 0.65
_HIGH_UP = 72
"""Above this, from fret 9 on the high E string, any quieter overtone goes: few notes up there are
real, and a single false one moves the whole hand. On GuitarSet it puts more notes on the right
string (0.538 to 0.565) and the notes stay as good; the same rule for all notes makes them worse."""
_ODD_SIXTEENTH = 0.08
"""Players are late or early far more often than they play an odd sixteenth."""
_SAME_SLOT = 0.3
"""Cost of putting two separate attacks on one grid step, in steps."""


class Clock:
    """Converts audio time to song ticks along the measured beats."""

    def __init__(self, bars: Sequence[Bar]) -> None:
        self.starts = bar_starts(bars)
        self._times: list[float] = []
        self._ticks: list[float] = []
        for bar, start in zip(bars, self.starts, strict=False):
            step = bar_ticks(bar) / bar.numerator
            self._times += bar.beatsMs
            self._ticks += [start + i * step for i in range(bar.numerator)]
        self._times.append(bars[-1].endMs)
        self._ticks.append(self.starts[-1])

    def tick(self, ms: float) -> float:
        """Song tick, extrapolated a little beyond both ends."""
        i = min(max(bisect_right(self._times, ms) - 1, 0), len(self._times) - 2)
        t0, t1 = self._times[i], self._times[i + 1]
        k0, k1 = self._ticks[i], self._ticks[i + 1]
        return k0 + (ms - t0) / max(t1 - t0, 1e-6) * (k1 - k0)

    def bar_at(self, tick: int) -> int:
        return min(bisect_right(self.starts, tick), len(self.starts) - 1) - 1


@dataclass(frozen=True)
class _Attack:
    """Notes struck together."""

    at: float
    """Grid steps from the start of the song."""
    notes: list[RawNote]


def quantize_notes(notes: Sequence[RawNote], bars: Sequence[Bar]) -> list[GridNote]:
    """Snap notes to sixteenths, in order of time and pitch. Ghost notes are left out.

    Notes that ring into the next bar end at the bar line.
    """
    clock = Clock(bars)
    end_of_song = clock.starts[-1]
    attacks = [
        _Attack(clock.tick(min(n.start_ms for n in group)) / GRID_TICKS, group)
        for group in _together(remove_ghosts(notes))
    ]
    last_step = end_of_song // GRID_TICKS - 1
    attacks = [a for a in attacks if -0.5 <= a.at <= last_step + 0.75]

    loudest: dict[tuple[int, int], GridNote] = {}
    for attack, step in zip(attacks, _snap(attacks, last_step), strict=True):
        start = step * GRID_TICKS
        bar = clock.bar_at(start)
        for note in attack.notes:
            length = (clock.tick(note.end_ms) / GRID_TICKS - attack.at) * GRID_TICKS
            steps = max(1, round(length / GRID_TICKS))
            end = min(start + steps * GRID_TICKS, clock.starts[bar + 1])
            snapped = GridNote(
                bar=bar,
                tick=start - clock.starts[bar],
                duration_ticks=end - start,
                midi=note.midi,
                confidence=min(max(note.confidence, 0.0), 1.0),
                string=note.string,
            )
            key = (start, note.midi)
            known = loudest.get(key)
            if known is None or snapped.confidence > known.confidence:
                loudest[key] = snapped
    return [loudest[key] for key in sorted(loudest)]


def _usable(notes: Sequence[RawNote]) -> list[RawNote]:
    """Notes that a guitar can play and that last long enough to be one."""
    return [
        n
        for n in notes
        if math.isfinite(n.start_ms)
        and math.isfinite(n.end_ms)
        and LOWEST_NOTE <= n.midi <= HIGHEST_NOTE
        and n.end_ms - n.start_ms >= _SHORTEST_NOTE_MS
    ]


def remove_ghosts(notes: Sequence[RawNote]) -> list[RawNote]:
    """Drop what a transcriber hears but nobody played: blips, very faint notes and overtones."""
    usable = _usable(notes)
    if not usable:
        return []
    # Quiet recordings get lower confidence throughout, so the limit follows the song.
    faintest = min(_FAINTEST, 0.5 * median(n.confidence for n in usable))
    kept = sorted(
        (n for n in usable if n.confidence >= faintest), key=lambda n: (n.start_ms, n.midi)
    )
    result: list[RawNote] = []
    sounding: list[RawNote] = []
    for i, note in enumerate(kept):
        at = note.start_ms + _STRUM_GAP_MS
        sounding = [n for n in sounding if n.end_ms > at]
        struck_next = takewhile(lambda n, at=at: n.start_ms <= at, islice(kept, i + 1, None))
        if not any(_is_overtone(note, low) for low in chain(sounding, struck_next)):
            result.append(note)
        sounding.append(note)
    return result


def _is_overtone(note: RawNote, low: RawNote) -> bool:
    share = 1.0 if note.midi > _HIGH_UP else _OVERTONE_SHARE
    quieter = note.confidence < share * low.confidence
    return quieter and note.midi - low.midi in _OVERTONES


def _together(notes: Sequence[RawNote]) -> list[list[RawNote]]:
    """Groups of notes struck as one, so a slow strum does not end up on two grid steps."""
    groups: list[list[RawNote]] = []
    for note in sorted(notes, key=lambda n: (n.start_ms, n.midi)):
        if (
            groups
            and note.start_ms - groups[-1][-1].start_ms <= _STRUM_GAP_MS
            and note.start_ms - groups[-1][0].start_ms <= _STRUM_SPREAD_MS
        ):
            groups[-1].append(note)
        else:
            groups.append([note])
    return groups


def _snap(attacks: Sequence[_Attack], last_step: int) -> list[int]:
    """The grid step of every attack: near where it was played, in order, and apart if possible."""
    if not attacks:
        return []
    options = [
        sorted({min(max(step, 0), last_step) for step in (math.floor(a.at), math.floor(a.at) + 1)})
        for a in attacks
    ]
    costs = [
        [abs(a.at - step) + _ODD_SIXTEENTH * (step % 2) for step in steps]
        for a, steps in zip(attacks, options, strict=True)
    ]
    total = costs[0]
    back: list[list[int]] = []
    for (before, after), cost in zip(pairwise(options), costs[1:], strict=True):
        choice, best = [], []
        for step, own in zip(after, cost, strict=True):
            reach = [
                math.inf if earlier > step else so_far + _SAME_SLOT * (earlier == step)
                for earlier, so_far in zip(before, total, strict=True)
            ]
            source = min(range(len(reach)), key=lambda i: reach[i])
            choice.append(source)
            best.append(reach[source] + own)
        back.append(choice)
        total = best
    index = min(range(len(total)), key=lambda i: total[i])
    steps = [options[-1][index]]
    for choice, earlier in zip(reversed(back), reversed(options[:-1]), strict=True):
        index = choice[index]
        steps.append(earlier[index])
    return steps[::-1]


def snap_chords(chords: Sequence[RawChord], bars: Sequence[Bar]) -> list[ChordEvent]:
    """Chord changes on beats, split at bar lines, one event per chord and bar.

    A chord lasts until the next one starts. The diagram is added when the tuning is known.
    """
    clock = Clock(bars)
    beat_ticks = [TICKS_PER_QUARTER * 4 // bar.denominator for bar in bars]
    changes: dict[int, tuple[float, RawChord]] = {}
    usable = [c for c in chords if math.isfinite(c.start_ms) and math.isfinite(c.end_ms)]
    for chord in sorted(usable, key=lambda c: (c.start_ms, c.end_ms)):
        start = _to_beat(clock, chord.start_ms, beat_ticks)
        length = chord.end_ms - chord.start_ms
        # Two changes on one beat: the longer chord is the one worth playing.
        if start < clock.starts[-1] and (start not in changes or length > changes[start][0]):
            changes[start] = (length, chord)

    spans: list[tuple[int, int, RawChord]] = []
    for start, following in pairwise([*sorted(changes), clock.starts[-1]]):
        chord = changes[start][1]
        own_end = _to_beat(clock, chord.end_ms, beat_ticks)
        end = min(following, max(own_end, start + beat_ticks[clock.bar_at(start)]))
        if spans and _same(spans[-1][2], chord) and spans[-1][1] == start:
            first, _, louder = spans.pop()
            best = max(louder, chord, key=lambda c: c.confidence)
            spans.append((first, end, replace(chord, confidence=best.confidence)))
        else:
            spans.append((start, end, chord))
    return [event for start, end, chord in spans for event in _per_bar(clock, start, end, chord)]


def _to_beat(clock: Clock, ms: float, beat_ticks: Sequence[int]) -> int:
    tick = min(max(clock.tick(ms), 0.0), clock.starts[-1])
    bar = clock.bar_at(int(tick))
    start, step = clock.starts[bar], beat_ticks[bar]
    return min(start + round((tick - start) / step) * step, clock.starts[bar + 1])


def _same(a: RawChord, b: RawChord) -> bool:
    return _symbol(a) == _symbol(b)


def _symbol(chord: RawChord) -> str:
    return (
        chord.symbol if parse_chord(chord.symbol) and len(chord.symbol) <= MAX_SYMBOL else NO_CHORD
    )


def _per_bar(clock: Clock, start: int, end: int, chord: RawChord) -> list[ChordEvent]:
    events = []
    while start < end:
        bar = clock.bar_at(start)
        stop = min(end, clock.starts[bar + 1])
        tick = start - clock.starts[bar]
        events.append(
            ChordEvent(
                id=f"c-{bar}-{tick}",
                bar=bar,
                tick=tick,
                durationTicks=stop - start,
                symbol=_symbol(chord),
                confidence=min(max(chord.confidence, 0.0), 1.0),
                shape=None,
                edited=False,
            )
        )
        start = stop
    return events
