"""Splits a song into parts by the chord sequences that come back.

Chords show where a part repeats, not whether it is a verse or a chorus, so repeated parts get
neutral names that the user can change.
"""

from __future__ import annotations

from collections.abc import Sequence
from itertools import groupby, pairwise
from string import ascii_uppercase

from fretsight_worker.contracts import Bar, ChordEvent, Section
from fretsight_worker.music.theory import parse_chord
from fretsight_worker.music.timeline import bar_ticks

MAX_SECTIONS = 100
_PHRASE = 4
"""Bars per phrase in nearly all songs with chords."""
_ALIKE = 0.75
"""Share of a phrase that must match to count as the same."""
_HALVES = 2

type _BarChords = tuple[tuple[int, bool] | None, ...]
"""Root and minor of the chord in each half of a bar."""


def find_sections(chords: Sequence[ChordEvent], bars: Sequence[Bar]) -> list[Section]:
    """Ordered sections that cover all bars. Empty when there are no chords to compare."""
    harmony = _harmony(chords, bars)
    sounding = [i for i, bar in enumerate(harmony) if any(bar)]
    if not sounding:
        return []
    first, last = sounding[0], sounding[-1] + 1
    phrases = _phrases(harmony, first, last)
    parts: list[tuple[int, int, int]] = [
        (kind, group[0][1], group[-1][2])
        for kind, items in groupby(phrases, key=lambda phrase: phrase[0])
        for group in [list(items)]
    ]
    sections = _named(parts)
    if first > 0:
        sections.insert(0, ("Intro", 0, first))
    if last < len(bars):
        sections.append(("Outro", last, len(bars)))
    return section_list(sections) if len(sections) <= MAX_SECTIONS else []


def section_list(parts: Sequence[tuple[str, int, int]]) -> list[Section]:
    """From (name, first bar, end)."""
    return [
        Section(id=f"sec-{i}", name=name, startBar=start, endBar=end)
        for i, (name, start, end) in enumerate(parts)
    ]


def _harmony(chords: Sequence[ChordEvent], bars: Sequence[Bar]) -> list[_BarChords]:
    """What sounds in each half bar. Extensions are ignored: detectors hear them on and off."""
    slots: list[list[dict[tuple[int, bool], int]]] = [[{} for _ in range(_HALVES)] for _ in bars]
    for event in chords:
        chord = parse_chord(event.symbol)
        if chord is None or event.bar >= len(bars):
            continue
        half = bar_ticks(bars[event.bar]) / _HALVES
        name = (chord.root, chord.minor)
        for i, slot in enumerate(slots[event.bar]):
            shared = min(event.tick + event.durationTicks, (i + 1) * half) - max(
                event.tick, i * half
            )
            if shared > 0:
                slot[name] = slot.get(name, 0) + round(shared)
    return [
        tuple(min(slot, key=lambda n: (-slot[n], n)) if slot else None for slot in bar)
        for bar in slots
    ]


def _phrases(harmony: list[_BarChords], first: int, last: int) -> list[tuple[int, int, int]]:
    """(kind, start, end) of four-bar phrases, cut where the most of them repeat."""
    best: list[tuple[int, int, int]] = []
    fewest = None
    for offset in range(min(_PHRASE, last - first)):
        edges = [first] if offset else []
        edges += [*range(first + offset, last, _PHRASE), last]
        kinds: list[list[_BarChords]] = []
        cut = []
        for start, end in pairwise(edges):
            phrase = harmony[start:end]
            kind = next((i for i, known in enumerate(kinds) if _alike(known, phrase)), len(kinds))
            if kind == len(kinds):
                kinds.append(phrase)
            cut.append((kind, start, end))
        if fewest is None or len(kinds) < fewest:
            best, fewest = cut, len(kinds)
    return best


def _alike(a: list[_BarChords], b: list[_BarChords]) -> bool:
    if len(a) != len(b):
        return False
    pairs = [(x, y) for p, q in zip(a, b, strict=True) for x, y in zip(p, q, strict=True)]
    return sum(x == y for x, y in pairs) >= _ALIKE * len(pairs)


def _named(parts: list[tuple[int, int, int]]) -> list[tuple[str, int, int]]:
    letters: dict[int, str] = {}
    for kind, _, _ in parts:
        number = len(letters)
        repeat = number // len(ascii_uppercase)
        letter = ascii_uppercase[number % len(ascii_uppercase)] + (
            str(repeat + 1) if repeat else ""
        )
        letters.setdefault(kind, f"Part {letter}")
    return [(letters[kind], start, end) for kind, start, end in parts]
