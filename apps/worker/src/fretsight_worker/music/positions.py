"""Where a group of simultaneous notes can be played, and what each choice costs by itself."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from fretsight_worker.music.hand import COMFORTABLE_REACH, FINGERS, MAX_REACH, Frets, grip
from fretsight_worker.music.tunings import MAX_FRET

STRINGS = 6
SILENT = -1
_HIGHEST_HAND = 12
"""Hand positions tried while only open strings are played."""
_LIMIT = 160
"""States kept per group. Only six-note clusters come close."""


@dataclass(frozen=True)
class Weights:
    """Costs in "fret shifts": 1.0 is about as bad as moving the hand one or two frets."""

    height: float = 0.11
    """Per fret of hand position: open position first."""
    open_string: float = -0.25
    """Per open string: easier, and it keeps ringing."""
    finger: float = 0.1
    """Per finger. A barre counts as one finger ..."""
    barre: float = 0.5
    """... plus this."""
    reach: float = 0.3
    """Covering four frets."""
    stretch: float = 2.5
    """Covering five frets, one finger stretched."""
    gap: float = 0.25
    """Per unplayed string inside a group: harder to pluck, impossible to strum."""
    thin_bass: float = 0.5
    """The bass of a wide group on one of the three thin strings."""
    hint: float = 1.2
    """Per note away from the string a model or player chose."""
    off_shape: float = 1.0
    """Per note that the held chord has on another string."""
    outside_shape: float = 0.15
    """Per note the chord shape does not contain."""
    away_from_shape: float = 0.1
    """Per fret between the hand and the chord shape."""
    move: float = 0.35
    """Moving the hand at all ..."""
    move_per_fret: float = 0.9
    """... plus this per fret."""
    cut: float = 0.7
    """Per string whose sounding note is cut off by a different note."""
    let_go: float = 0.6
    """Per fretted note that stops ringing because the hand moves away."""
    jump: float = 0.04
    """Per string between consecutive single notes."""


@dataclass(frozen=True)
class Guide:
    """The chord shape the hand is probably holding."""

    frets: Frets
    pitches: frozenset[int]
    weight: float

    @property
    def position(self) -> int:
        fretted = [f for f in self.frets if f]
        return min(fretted) if fretted else 1


@dataclass(frozen=True)
class States:
    """Every way to play one group. One row per fingering and hand position."""

    frets: np.ndarray
    """(states, 6), string 1 first, `SILENT` where nothing is played."""
    hands: np.ndarray
    """Fret under the index finger."""
    costs: np.ndarray
    centre: np.ndarray
    """Mean string index, for jumps between single notes."""


@dataclass(frozen=True)
class _Fingering:
    frets: tuple[int, ...]
    cost: float
    hands: tuple[int, ...]


class Positions:
    """Finds and remembers fingerings for one tuning and capo. Songs repeat themselves a lot."""

    def __init__(self, strings: Sequence[int], capo: int, weights: Weights) -> None:
        self.open = tuple(pitch + capo for pitch in strings)
        self.highest_fret = MAX_FRET - capo
        self.weights = weights
        self._fingerings: dict[tuple[int, ...], list[_Fingering]] = {}
        self._states: dict[tuple, States | None] = {}

    def nearest_octave(self, midi: int) -> int | None:
        """The pitch itself, or its closest octave that is somewhere on the neck."""
        octaves = sorted(range(midi % 12, 128, 12), key=lambda pitch: (abs(pitch - midi), pitch))
        return next((pitch for pitch in octaves if self.playable((pitch,))), None)

    def playable(self, pitches: tuple[int, ...]) -> bool:
        return bool(self._find(pitches))

    def states(
        self, pitches: tuple[int, ...], hints: tuple[int | None, ...], guide: Guide | None
    ) -> States | None:
        """All states for distinct pitches, cheapest first. None when a hand cannot play them."""
        key = (pitches, hints, guide)
        if key not in self._states:
            self._states[key] = self._build(pitches, hints, guide)
        return self._states[key]

    def _build(
        self, pitches: tuple[int, ...], hints: tuple[int | None, ...], guide: Guide | None
    ) -> States | None:
        wanted = [(pitch, hint) for pitch, hint in zip(pitches, hints, strict=True) if hint]
        rows = []
        for fingering in self._find(pitches):
            cost = fingering.cost + self._hint_cost(fingering.frets, wanted)
            if guide:
                cost += self._guide_cost(fingering.frets, guide)
            for hand in fingering.hands:
                total = cost + self.weights.height * (hand - 1)
                if guide:
                    away = abs(hand - guide.position)
                    total += self.weights.away_from_shape * guide.weight * away
                rows.append((round(total, 6), fingering.frets, hand))
        if not rows:
            return None
        # Sorting by cost, then frets, makes every later tie resolve the same way.
        rows.sort()
        del rows[_LIMIT:]
        frets = np.array([row[1] for row in rows], dtype=np.int64)
        played = frets != SILENT
        return States(
            frets=frets,
            hands=np.array([row[2] for row in rows], dtype=np.int64),
            costs=np.array([row[0] for row in rows]),
            centre=(played * np.arange(STRINGS)).sum(axis=1) / played.sum(axis=1),
        )

    def _find(self, pitches: tuple[int, ...]) -> list[_Fingering]:
        if pitches not in self._fingerings:
            found: list[_Fingering] = []
            self._assign(sorted(pitches), [SILENT] * STRINGS, found)
            self._fingerings[pitches] = found
        return self._fingerings[pitches]

    def _assign(self, left: list[int], frets: list[int], found: list[_Fingering]) -> None:
        if not left:
            fingering = self._rate(tuple(frets))
            if fingering:
                found.append(fingering)
            return
        pitch, rest = left[0], left[1:]
        fretted = [f for f in frets if f > 0]
        for string, open_pitch in enumerate(self.open):
            fret = pitch - open_pitch
            if frets[string] != SILENT or not 0 <= fret <= self.highest_fret:
                continue
            if fret and fretted:
                reach = max(*fretted, fret) - min(*fretted, fret) + 1
                if reach > MAX_REACH:
                    continue
            frets[string] = fret
            self._assign(rest, frets, found)
            frets[string] = SILENT

    def _rate(self, frets: tuple[int, ...]) -> _Fingering | None:
        held = grip(tuple(None if f == SILENT else f for f in frets))
        if held is None:
            return None
        w = self.weights
        played = [i for i, f in enumerate(frets) if f != SILENT]
        cost = held.fingers * w.finger + frets.count(0) * w.open_string
        cost += w.barre if held.barre else 0
        cost += (played[-1] - played[0] - len(played) + 1) * w.gap
        if held.reach == COMFORTABLE_REACH:
            cost += w.reach
        elif held.reach > COMFORTABLE_REACH:
            cost += w.stretch
        if len(played) > 1:
            pitches = [self.open[i] + frets[i] for i in played]
            low = pitches.index(min(pitches))
            if max(pitches) - min(pitches) > 7 and played[low] < 3:
                cost += w.thin_bass
        if not held.lowest:
            hands = tuple(range(1, _HIGHEST_HAND + 1))
        else:
            first = max(1, held.highest - COMFORTABLE_REACH + 1)
            hands = tuple(range(min(first, held.lowest), held.lowest + 1))
            # A barre that is needed fixes the hand. Otherwise separate fingers can hold the notes,
            # or the ring finger when they are all at one fret.
            needs_barre = sum(f > 0 for f in frets) > FINGERS and held.fingers > 1
            if needs_barre or held.reach > COMFORTABLE_REACH:
                hands = (held.lowest,)
        return _Fingering(frets, cost, hands)

    def _hint_cost(self, frets: tuple[int, ...], wanted: list[tuple[int, int]]) -> float:
        missed = sum(
            1 for pitch, string in wanted if frets[string - 1] + self.open[string - 1] != pitch
        )
        return missed * self.weights.hint

    def _guide_cost(self, frets: tuple[int, ...], guide: Guide) -> float:
        cost = 0.0
        for string, fret in enumerate(frets):
            if fret == SILENT or guide.frets[string] == fret:
                continue
            in_shape = self.open[string] + fret in guide.pitches
            cost += self.weights.off_shape if in_shape else self.weights.outside_shape
        return cost * guide.weight
