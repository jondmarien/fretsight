"""Scores the written rhythm: is a note on the step where the player put it?

`measure` allows a written note to be 100 ms away from the real one, which is more than a sixteenth
from a triplet. This looks at the place in the beat instead. GuitarSet was played to a click, so its
labels have exact beats, but they do not say what was meant. A beat therefore only counts as one in
thirds, or as a straight one, when all its notes fit one kind of step clearly better than the other.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

import numpy as np

from fretsight_worker.contracts import Bar
from fretsight_worker.evaluation.guitarset import Take
from fretsight_worker.evaluation.measure import WRITTEN_TOLERANCE, TimedNote, match, seconds_at
from fretsight_worker.music.grid import build_bars
from fretsight_worker.music.quantize import quantize_notes
from fretsight_worker.types import GRID_TICKS, BeatGrid, GridNote, RawNote

type Kind = Literal["plain", "straight", "thirds", "unclear"]

_STRAIGHT = np.arange(5) / 4
_THIRDS = np.arange(4) / 3
_EITHER = np.union1d(_STRAIGHT, _THIRDS)
_ON_THE_BEAT = 1 / 12
_NEAR = 0.07
"""How far from its step, in beats, a note of a clear beat may be. Steps of the two kinds are 0.083
apart, so nearer to the middle of them says nothing."""
_CLEARLY = 4.0
"""How many times larger the squared error of the other kind has to be."""
_STRUM_S = 0.03
_FELT_IN_THIRDS = ("SS1-68", "SS2-88", "SS3-84")
"""The songs of GuitarSet that every player played as a shuffle or in 12/8. The jazz songs swing."""


_SOURCES = ("Labels alone", "Heard notes, labelled beats", "Heard notes and beats")


@dataclass(frozen=True)
class LabelBeat:
    kind: Kind
    onsets: np.ndarray
    """In beats from its start, without the constant delay of this take."""


def feel(take: Take) -> Literal["thirds", "swing", "straight"]:
    """How the song is meant, which is known by its name."""
    song = take.name.split("_")[1]
    if song.startswith(_FELT_IN_THIRDS):
        return "thirds"
    return "swing" if song.startswith("Jazz") else "straight"


def label_beats(take: Take) -> list[LabelBeat]:
    """What was played in each beat of the click."""
    onsets = _in_beats(take, _attacks(take)) - _delay(take)
    result = []
    for beat in range(len(take.beats) - 1):
        own = onsets[(onsets >= beat - _ON_THE_BEAT) & (onsets < beat + 1 - _ON_THE_BEAT)] - beat
        result.append(LabelBeat(_kind(own[own > _ON_THE_BEAT]), own))
    return result


def rhythm_counts(take: Take, bars: Sequence[Bar], written: Sequence[GridNote]) -> Counter[str]:
    """Counts that can be added up over takes. `summary` turns them into shares."""
    beats = label_beats(take)
    delay = _delay(take)
    notes = [
        TimedNote(seconds_at(bars[n.bar], n.tick), seconds_at(bars[n.bar], n.tick + 1), n.midi)
        for n in written
    ]
    places = _in_beats(take, np.array([n.start for n in notes]))
    played = _in_beats(take, np.array([n.start for n in take.notes])) - delay
    beat_s = float(np.median(np.diff(take.beats)))

    counts = Counter[str]()
    for label, found in match(take, notes, WRITTEN_TOLERANCE):
        counts["matched"] += 1
        counts["error in ms"] += abs(places[found] - played[label]) * beat_s * 1000
        beat = int(np.floor(played[label] + _ON_THE_BEAT))
        if not 0 <= beat < len(beats) or beats[beat].kind == "unclear":
            continue
        steps = _THIRDS if beats[beat].kind == "thirds" else _STRAIGHT
        wanted = beat + _nearest(steps, played[label] - beat)
        counts["notes"] += 1
        counts["notes right"] += abs(places[found] - wanted) < 1 / 24

    in_thirds = set()
    for note, place in zip(written, places, strict=True):
        beat = int(np.floor(place + 1 / 24))
        inside = place - beat > 1 / 24
        if inside and (bars[note.bar].denominator == 8 or note.tick % GRID_TICKS):
            in_thirds.add(beat)
    for index, beat in enumerate(beats):
        if beat.kind == "thirds":
            counts["thirds"] += 1
            counts["thirds found"] += index in in_thirds
        elif feel(take) == "straight":
            counts["straight"] += 1
            counts["straight in thirds"] += index in in_thirds
    return counts


def report(takes: Sequence[Take], heard: Mapping[str, dict], faintest: float) -> str:
    """The rhythm of all takes from their labels alone, and of those that the models listened to.

    With the labelled beats, what is wrong comes from the notes and from `quantize_notes`. The
    limits in there were chosen on players 00 to 02, so the others are the honest half.
    """
    lines = ["| Measure | " + " | ".join(_SOURCES) + " |", "|---|" + "---|" * len(_SOURCES)]
    for name, players in (("players 00-02", "012"), ("players 03-05", "345")):
        found: dict[str, list[Counter[str]]] = {source: [] for source in _SOURCES}
        for take in (t for t in takes if t.name[1] in players):
            played, click = label_notes(take), label_grid(take)
            end = max(take.beats[-1], take.notes[-1].end) * 1000
            tries = {_SOURCES[0]: (played, click, end)}
            if take.name in heard:
                result = heard[take.name]
                notes = [RawNote(**n) for n in result["notes"] if n["confidence"] >= faintest]
                length = result["duration_ms"]
                tries[_SOURCES[1]] = (notes, click, length)
                tries[_SOURCES[2]] = (notes, BeatGrid(**result["grid"]), length)
            for source, (raw, grid, length) in tries.items():
                bars, _, _ = build_bars(grid, length, raw)
                found[source].append(rhythm_counts(take, bars, quantize_notes(raw, bars)))
        sums = [summary(found[source]) for source in _SOURCES]
        lines += [
            f"| {measure}, {name} | " + " | ".join(f"{s[measure]:.4g}" for s in sums) + " |"
            for measure in sums[0]
        ]
    return "\n".join(lines)


def summary(counts: Iterable[Counter[str]]) -> dict[str, float]:
    total = sum(counts, Counter[str]())

    def share(part: str, whole: str) -> float:
        return total[part] / total[whole] if total[whole] else float("nan")

    return {
        "Notes on the right step": share("notes right", "notes"),
        "Triplet beats found": share("thirds found", "thirds"),
        "False triplet beats in straight songs": share("straight in thirds", "straight"),
        "Timing error of written notes, ms": share("error in ms", "matched"),
    }


def label_grid(take: Take) -> BeatGrid:
    """The click as a beat tracker would report it. Every song is in 4/4 and starts on one."""
    beats = [beat * 1000 for beat in take.beats]
    return BeatGrid(beats_ms=beats, downbeats_ms=beats[::4])


def label_notes(take: Take) -> list[RawNote]:
    """The notes as a perfect listener would report them."""
    return [RawNote(n.start * 1000, n.end * 1000, round(n.midi), 1.0) for n in take.notes]


def _kind(inside: np.ndarray) -> Kind:
    if not inside.size:
        return "plain"
    straight, thirds = _errors(_STRAIGHT, inside), _errors(_THIRDS, inside)
    if straight.max() < _NEAR and (thirds**2).sum() > _CLEARLY * (straight**2).sum():
        return "straight"
    # One note alone may as well be swing or a late sixteenth.
    both = {1, 2} <= set(np.round(inside * 3).astype(int).tolist())
    if both and thirds.max() < _NEAR and (straight**2).sum() > _CLEARLY * (thirds**2).sum():
        return "thirds"
    return "unclear"


def _errors(steps: np.ndarray, places: np.ndarray) -> np.ndarray:
    return np.abs(places[:, None] - steps).min(axis=1)


def _nearest(steps: np.ndarray, place: float) -> float:
    return float(steps[np.argmin(np.abs(steps - place))])


def _attacks(take: Take) -> np.ndarray:
    """Starts of notes, once for each strum."""
    kept: list[float] = []
    for start in sorted(note.start for note in take.notes):
        if not kept or start - kept[-1] > _STRUM_S:
            kept.append(start)
    return np.array(kept)


def _delay(take: Take) -> float:
    """How late the notes of a take are throughout, in beats."""
    onsets = _in_beats(take, _attacks(take))
    late = onsets - np.round(onsets)
    near = late[np.abs(late) < 0.125]
    return float(np.median(near)) if near.size else 0.0


def _in_beats(take: Take, seconds: np.ndarray) -> np.ndarray:
    """Beats since the first click, going on at the same pace after the last one."""
    beats, last = np.array(take.beats), len(take.beats) - 1
    pace = float(np.median(np.diff(beats)))
    return np.interp(
        seconds,
        [beats[0] - 100 * pace, *beats, beats[-1] + 100 * pace],
        [-100, *range(last + 1), last + 100],
    )
