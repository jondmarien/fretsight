"""What one hand can hold. Frets are relative to the capo; 0 = open, None = not played."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache

COMFORTABLE_REACH = 4
"""Frets covered at once with one finger per fret, e.g. frets 5 to 8."""
MAX_REACH = 5
"""The hard limit: one stretched finger, e.g. frets 5 to 9."""
FINGERS = 4

type Frets = tuple[int | None, ...]


@dataclass(frozen=True, slots=True)
class Grip:
    lowest: int
    """Lowest fretted fret, 0 when every played string is open."""
    highest: int
    fingers: int
    barre: int
    """Strings covered by the flat index finger, 0 without a barre."""

    @property
    def reach(self) -> int:
        """Number of frets the hand covers."""
        return self.highest - self.lowest + 1 if self.lowest else 0


@lru_cache(maxsize=1 << 17)
def grip(frets: Frets) -> Grip | None:
    """How a hand would hold these frets, or None if it cannot."""
    fretted = [f for f in frets if f]
    if not fretted:
        return Grip(0, 0, 0, 0)
    lowest, highest = min(fretted), max(fretted)
    if highest - lowest >= MAX_REACH:
        return None
    if len(fretted) <= FINGERS and fretted.count(lowest) < 2:
        return Grip(lowest, highest, len(fretted), 0)
    barre = _barre(frets, lowest)
    # Two notes are easier with two fingers; a barre pays off when it frees one that is needed.
    if len(fretted) <= FINGERS and barre < 3:
        return Grip(lowest, highest, len(fretted), 0)
    if not barre:
        return None
    fingers = len(fretted) - fretted.count(lowest) + 1
    return Grip(lowest, highest, fingers, barre) if fingers <= FINGERS else None


def _barre(frets: Sequence[int | None], fret: int) -> int:
    """Strings a barre at this fret spans, 0 if an open string underneath would be silenced."""
    held = [i for i, f in enumerate(frets) if f == fret]
    first, last = held[0], held[-1]
    return 0 if any(f == 0 for f in frets[first:last]) else last - first + 1
