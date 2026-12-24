"""Turns placed notes into the bars and beats of an arrangement."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from itertools import groupby
from typing import Literal

from fretsight_worker.contracts import Bar, TabBar, TabBeat, TabNote
from fretsight_worker.music.fretting import Placement, Pluck
from fretsight_worker.music.timeline import bar_ticks
from fretsight_worker.types import GRID_TICKS, GridNote

type Finger = Literal["p", "i", "m", "a"]
_FINGER_OF_STRING: dict[int, Finger] = {1: "a", 2: "m", 3: "i", 4: "i"}
_FINGERS: tuple[Finger, ...] = ("i", "m", "a")


def plucks(notes: Sequence[GridNote], starts: Sequence[int]) -> list[Pluck]:
    """Notes on the song timeline, keyed by their index."""
    return [
        Pluck(
            key=i,
            start=starts[note.bar] + note.tick,
            end=starts[note.bar] + note.tick + note.duration_ticks,
            midi=note.midi,
            weight=note.confidence + (2 if note.edited else 0),
            string=note.string,
        )
        for i, note in enumerate(notes)
    ]


def tab_bars(
    notes: Sequence[GridNote], placements: Mapping[int, Placement], bars: Sequence[Bar]
) -> list[TabBar]:
    """One `TabBar` per song bar. Notes without a placement are left out."""
    by_bar: dict[int, list[tuple[GridNote, Placement]]] = {}
    for key, placement in placements.items():
        by_bar.setdefault(notes[key].bar, []).append((notes[key], placement))
    return [TabBar(index=bar.index, beats=_beats(by_bar.get(bar.index, []), bar)) for bar in bars]


def _beats(placed: list[tuple[GridNote, Placement]], bar: Bar) -> list[TabBeat]:
    if not placed:
        return []
    placed.sort(key=lambda item: (item[0].tick, item[1].string))
    groups = [(tick, list(group)) for tick, group in groupby(placed, key=lambda i: i[0].tick)]
    ends = [tick for tick, _ in groups[1:]] + [bar_ticks(bar)]
    strings = {placement.string for _, placement in placed}
    fingerstyle = min(strings, default=6) <= 3 and max(strings, default=1) >= 5
    beats = []
    for (tick, group), next_tick in zip(groups, ends, strict=True):
        longest = max(note.duration_ticks for note, _ in group)
        duration = _written_length(longest, next_tick - tick)
        fingers = picking_fingers([p.string for _, p in group]) if fingerstyle else {}
        beat_id = f"o-{bar.index}-{tick}"
        beats.append(
            TabBeat(
                id=beat_id,
                tick=tick,
                durationTicks=duration,
                strum=None,
                notes=[
                    TabNote(
                        id=note.id or f"{beat_id}-{placement.string}",
                        string=placement.string,
                        fret=placement.fret,
                        midi=placement.midi,
                        confidence=note.confidence,
                        finger=fingers.get(placement.string),
                        technique=None,
                        letRing=note.duration_ticks > duration,
                        edited=note.edited,
                    )
                    for note, placement in group
                ],
            )
        )
    return beats


def _written_length(sounding: int, space: int) -> int:
    """Fill the space up to the next beat unless there is a real rest.

    Detected note ends are vague, and a page full of tiny rests is hard to read.
    """
    if sounding >= space / 2 or space - sounding <= 2 * GRID_TICKS:
        return space
    return sounding


def picking_fingers(strings: Sequence[int]) -> dict[int, Finger]:
    """Classical right-hand fingers per string: thumb for the bass, i-m-a upwards."""
    if not strings or len(strings) > 4:
        return {}
    ordered = sorted(strings, reverse=True)
    result: dict[int, Finger] = {}
    if ordered[0] >= 4:
        result[ordered.pop(0)] = "p"
    usual = [_FINGER_OF_STRING.get(string) for string in ordered]
    if None in usual or len(set(usual)) < len(usual):
        if len(ordered) > len(_FINGERS):
            return {}
        usual = list(_FINGERS[: len(ordered)])
    return result | {s: f for s, f in zip(ordered, usual, strict=True) if f}
