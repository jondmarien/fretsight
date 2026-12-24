"""Chooses a string and fret for every note.

Notes that start together form a group. Each way to play a group is a state (see `positions`),
and a Viterbi search finds the cheapest path of states through the song. On top of the cost of
each state, moving from one to the next costs:

- shifting the hand, more when there is little time;
- cutting off a string that is still sounding;
- letting go of a fretted note that is still sounding because the hand moves out of reach;
- jumping across strings between single notes.

What is still sounding depends on the whole path, not only on the last state, so every state
remembers the strings of its own best path. That is an approximation, and a good one.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, replace
from itertools import groupby

import numpy as np

from fretsight_worker.contracts import Tuning
from fretsight_worker.music.hand import COMFORTABLE_REACH
from fretsight_worker.music.positions import SILENT, STRINGS, Guide, Positions, States, Weights
from fretsight_worker.types import TICKS_PER_QUARTER

_EIGHTH = TICKS_PER_QUARTER / 2


@dataclass(frozen=True, slots=True)
class Pluck:
    """A note to place. `key` identifies it to the caller."""

    key: int
    start: int
    """Song tick."""
    end: int
    midi: int
    weight: float = 1.0
    """What losing the note would cost: confidence, or more for notes the player edited."""
    string: int | None = None
    """A hint, 1 = highest string."""


@dataclass(frozen=True, slots=True)
class Placement:
    string: int
    fret: int
    midi: int


@dataclass(frozen=True)
class Placed:
    by_key: dict[int, Placement]
    moved: frozenset[int]
    """Notes shifted by octaves because the guitar cannot reach them."""
    dropped: frozenset[int]
    """Notes no hand can add to the others, or doubled after moving."""
    cost: float
    """Total cost of the path, for comparing tunings."""


@dataclass
class _Path:
    """The best way to reach each state of the latest group, and what still sounds there."""

    costs: np.ndarray
    states: States
    single: bool
    start: int
    ring_end: np.ndarray
    ring_fret: np.ndarray


def place(
    notes: Iterable[Pluck],
    tuning: Tuning,
    capo: int,
    guide_at: Callable[[int], Guide | None] = lambda _tick: None,
    weights: Weights | None = None,
) -> Placed:
    """Place notes on the neck. Same input, same output."""
    weights = weights or Weights()
    positions = Positions(tuning.strings, capo, weights)
    moved: set[int] = set()
    dropped: set[int] = set()
    groups: list[tuple[list[Pluck], States]] = []
    ordered = sorted(notes, key=lambda n: (n.start, -n.midi, -n.weight, n.key))
    for start, together in groupby(ordered, key=lambda n: n.start):
        reachable = _into_range(together, positions, moved, dropped)
        group = _thin_out(reachable, positions, dropped)
        if not group:
            continue
        states = positions.states(
            tuple(n.midi for n in group), tuple(n.string for n in group), guide_at(start)
        )
        assert states is not None
        groups.append((group, states))
    chosen, cost = _search(groups, np.array(positions.open), weights)
    by_key = {
        note.key: Placement(int(string) + 1, int(frets[string]), note.midi)
        for (group, _), frets in zip(groups, chosen, strict=True)
        for note in group
        for string in np.flatnonzero(frets != SILENT)
        if positions.open[string] + frets[string] == note.midi
    }
    return Placed(by_key, frozenset(moved - dropped), frozenset(dropped), cost)


def _into_range(
    notes: Iterable[Pluck], positions: Positions, moved: set[int], dropped: set[int]
) -> list[Pluck]:
    """Move notes the guitar does not have by octaves, and keep one note per pitch."""
    by_pitch: dict[int, Pluck] = {}
    # Notes that can stay go first, so a moved note never takes the place of a real one.
    for note in sorted(notes, key=lambda n: not positions.playable((n.midi,))):
        midi = positions.nearest_octave(note.midi)
        if midi is None or midi in by_pitch:
            dropped.add(note.key)
        elif midi == note.midi:
            by_pitch[midi] = note
        else:
            moved.add(note.key)
            by_pitch[midi] = replace(note, midi=midi, string=None)
    return [by_pitch[midi] for midi in sorted(by_pitch, reverse=True)]


def _thin_out(group: list[Pluck], positions: Positions, dropped: set[int]) -> list[Pluck]:
    """Drop as few notes as possible until a hand can play the rest.

    The melody on top and the bass carry the music, so inner notes go first.
    """
    while len(group) > 1 and (
        len(group) > STRINGS or not positions.playable(tuple(n.midi for n in group))
    ):
        outer = (group[0], group[-1])
        candidates = sorted(group, key=lambda n: (n.weight + 0.5 * (n in outer), n.midi))

        # The least important note that solves it, or else just the least important one.
        victim = next((n for n in candidates if _fits_without(n, group, positions)), candidates[0])
        dropped.add(victim.key)
        group = [n for n in group if n is not victim]
    return group


def _fits_without(note: Pluck, group: list[Pluck], positions: Positions) -> bool:
    rest = tuple(n.midi for n in group if n is not note)
    return len(rest) <= STRINGS and positions.playable(rest)


def _search(
    groups: Sequence[tuple[list[Pluck], States]], open_strings: np.ndarray, weights: Weights
) -> tuple[list[np.ndarray], float]:
    """The cheapest fret row for every group."""
    if not groups:
        return [], 0.0
    path: _Path | None = None
    back: list[np.ndarray] = []
    for group, states in groups:
        start = group[0].start
        ends = np.full(states.frets.shape, start)
        played = states.frets != SILENT
        for note in group:
            ends[played & (states.frets + open_strings == note.midi)] = note.end
        if path is None:
            path = _Path(states.costs, states, len(group) == 1, start, ends, states.frets)
            continue
        steps = path.costs[:, None] + _transitions(path, states, start, len(group) == 1, weights)
        best = np.argmin(np.round(steps, 6), axis=0)
        back.append(best)
        held_end, held_fret = path.ring_end[best], path.ring_fret[best]
        held = (held_end > start) & _within_reach(held_fret, states.hands[:, None])
        path = _Path(
            costs=steps[best, np.arange(len(best))] + states.costs,
            states=states,
            single=len(group) == 1,
            start=start,
            ring_end=np.where(played, ends, np.where(held, held_end, 0)),
            ring_fret=np.where(played, states.frets, np.where(held, held_fret, SILENT)),
        )
    assert path is not None
    state = int(np.argmin(np.round(path.costs, 6)))
    total = float(path.costs[state])
    rows = [groups[-1][1].frets[state]]
    for (_, states), best in zip(reversed(groups[:-1]), reversed(back), strict=True):
        state = int(best[state])
        rows.append(states.frets[state])
    return rows[::-1], total


def _transitions(
    path: _Path, states: States, start: int, single: bool, weights: Weights
) -> np.ndarray:
    """(previous states, states) cost of getting from one to the other."""
    distance = np.abs(path.states.hands[:, None] - states.hands[None, :])
    haste = min(max(_EIGHTH / (start - path.start), 0.4), 1.5)
    cost = haste * (weights.move * (distance > 0) + weights.move_per_fret * distance)

    # How much of each ringing note would be lost, up to a quarter note.
    left = np.clip((path.ring_end - start) / TICKS_PER_QUARTER, 0, 1)[:, None, :]
    played = (states.frets != SILENT)[None, :, :]
    same = path.ring_fret[:, None, :] == states.frets[None, :, :]
    cost += weights.cut * (left * (played & ~same)).sum(axis=2)
    reachable = _within_reach(path.ring_fret[:, None, :], states.hands[None, :, None])
    cost += weights.let_go * (left * (~played & ~reachable)).sum(axis=2)
    if single and path.single:
        cost += weights.jump * np.abs(path.states.centre[:, None] - states.centre[None, :])
    return cost


def _within_reach(frets: np.ndarray, hands: np.ndarray) -> np.ndarray:
    return (frets <= 0) | ((frets >= hands) & (frets < hands + COMFORTABLE_REACH))
