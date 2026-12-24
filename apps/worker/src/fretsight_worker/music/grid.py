"""Bars from detected beats.

Beat trackers miss beats in quiet passages, put downbeats on the wrong beat now and then, and say
nothing about the silence around the music. This module turns that into bars that cover the whole
recording without gaps.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise
from statistics import median

import numpy as np

from fretsight_worker.contracts import Bar, SyncPoint
from fretsight_worker.types import BeatGrid, RawNote, StageError

MAX_BARS = 2000
MAX_SYNC_POINTS = 4000
_FALLBACK_BEAT_MS = 500.0
_FASTEST_BEAT_MS = 150.0
_SLOWEST_BEAT_MS = 2500.0
_METERS = (2, 3, 4, 5, 6, 7)
_METER_CHANGE = 1.5
"""A change of meter has to explain this many extra downbeats, so one stray downbeat is ignored
but an inserted 2/4 bar is found."""
_UNMARKED_BAR = 0.6
"""A bar of the usual length that starts where the tracker heard no downbeat."""
_UNUSUAL_METER = 0.05
_PICKUP_BEAT = 0.05
_EIGHTH_BEAT_MS = 400.0
"""Six beats per bar faster than this are the eighths of 6/8, not quarters."""
_DRIFT_MS = 25.0
"""A beat this far from where even spacing puts it gets its own sync point."""


@dataclass(frozen=True)
class _Measure:
    """One bar as beat times; `end` is the start of the next bar."""

    beats: list[float]
    end: float
    filler: bool = False


def build_bars(
    grid: BeatGrid, duration_ms: float, notes: Sequence[RawNote] = ()
) -> tuple[list[Bar], list[SyncPoint], float]:
    """Bars, sync points and the tempo in quarter notes per minute.

    `notes` is optional and tells 6/8 and 12/8 apart from 2/4 and 4/4 when the tracker counts only
    the main pulse, and silence from music that starts before the first beat.
    """
    duration_ms = max(duration_ms, 1.0) if math.isfinite(duration_ms) else 1.0
    beats = _clean(grid.beats_ms, duration_ms)
    if len(beats) < 2:
        measures, meter, pulse = _without_beats(beats, duration_ms), 4, _FALLBACK_BEAT_MS
    else:
        beats = _fill_gaps(beats)
        pulse = median(b - a for a, b in pairwise(beats))
        measures, meter = _measures(beats, grid.downbeats_ms, pulse, duration_ms)

    triplets = _is_compound(notes, beats) and meter <= 4
    if triplets:
        measures = [_split_beats(m, 3) for m in measures]
        pulse /= 3
    eighths = triplets or (meter == 6 and pulse < _EIGHTH_BEAT_MS)
    if len(measures) > MAX_BARS:
        raise StageError("too_long", f"The song has more than {MAX_BARS} bars.")

    onsets = np.sort(np.array([n.start_ms for n in notes], dtype=float))
    bars = [
        _bar(i, m, 8 if eighths else 4, silent=m.filler and not _any_between(onsets, m))
        for i, m in enumerate(measures)
    ]
    tempo = 60_000 / (pulse * (2 if eighths else 1))
    return bars, _sync_points(bars), round(min(max(tempo, 20.0), 400.0), 2)


def _clean(times: Sequence[float], duration_ms: float) -> list[float]:
    """Sorted times inside the recording, without doubles."""
    kept: list[float] = []
    for time in sorted(float(t) for t in times if math.isfinite(t)):
        if 0 <= time < duration_ms and (not kept or time - kept[-1] >= _FASTEST_BEAT_MS):
            kept.append(time)
    return kept


def _fill_gaps(beats: list[float]) -> list[float]:
    """Add the beats a tracker skipped, at the pace of the beats around the gap."""
    steps = np.diff(beats)
    typical = float(np.median(steps))
    filled = [beats[0]]
    for i, (before, after) in enumerate(pairwise(beats)):
        near = steps[max(0, i - 8) : i + 9]
        pace = float(np.median(near)) if len(near) >= 5 else typical
        # A slow end or a pause of a beat is music, so only clear multiples are filled.
        count = round((after - before) / min(pace, _SLOWEST_BEAT_MS))
        if count >= 2 and (after - before) / pace > 1.75:
            filled += [before + (after - before) * k / count for k in range(1, count)]
        filled.append(after)
    return filled


def _without_beats(beats: list[float], duration_ms: float) -> list[_Measure]:
    """An even 120 BPM grid through the only beat there is, if any."""
    bar = 4 * _FALLBACK_BEAT_MS
    first = beats[0] % bar if beats else 0.0
    count = max(1, math.ceil((duration_ms - first) / bar - 0.05))
    starts = [first + i * bar for i in range(count)]
    measures = [_even(start, start + bar, 4) for start in starts]
    return _lead_in(first, 4, _FALLBACK_BEAT_MS) + measures


def _measures(
    beats: list[float], downbeats: Sequence[float], pulse: float, duration_ms: float
) -> tuple[list[_Measure], int]:
    marked = _marked_beats(beats, downbeats, pulse)
    meter = _usual_meter(marked)
    first, lengths = _bar_lengths(len(beats), marked, meter)

    measures = _start(beats, first, meter, pulse)
    index = first
    for length in lengths[:-1]:
        measures.append(_Measure(beats[index : index + length], beats[index + length]))
        index += length
    measures += _ending(
        beats[index:], lengths[-1], meter, pulse, duration_ms, only_bar=not measures
    )
    return measures, meter


def _marked_beats(beats: list[float], downbeats: Sequence[float], pulse: float) -> list[int]:
    """Indexes of the beats that are downbeats."""
    times = np.array(beats)
    marked = {
        int(np.argmin(np.abs(times - time)))
        for time in downbeats
        if math.isfinite(time) and np.min(np.abs(times - time)) < pulse / 2
    }
    return sorted(marked)


def _usual_meter(marked: list[int]) -> int:
    counts = Counter(b - a for a, b in pairwise(marked))
    # A tracker that skips every other downbeat reports 8 beats per bar: count that as 4.
    votes = Counter[int]()
    for length, count in counts.items():
        if length in _METERS:
            votes[length] += count
        elif length in (8, 12, 16):
            votes[4] += count
        elif length == 9:
            votes[3] += count
    return min(votes, key=lambda m: (-votes[m], abs(m - 4))) if votes else 4


def _bar_lengths(count: int, marked: list[int], meter: int) -> tuple[int, list[int]]:
    """The first downbeat and the beats per bar that agree best with the marked downbeats.

    Dynamic programming over (start of bar, its length). Each downbeat on a bar line earns 1, a bar
    line without one costs `_UNMARKED_BAR`, and changing the length costs `_METER_CHANGE`.
    """
    is_marked = np.zeros(count, dtype=bool)
    is_marked[marked] = True
    unmarked = _UNMARKED_BAR if marked else 0.0
    taste = {m: 0.0 if m == meter else _UNUSUAL_METER for m in _METERS}
    # best[i][m]: best score of bars that cover beats up to i when the last one has m beats.
    best: list[dict[int, float]] = [{} for _ in range(count + max(_METERS))]
    came: list[dict[int, tuple[int, int | None]]] = [{} for _ in best]
    for i in range(count):
        options = best[i]
        top = min(options, key=lambda m: (-options[m], m != meter, m)) if options else None
        for m in _METERS:
            # Beats before the first bar are a pickup, never more than a bar of them.
            score = -_PICKUP_BEAT * i if m == meter and i < meter else -math.inf
            source: int | None = None
            for previous in (m, top):
                if previous is None or previous not in options:
                    continue
                kept = options[previous] - (_METER_CHANGE if previous != m else 0)
                if kept > score:
                    score, source = kept, previous
            if score == -math.inf:
                continue
            gain = 1.0 if is_marked[i] else -unmarked * m / meter
            best[i + m][m] = score + gain - taste[m]
            came[i + m][m] = (i, source)
    end, last = max(
        ((e, m) for e in range(count, len(best)) for m in best[e]),
        key=lambda em: (
            best[em[0]][em[1]] - _overrun(em[0] - count, em[1]),
            em[1] == meter,
            -em[0],
        ),
    )
    lengths: list[int] = []
    current: int | None = last
    while current is not None:
        lengths.append(current)
        end, current = came[end][current]
    return end, lengths[::-1]


def _overrun(missing: int, length: int) -> float:
    """Prefer a last bar that is mostly real, but only as a tie-break."""
    return 0.01 * missing / length


def _start(beats: list[float], first: int, meter: int, pulse: float) -> list[_Measure]:
    """Lead-in bars and the pickup before the first downbeat."""
    downbeat, pickup = beats[first], beats[:first]
    if not pickup:
        return _lead_in(downbeat, meter, pulse)
    missing = meter - len(pickup)
    if pickup[0] < missing * pulse / 2:
        # No room for a full bar: write a short one, as sheet music does.
        return [_Measure(pickup, downbeat)]
    step = min(pulse, pickup[0] / missing) if missing else pulse
    start = max(0.0, pickup[0] - missing * step)
    counted = [start + i * step for i in range(missing)]
    return [*_lead_in(start, meter, pulse), _Measure(counted + pickup, downbeat)]


def _lead_in(until: float, meter: int, pulse: float) -> list[_Measure]:
    """Filler bars from the start of the recording to the first bar."""
    if until < pulse / 2:
        return []
    return _filler(0.0, until, meter, pulse)


def _filler(start: float, end: float, meter: int, pulse: float) -> list[_Measure]:
    """Whole bars, stretched or squeezed a little so they fit exactly."""
    count = max(1, round((end - start) / (meter * pulse)))
    edges = [start + (end - start) * i / count for i in range(count + 1)]
    return [_even(a, b, meter, filler=True) for a, b in pairwise(edges)]


def _ending(
    beats: list[float],
    length: int,
    meter: int,
    pulse: float,
    duration_ms: float,
    *,
    only_bar: bool,
) -> list[_Measure]:
    """The last bar, completed if the beats stop early, and filler until the audio ends."""
    if len(beats) >= length:
        beats = beats[:length]
    room = duration_ms - beats[-1]
    if len(beats) == 1 and room < pulse / 2 and not only_bar:
        # One last beat as the audio stops: the bar before it already ends there.
        return []
    missing = length - len(beats)
    step = min(pulse, room / (missing + 1))
    if step < 0.4 * pulse:
        # The recording is cut off inside the bar.
        missing = max(0, int(room / (0.4 * pulse)) - 1)
        step = min(pulse, max(room, 1.0) / (missing + 1))
    beats = beats + [beats[-1] + step * (k + 1) for k in range(missing)]
    end = beats[-1] + step
    rest = duration_ms - end
    bar = _Measure(beats, end)
    return [bar] if rest < pulse / 2 else [bar, *_filler(end, duration_ms, meter, pulse)]


def _even(start: float, end: float, meter: int, *, filler: bool = False) -> _Measure:
    step = (end - start) / meter
    return _Measure([start + i * step for i in range(meter)], end, filler)


def _split_beats(measure: _Measure, parts: int) -> _Measure:
    edges = [*measure.beats, measure.end]
    beats = [a + (b - a) * k / parts for a, b in pairwise(edges) for k in range(parts)]
    return _Measure(beats, measure.end, measure.filler)


def _is_compound(notes: Sequence[RawNote], beats: list[float]) -> bool:
    """True when notes between the beats fall on thirds rather than on halves and quarters."""
    if len(notes) < 24 or len(beats) < 8:
        return False
    times = np.array(sorted({n.start_ms for n in notes}))
    times = times[(times >= beats[0]) & (times < beats[-1])]
    index = np.searchsorted(beats, times, side="right") - 1
    start = np.array(beats)[index]
    phase = (times - start) / (np.array(beats)[index + 1] - start)
    between = phase[(phase > 0.12) & (phase < 0.88)]
    if len(between) < 16:
        return False
    thirds = np.minimum(np.abs(between - 1 / 3), np.abs(between - 2 / 3))
    straight = np.abs(between[:, None] - np.array([0.25, 0.5, 0.75])).min(axis=1)
    first_third = np.mean(np.abs(between - 1 / 3) < 0.07)
    # Swing also plays the last third. Only a filled first third makes it a compound meter.
    return bool(np.mean(thirds < straight) > 0.75 and first_third > 0.25)


def _any_between(onsets: np.ndarray, measure: _Measure) -> bool:
    first, last = np.searchsorted(onsets, [measure.beats[0], measure.end])
    return bool(last > first)


def _bar(index: int, measure: _Measure, denominator: int, *, silent: bool) -> Bar:
    return Bar.model_validate(
        {
            "index": index,
            "startMs": round(measure.beats[0], 3),
            "endMs": round(measure.end, 3),
            "beatsMs": [round(beat, 3) for beat in measure.beats],
            "numerator": len(measure.beats),
            "denominator": denominator,
            "filler": silent,
        }
    )


def _sync_points(bars: list[Bar]) -> list[SyncPoint]:
    """One point per bar, one more per beat that is not where even spacing puts it, and the end."""
    every_bar: list[SyncPoint] = []
    detailed: list[SyncPoint] = []
    for bar in bars:
        point = SyncPoint(barIndex=bar.index, position=0, ms=bar.startMs)
        every_bar.append(point)
        detailed.append(point)
        length = bar.endMs - bar.startMs
        for i, beat in enumerate(bar.beatsMs[1:], start=1):
            position = i / bar.numerator
            if abs(beat - (bar.startMs + position * length)) > _DRIFT_MS:
                detailed.append(SyncPoint(barIndex=bar.index, position=position, ms=beat))
    end = SyncPoint(barIndex=bars[-1].index, position=1, ms=bars[-1].endMs)
    chosen = detailed if len(detailed) < MAX_SYNC_POINTS else every_bar
    return [*chosen, end]
