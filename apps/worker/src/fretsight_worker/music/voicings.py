"""Playable chord shapes for any symbol, tuning and capo.

Every shape a hand can hold is generated once. A tuning gives those shapes pitches, and a chord
picks the ones that contain its essential tones and nothing else, cheapest first.
"""

from __future__ import annotations

import itertools
from collections.abc import Iterable
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from fretsight_worker.contracts import ChordEvent, Tuning
from fretsight_worker.music.hand import COMFORTABLE_REACH, FINGERS, Frets, grip
from fretsight_worker.music.theory import Chord, parse_chord
from fretsight_worker.music.tunings import STANDARD

HIGHEST_POSITION = 10
_MUTED = -1

# Effort of a shape: how much a player would rather avoid it. Open G is about 1, a full barre 5.
_FINGER = 0.45
_SMALL_BARRE = 0.9
_FULL_BARRE = 2.2
_POSITION = 0.4
_FOUR_FRETS = 0.8
_ALL_FINGERS = 0.4
_OPEN_STRING = -0.3
_OPEN_STRING_HIGH_UP = 0.6
_MUTED_LOW = 0.25
_THIN = 1.2
_MUTED_HIGH = 1.1
_MUTED_INSIDE = 1.6
_OPEN_BETWEEN = 0.4
"""An open string between two fretted ones: both fingers have to arch over it."""
_MISSING_FIFTH = 0.7
_WRONG_BASS = 3.0
_OTHER_BASS = 1.5
"""The same for the simplified versions, where an easy shape is worth more than its bass."""
_FAMILIAR = -4.0
_FAMILIAR_PART = -1.5
"""Four strings: well known, but where there is a full shape that is what a chart shows."""
_POWER_CHORD = 1.4
EASY = 3.0
"""Up to this effort an early intermediate player can change to the shape in time."""
_EASY_OPTIONS = 40


def _written(shapes: str) -> frozenset[tuple[int, ...]]:
    """Shapes as players write them, string 6 first, to our order."""
    return frozenset(
        tuple(_MUTED if c == "x" else int(c) for c in reversed(shape)) for shape in shapes.split()
    )


# What chord books and lessons teach for standard tuning. A player reads these without thinking,
# so they win over an unusual shape that is slightly less work.
_OPEN_SHAPES = _written(
    "320003 x32010 xx0232 x02220 022100 x02210 022000 xx0231 320001 x32310 xx0212 x02020 020100"
    " x21202 x02010 020000 xx0211 x32000 320002 xx0222 x02120 xx3210 021100 x20202 x20201 xx0233"
    " x02230 022200 xx0230 x02200 x32030 200232 x20003 332010 302010 032010 022400 x02200 320000"
)
_MOVABLE_SHAPES = _written("133211 133111 x13331 x13321 131211 131111 x13131 x13121 x13231")
_MOVABLE_PARTS = _written("xx3211 xx3111 xx3331 xx3321 xx1343 xx1342 xx1323 xx1333")
_OPEN_POWER_CHORDS = _written("022xxx x022xx xx023x")
_MOVABLE_POWER_CHORDS = _written("133xxx x133xx xx134x")
_POWER_GRIPS = _MOVABLE_POWER_CHORDS | _written("011xxx x011xx xx012x")


@dataclass(frozen=True, slots=True)
class Voicing:
    frets: Frets
    """String 1 to 6, relative to the capo; None = not played."""
    cost: float
    """For ranking: effort, plus how unusual the shape is and how well it states the chord."""
    effort: float
    exact_bass: bool
    familiar: bool = False
    """In every chord book, as a whole or as the top strings of a barre chord."""

    @property
    def barre(self) -> bool:
        held = grip(self.frets)
        return held is not None and held.barre >= 4

    @property
    def open_position(self) -> bool:
        """Played with open strings near the nut or capo, without a full barre."""
        return 0 in self.frets and max(f or 0 for f in self.frets) <= 4 and not self.barre

    @property
    def sounding(self) -> tuple[int, ...]:
        """Played strings, 1 to 6."""
        return tuple(i + 1 for i, fret in enumerate(self.frets) if fret is not None)

    def pitches(self, tuning: Tuning, capo: int) -> dict[int, int]:
        """String to sounding pitch."""
        return {
            i + 1: tuning.strings[i] + capo + fret
            for i, fret in enumerate(self.frets)
            if fret is not None
        }


