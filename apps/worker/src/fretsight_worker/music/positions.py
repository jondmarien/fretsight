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
_OPEN_POSITIONS = 5
"""Up to this fret open strings mix well with fretted ones."""
_LIMIT = 160
"""States kept per group. Only six-note clusters come close."""


@dataclass(frozen=True)
class Weights:
    """What a player would rather avoid. Only the proportions matter for the choice.

    Tuned on three of the six players of GuitarSet, within limits that a teacher would set: scales
    and chords that fit in open position stay there, and a pinch keeps its melody on a thin string.
    """

    height: float = 0.025
    """Per fret of hand position."""
    open_string: float = -0.12
    """Per open string: easier, and it keeps ringing ..."""
    open_up_the_neck: float = 0.6
    """... but it fits less with notes further up: per fret between those and the fifth."""
    reach: float = 5.0
    """Covering four frets at once."""
    stretch: float = 7.0
    """Covering five frets, one finger stretched."""
    hint: float = 4.0
    """Per note away from the string a model or player chose."""
    off_shape: float = 0.15
    """Per note played elsewhere than in the shape of the chord."""
    move: float = 3.0
    """Per fret the hand moves."""
    cut: float = 1.8
    """Per string whose sounding note is cut off by a different note. Much more would fit GuitarSet
    even better, but the note lengths a model detects are not that reliable."""
    wander: float = 2.0
    """Per note that is struck again on another string."""


@dataclass(frozen=True)
class Guide:
    """The chord shape the hand is probably holding."""

    frets: Frets
    weight: float


@dataclass(frozen=True)
class States:
    """Every way to play one group. One row per fingering and hand position."""

    frets: np.ndarray
    """(states, 6), string 1 first, `SILENT` where nothing is played."""
    hands: np.ndarray
    """Fret under the index finger."""
    costs: np.ndarray
    strings: dict[int, np.ndarray]
    """For every pitch, the string it is played on in each state."""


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
                lowest = min((f for f in fingering.frets if f > 0), default=hand)
                up = max(lowest - _OPEN_POSITIONS, 0) * fingering.frets.count(0)
                total = cost + self.weights.height * (hand - 1)
                total += self.weights.open_up_the_neck * up
                rows.append((round(total, 6), fingering.frets, hand))
        if not rows:
            return None
        # Sorting by cost, then frets, makes every later tie resolve the same way.
        rows.sort()
        del rows[_LIMIT:]
        frets = np.array([row[1] for row in rows], dtype=np.int64)
        return States(
            frets=frets,
            hands=np.array([row[2] for row in rows], dtype=np.int64),
            costs=np.array([row[0] for row in rows]),
            strings={
                pitch: np.argmax((frets != SILENT) & (frets + self.open == pitch), axis=1)
                for pitch in set(pitches)
            },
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
        cost = frets.count(0) * w.open_string
        if held.reach == COMFORTABLE_REACH:
            cost += w.reach
        elif held.reach > COMFORTABLE_REACH:
            cost += w.stretch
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
        elsewhere = sum(
            1 for string, fret in enumerate(frets) if fret not in (SILENT, guide.frets[string])
        )
        return elsewhere * self.weights.off_shape * guide.weight
