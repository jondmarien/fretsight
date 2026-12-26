"""Moves detected notes and chords from audio time to the bar grid."""

from __future__ import annotations

import math
from bisect import bisect_right
from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from itertools import chain, islice, pairwise, takewhile
from statistics import median

from fretsight_worker.contracts import Bar, ChordEvent
from fretsight_worker.music.theory import MAX_SYMBOL, NO_CHORD, parse_chord
from fretsight_worker.music.timeline import bar_starts, bar_ticks
from fretsight_worker.types import (
    GRID_TICKS,
    TICKS_PER_QUARTER,
    TRIPLET_TICKS,
    GridNote,
    RawChord,
    RawNote,
)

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

_JITTER_MS = 25.0
"""How far a player is off the step they mean, as a standard deviation. With this, the costs below
are logarithms of odds. They were chosen on half of the players of GuitarSet and checked on the
others: docs/research/2026-12-26-triplets.md."""
_TRIPLET = 1.0
"""What every beat with a triplet costs, because most music has none ..."""
_GRID_CHANGE = 2.0
"""... and what each change between the two grids costs, because triplets come in runs."""
_LOST_NOTE = 3.0
"""Two attacks on one step, so that one of them cannot be written."""
_FAR_OFF = 9.0
"""The most that one attack can cost, so that a single stray one does not decide."""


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

    def beat_ms(self, beat: int) -> float:
        """How long a quarter note lasts, counted from the start of the song."""
        start = bisect_right(self._ticks, beat * TICKS_PER_QUARTER) - 1
        i = min(max(start, 0), len(self._times) - 2)
        return self._times[i + 1] - self._times[i]

    def bar_at(self, tick: int) -> int:
        return min(bisect_right(self.starts, tick), len(self.starts) - 1) - 1


@dataclass(frozen=True)
class _Attack:
    """Notes struck together."""

    at: float
    """Song tick."""
    notes: list[RawNote]


class _Grid:
    """Where notes can start and end: on sixteenths, or on thirds in the beats with a triplet."""

    def __init__(self, triplets: Collection[int], end: int) -> None:
        self._triplets = triplets
        self._end = end

    def around(self, tick: float) -> list[int]:
        """The places before and after a tick, without those outside the song."""
        return [place for place in self._step(tick) if 0 <= place < self._end]

    def end_of(self, start: int, length: float) -> int:
        """The nearest place where a note can end, and at least one step after its start."""
        before, after = self._step(start + length)
        nearest = before if start + length - before <= after - start - length else after
        return max(nearest, self._step(start)[1])

    def _step(self, tick: float) -> tuple[int, int]:
        """The last place at or before a tick, and the next one."""
        beat = math.floor(tick / TICKS_PER_QUARTER)
        size = TRIPLET_TICKS if beat in self._triplets else GRID_TICKS
        inside = math.floor((tick - beat * TICKS_PER_QUARTER) / size)
        before = beat * TICKS_PER_QUARTER + inside * size
        return before, before + size


def quantize_notes(notes: Sequence[RawNote], bars: Sequence[Bar]) -> list[GridNote]:
    """Snap notes to sixteenths or triplets, in order of time and pitch. Ghost notes are left out.

    Notes that ring into the next bar end at the bar line.
    """
    clock = Clock(bars)
    end_of_song = clock.starts[-1]
    attacks = [
        _Attack(clock.tick(min(n.start_ms for n in group)), group)
        for group in _together(remove_ghosts(notes))
    ]
    attacks = [a for a in attacks if -GRID_TICKS / 2 <= a.at <= end_of_song - GRID_TICKS / 4]
    grid = _Grid(_triplet_beats(attacks, bars, clock), end_of_song)

    loudest: dict[tuple[int, int], GridNote] = {}
    for attack, start in zip(attacks, _snap(attacks, grid), strict=True):
        bar = clock.bar_at(start)
        for note in attack.notes:
            length = clock.tick(note.end_ms) - attack.at
            end = min(grid.end_of(start, length), clock.starts[bar + 1])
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