@dataclass(frozen=True)
class _Shapes:
    frets: np.ndarray
    effort: np.ndarray
    known: np.ndarray
    """What being well known is worth, for a guitar tuned like the chord books. 0 = unusual."""


@dataclass(frozen=True)
class _TunedShapes:
    pitch_classes: np.ndarray
    """Bit set per shape."""
    bass: np.ndarray
    known: np.ndarray


def voicings(symbol: str, tuning: Tuning, capo: int, limit: int = 6) -> tuple[Voicing, ...]:
    """The most playable shapes for a sounding chord, best first. Empty when there is none."""
    chord = parse_chord(symbol)
    return () if chord is None else chord_voicings(chord, tuning, capo, limit)


def chord_voicings(chord: Chord, tuning: Tuning, capo: int, limit: int = 6) -> tuple[Voicing, ...]:
    played = chord.transposed(-capo)
    return _search(played, tuple(tuning.strings), limit)


def easy_voicing(symbol: str, tuning: Tuning, capo: int) -> Voicing | None:
    """One shape for the simplified versions: drops extensions when the full chord is hard."""
    chord = parse_chord(symbol)
    if chord is None:
        return None
    full = _easiest(chord_voicings(chord, tuning, capo, _EASY_OPTIONS))
    if full and full.effort <= EASY:
        return full
    plain = _easiest(chord_voicings(chord.triad(), tuning, capo, _EASY_OPTIONS))
    # Leaving tones out has to buy a clearly easier shape.
    return plain if plain and (full is None or plain.effort < full.effort - 0.5) else full


def _easiest(options: tuple[Voicing, ...]) -> Voicing | None:
    taught = [v for v in options if v.familiar]
    if taught:
        return min(taught, key=lambda v: v.effort + (0 if v.exact_bass else _OTHER_BASS))
    right = [v for v in options if v.exact_bass] or options
    return min(right, key=lambda v: 1.5 * v.effort + v.cost, default=None)


def with_shapes(chords: Iterable[ChordEvent], tuning: Tuning, capo: int) -> list[ChordEvent]:
    """Fill in the diagram of every chord."""
    result = []
    for chord in chords:
        best = voicings(chord.symbol, tuning, capo, 1)
        shape = list(best[0].frets) if best else None
        result.append(chord.model_copy(update={"shape": shape}))
    return result


@lru_cache(maxsize=20_000)
def _search(chord: Chord, strings: tuple[int, ...], limit: int) -> tuple[Voicing, ...]:
    shapes, tuned = _shapes(), _tuned(strings)
    allowed, needed = _bits(chord.tones), _bits(chord.essential)
    fits = np.flatnonzero(
        (tuned.pitch_classes & ~allowed == 0) & (tuned.pitch_classes & needed == needed)
    )
    if not len(fits):
        return ()
    effort = shapes.effort[fits]
    costs = effort + tuned.known[fits]
    exact = tuned.bass[fits] == chord.bass
    costs += np.where(exact, 0, _WRONG_BASS)
    fifth = (chord.root + 7) % 12
    if fifth in chord.tones:
        costs += np.where(tuned.pitch_classes[fits] >> fifth & 1, 0, _MISSING_FIFTH)
    # Shapes are generated in a fixed order, so a stable sort breaks ties the same way every time.
    order = np.argsort(np.round(costs, 6), kind="stable")[:limit]
    return tuple(
        Voicing(
            frets=tuple(None if f == _MUTED else int(f) for f in shapes.frets[fits[i]]),
            cost=round(float(costs[i]), 3),
            effort=round(float(effort[i]), 3),
            exact_bass=bool(exact[i]),
            familiar=bool(tuned.known[fits[i]] < 0),
        )
        for i in order
    )


def _bits(pitch_classes: Iterable[int]) -> int:
    return sum(1 << pc for pc in pitch_classes)


