"""Pitch classes and chord symbols."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache

NO_CHORD = "N.C."
MAX_SYMBOL = 24
"""Longest chord symbol the song schema takes."""
_NATURAL = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
SHARP_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
FLAT_NAMES = ("C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B")
# What guitarists usually call these roots when no key says otherwise.
_MAJOR_NAMES = ("C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
_MINOR_NAMES = ("C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B")

_SYMBOL = re.compile(r"^([A-G][#b]?)([A-Za-z0-9#+()\-,°ø]*)(?:/([A-G][#b]?))?$")
_ALTERATION = re.compile(r"(add|sus|no|b|#|\+|-)?(\d+)")
_MINOR = re.compile(r"^(min|mi(?!n)|m(?!aj)|-)")
_MAJOR_SEVENTH = re.compile(r"(maj|ma(?!j)|M)(?=7|9|11|13)")
_SPELLED_OUT = (
    ("ø7", "m7b5"),
    ("ø", "m7b5"),
    ("°", "dim"),
    (",", ""),
    ("7alt", "alt"),
    ("alt", "7#5#9"),
    ("69", "6add9"),
)
_DEGREES = {2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 10, 9: 2, 11: 5, 13: 9}

_RAISED = (1, 6, 8)
"""C#, F# and G#. As the root of a half-diminished chord nobody calls them Db, Gb and Ab."""

_LETTER_STEPS = (0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6)
"""Letters from the root to a tone this many semitones above it."""


@dataclass(frozen=True)
class Chord:
    """A chord as pitch classes. `essential` tones give it its sound, the others may be left out."""

    root: int
    bass: int
    tones: frozenset[int]
    essential: frozenset[int]
    minor: bool
    quality: str
    known: bool = True
    """False when the suffix was not understood and only the triad is trusted."""

    def transposed(self, semitones: int) -> Chord:
        def move(pc: int) -> int:
            return (pc + semitones) % 12

        return Chord(
            root=move(self.root),
            bass=move(self.bass),
            tones=frozenset(map(move, self.tones)),
            essential=frozenset(map(move, self.essential)),
            minor=self.minor,
            quality=self.quality,
            known=self.known,
        )

    def triad(self) -> Chord:
        """The same chord without extensions or slash bass, for easier versions."""
        third = next((i for i in (4, 3, 5, 2) if (self.root + i) % 12 in self.tones), None)
        fifth = next((i for i in (7, 6, 8) if (self.root + i) % 12 in self.tones), 7)
        degrees = {0, fifth} | ({third} if third is not None else set())
        tones = frozenset((self.root + d) % 12 for d in degrees)
        essential = frozenset((self.root + d) % 12 for d in degrees - {7})
        return Chord(self.root, self.root, tones, essential, self.minor, "m" if self.minor else "")


def pitch_class(name: str) -> int:
    return (_NATURAL[name[0]] + name.count("#") - name.count("b")) % 12


def common_name(pc: int, *, minor: bool) -> str:
    return (_MINOR_NAMES if minor else _MAJOR_NAMES)[pc % 12]


@lru_cache(maxsize=4096)
def parse_chord(symbol: str) -> Chord | None:
    """None for `N.C.` and anything that is not a chord symbol."""
    match = _SYMBOL.match(symbol)
    if match is None or symbol == NO_CHORD:
        return None
    root_name, quality, bass_name = match.groups()
    root = pitch_class(root_name)
    bass = pitch_class(bass_name) if bass_name else root
    minor, degrees, known = _parse_quality(quality)
    optional = {7} if len(degrees) > 2 else set()
    if "13" in quality or "11" in quality:
        # Nobody plays every note of a 13th chord: keep the third, seventh and top extension.
        optional |= {2, 5} if "13" in quality else {2}
    tones = {(root + d) % 12 for d in degrees}
    essential = {(root + d) % 12 for d in degrees - optional}
    return Chord(
        root=root,
        bass=bass,
        tones=frozenset(tones | {bass}),
        essential=frozenset(essential | {bass}),
        minor=minor,
        quality=quality,
        known=known,
    )