def _triplet_beats(attacks: Sequence[_Attack], bars: Sequence[Bar], clock: Clock) -> set[int]:
    """The beats, counted from the start of the song, whose notes are clearly in thirds.

    Each beat asks how much more likely its attacks are on thirds than on sixteenths, when players
    miss the step they mean by `_JITTER_MS`. The best path through all beats then weighs that
    against the price of a triplet and of changing the grid. So a run needs less proof for each beat
    than a single triplet, and a beat inside a run follows its neighbours.
    """
    if any(bar.denominator != 4 for bar in bars):
        return set()  # In 6/8 the beats are thirds already.
    beats: dict[int, list[float]] = {}
    late = _delay(attacks)
    for attack in attacks:
        place = attack.at - late
        beat = math.floor(place / TICKS_PER_QUARTER + 1 / 12)
        beats.setdefault(beat, []).append(place / TICKS_PER_QUARTER - beat)
    if not beats:
        return set()

    best, back = (0.0, -math.inf), []
    span = range(min(beats), max(beats) + 1)
    for beat in span:
        odds = _odds_of_thirds(beats.get(beat, []), clock.beat_ms(beat)) - _TRIPLET
        straight, thirds = best
        back.append((straight < thirds - _GRID_CHANGE, thirds >= straight - _GRID_CHANGE))
        best = (
            max(straight, thirds - _GRID_CHANGE),
            max(thirds, straight - _GRID_CHANGE) + odds,
        )
    found = set()
    in_thirds = best[1] > best[0]
    for beat, came_from in zip(reversed(span), reversed(back), strict=True):
        # A beat with nothing inside looks the same either way.
        if in_thirds and max(beats.get(beat, [0.0])) > 1 / 12:
            found.add(beat)
        in_thirds = came_from[in_thirds]
    return found


def _delay(attacks: Sequence[_Attack]) -> float:
    """How far behind the beats the notes are throughout, in ticks."""
    off = [
        (a.at + TICKS_PER_QUARTER / 2) % TICKS_PER_QUARTER - TICKS_PER_QUARTER / 2 for a in attacks
    ]
    near = [ticks for ticks in off if abs(ticks) < GRID_TICKS / 2]
    return median(near) if near else 0.0


def _odds_of_thirds(places: Sequence[float], beat_ms: float) -> float:
    """Logarithm of the odds that these places in a beat, 0 to 1, are thirds and not sixteenths."""
    odds = _cost(places, 4, beat_ms) - _cost(places, 3, beat_ms)
    # Without its first third it may just as well be swing, which is written as straight eighths.
    return odds if any(round(place * 3) == 1 for place in places) else min(odds, 0.0)


def _cost(places: Sequence[float], parts: int, beat_ms: float) -> float:
    steps = [round(place * parts) for place in places]
    off = [
        (place - step / parts) * beat_ms / _JITTER_MS
        for place, step in zip(places, steps, strict=True)
    ]
    lost = len(steps) - len(set(steps))
    return sum(min(o * o / 2, _FAR_OFF) for o in off) + lost * _LOST_NOTE


def _snap(attacks: Sequence[_Attack], grid: _Grid) -> list[int]:
    """The place of every attack: near where it was played, in order, and apart if possible."""
    if not attacks:
        return []
    options = [grid.around(a.at) for a in attacks]
    costs = [
        [abs(a.at - place) / GRID_TICKS + _ODD_SIXTEENTH * _is_odd(place) for place in places]
        for a, places in zip(attacks, options, strict=True)
    ]
    total = costs[0]
    back: list[list[int]] = []
    for (before, after), cost in zip(pairwise(options), costs[1:], strict=True):
        choice, best = [], []
        for place, own in zip(after, cost, strict=True):
            reach = [
                math.inf if earlier > place else so_far + _SAME_SLOT * (earlier == place)
                for earlier, so_far in zip(before, total, strict=True)
            ]
            source = min(range(len(reach)), key=lambda i: reach[i])
            choice.append(source)
            best.append(reach[source] + own)
        back.append(choice)
        total = best
    index = min(range(len(total)), key=lambda i: total[i])
    places = [options[-1][index]]
    for choice, earlier in zip(reversed(back), reversed(options[:-1]), strict=True):
        index = choice[index]
        places.append(earlier[index])
    return places[::-1]


def _is_odd(place: int) -> bool:
    """A sixteenth that is not an eighth as well."""
    return place % GRID_TICKS == 0 and place // GRID_TICKS % 2 == 1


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