@lru_cache(maxsize=1)
def _shapes() -> _Shapes:
    """All shapes a hand can hold with at least three strings, in every position."""
    rows, effort, known = [], [], []
    for shape in itertools.product((_MUTED, 0, 1, 2, 3, 4), repeat=6):
        if 1 not in shape and max(shape) > 0:
            continue
        cost = _effort(shape)
        if cost is not None:
            rows.append(shape)
            effort.append(cost)
            known.append(_familiarity(shape))
    # A grip stays the same grip when it moves up the neck, so only the first position is built.
    first = np.array(rows, dtype=np.int16)
    base, worth = np.array(effort), np.array(known)
    fretted = first.max(axis=1) > 0
    open_strings = (first == 0).sum(axis=1)
    blocks = [(first, base, worth)]
    for shift in range(1, HIGHEST_POSITION):
        moved = np.where(first > 0, first + shift, first)[fretted]
        cost = base + shift * _POSITION
        if shift >= 3:
            # Open strings against a shape far up the neck are an effect, not a default.
            cost = cost + open_strings * _OPEN_STRING_HIGH_UP
        blocks.append((moved, cost[fretted], worth[fretted]))
    frets, costs, worths = (np.concatenate(column) for column in zip(*blocks, strict=True))
    for shape in _OPEN_SHAPES | _OPEN_POWER_CHORDS:
        # Shapes such as xx0232, whose lowest fret is not the first, are found in a moved block.
        worths[(frets == shape).all(axis=1)] = _FAMILIAR
    return _Shapes(frets, costs, worths)


def _familiarity(shape: tuple[int, ...]) -> float:
    if shape in _MOVABLE_SHAPES | _MOVABLE_POWER_CHORDS:
        return _FAMILIAR
    return _FAMILIAR_PART if shape in _MOVABLE_PARTS else 0.0


def _effort(shape: tuple[int, ...]) -> float | None:
    """Effort in first position, or None when it cannot be held or strummed."""
    played = [i for i, fret in enumerate(shape) if fret != _MUTED]
    if len(played) < 3:
        return None
    inside = played[-1] - played[0] - len(played) + 1
    held = grip(tuple(None if f == _MUTED else f for f in shape)) if inside <= 1 else None
    if held is None or held.reach > COMFORTABLE_REACH:
        return None
    if shape in _POWER_GRIPS:
        return _POWER_CHORD
    cost = held.fingers * _FINGER + shape.count(0) * _OPEN_STRING
    if held.barre:
        cost += _FULL_BARRE if held.barre >= 4 else _SMALL_BARRE
    if held.reach == COMFORTABLE_REACH:
        cost += _FOUR_FRETS
    if held.fingers == FINGERS:
        cost += _ALL_FINGERS
    if len(played) == 3:
        cost += _THIN
    cost += _OPEN_BETWEEN * sum(
        a > 0 and b == 0 and c > 0 for a, b, c in zip(shape, shape[1:], shape[2:], strict=False)
    )
    return cost + (5 - played[-1]) * _MUTED_LOW + played[0] * _MUTED_HIGH + inside * _MUTED_INSIDE


@lru_cache(maxsize=64)
def _tuned(strings: tuple[int, ...]) -> _TunedShapes:
    shapes = _shapes()
    played = shapes.frets != _MUTED
    pitches = shapes.frets + np.array(strings, dtype=np.int16)
    bits = np.where(played, np.left_shift(1, pitches % 12), 0)
    lowest = np.where(played, pitches, 999).min(axis=1)
    # A shape means what it means in the books when all strings it uses are tuned as usual, or all
    # moved by the same amount. So drop D keeps every shape without the sixth string.
    offsets = np.array(strings, dtype=np.int16) - np.array(STANDARD.strings, dtype=np.int16)
    highest = np.where(played, offsets, -999).max(axis=1)
    usual = np.where(played, offsets, 999).min(axis=1) == highest
    known = np.where(usual, shapes.known, 0.0)
    return _TunedShapes(np.bitwise_or.reduce(bits, axis=1), lowest % 12, known)