@dataclass
class _Degrees:
    """Semitones above the root while a suffix is being read."""

    minor: bool = False
    third: int | None = 4
    fifth: int | None = 7
    extra: set[int] = field(default_factory=set)
    major_seventh: bool = False

    def apply(self, kind: str, degree: int) -> None:
        """One part of a suffix, such as `7`, `sus4`, `add9` or `b5`."""
        step = _DEGREES[degree]
        shift = {"b": -1, "-": -1, "#": 1, "+": 1}.get(kind, 0)
        if kind == "sus":
            self.third = step
        elif kind == "no":
            self.third = None if degree == 3 else self.third
            self.fifth = None if degree == 5 else self.fifth
        elif degree == 5:
            self.fifth = 7 + shift
        elif shift:
            self.extra.add((step + shift) % 12)
        elif kind == "add" or degree in (2, 4, 6):
            self.extra.add(step)
        else:
            self.extra.add(11 if self.major_seventh else 10)
            # A 13th chord also has the 9th in it, an 11th leaves it to the player.
            self.extra |= {step} if degree > 7 else set()
            self.extra |= {2} if degree == 13 else set()

    @property
    def all(self) -> set[int]:
        return {0, *self.extra, *(d for d in (self.third, self.fifth) if d is not None)}


def _parse_quality(quality: str) -> tuple[bool, set[int], bool]:
    """(is minor, semitones above the root, whether every part was understood)."""
    text = quality
    for written, plain in _SPELLED_OUT:
        text = text.replace(written, plain)
    found = _Degrees()
    if _MINOR.match(text):
        found.minor, found.third = True, 3
        text = _MINOR.sub("", text)
    if _MAJOR_SEVENTH.search(text):
        found.major_seventh = True
        found.extra.add(11)
        text = _MAJOR_SEVENTH.sub("", text)
    text = re.sub(r"^(maj|M)", "", text)
    if text == "5":
        return False, {0, 7}, True
    text = _read_family(text, found)
    understood = _read_parts(re.sub(r"[()]", "", text), found)
    return found.minor, found.all, understood


def _read_family(text: str, found: _Degrees) -> str:
    """Diminished, augmented and plain `sus`. Returns the rest of the suffix."""
    if text.startswith("hdim"):
        found.minor, found.third, found.fifth = True, 3, 6
        found.extra.add(10)
        return text[4:].removeprefix("7")
    if text.startswith("dim"):
        found.minor, found.third, found.fifth = True, 3, 6
        if text.startswith("dim7"):
            found.extra.add(9)
        return text[3:].removeprefix("7")
    if text.startswith(("aug", "+")):
        found.fifth = 8
        return text.removeprefix("aug").removeprefix("+")
    if text.startswith("sus") and not text[3:4].isdigit():
        return f"sus4{text[3:]}"
    return text


def _read_parts(text: str, found: _Degrees) -> bool:
    """Apply `7`, `sus4`, `add9`, ... one after the other. False at the first unknown part."""
    position = 0
    while position < len(text):
        part = _ALTERATION.match(text, position)
        if part is None or int(part[2]) not in _DEGREES:
            return False
        found.apply(part[1] or "", int(part[2]))
        position = part.end()
    return True


def transpose_symbol(symbol: str, semitones: int, *, flats: bool | None = None) -> str:
    """Move a symbol and spell it for the reader.

    `flats` follows the key; None uses the most common name for each chord.
    """
    chord = parse_chord(symbol)
    if chord is None:
        return symbol
    root_pc = (chord.root + semitones) % 12
    if chord.quality.startswith(("dim", "°")) or (
        chord.quality.startswith(("m7b5", "ø")) and root_pc in _RAISED
    ):
        # They nearly always lead up into the next chord: G#dim to Am, F#m7b5 to B7 or G.
        root = SHARP_NAMES[root_pc]
    elif flats is None:
        root = common_name(root_pc, minor=chord.minor)
    else:
        root = (FLAT_NAMES if flats else SHARP_NAMES)[root_pc]
    moved = f"{root}{chord.quality}"
    if "/" in symbol:
        moved += f"/{_bass_name(root, (chord.bass - chord.root) % 12)}"
    # An accidental can push a very long symbol over the limit of the schema.
    return moved if len(moved) <= MAX_SYMBOL else f"{root}{'m' if chord.minor else ''}"


def _bass_name(root: str, interval: int) -> str:
    """The bass by its place in the chord, so D has an F# in it and never a Gb."""
    pc = (pitch_class(root) + interval) % 12
    letters = "CDEFGAB"
    letter = letters[(letters.index(root[0]) + _LETTER_STEPS[interval]) % 7]
    offset = (pc - _NATURAL[letter] + 6) % 12 - 6
    if abs(offset) > 1:
        return (FLAT_NAMES if "b" in root else SHARP_NAMES)[pc]
    return letter + {-1: "b", 0: "", 1: "#"}[offset]


def key_uses_flats(tonic: str, mode: str) -> bool | None:
    """None for C major and A minor, which borrow from both sides: Bb and Eb, but also F#m."""
    major = (pitch_class(tonic) + (3 if mode == "minor" else 0)) % 12
    return None if major == 0 else major in (1, 3, 5, 8, 10)
