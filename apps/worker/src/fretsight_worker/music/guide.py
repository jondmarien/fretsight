"""Picks the shape a player would hold for each chord, given the notes that are really played."""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable, Sequence

from fretsight_worker.contracts import ChordEvent, Tuning
from fretsight_worker.music.fretting import Pluck
from fretsight_worker.music.positions import Guide
from fretsight_worker.music.timeline import ChordTrack
from fretsight_worker.music.voicings import Voicing, voicings

_OPTIONS = 40
_COVERAGE = 10.0
"""A shape that contains every note played over the chord beats one that is this much cheaper."""
_STRUCK_TOGETHER = 3
"""Notes at once that show the shape itself. They count this many times, because one hand held
them all. Notes one after the other may just as well be a melody around the shape."""


def fit_shapes(
    chords: Sequence[ChordEvent],
    starts: Sequence[int],
    notes: Iterable[Pluck],
    tuning: Tuning,
    capo: int,
) -> list[ChordEvent]:
    """Give every chord a diagram. One symbol keeps one shape through the song, so the hand and
    the diagrams stay predictable."""
    track = ChordTrack(chords, starts)
    heard: dict[str, list[tuple[int, float]]] = {}
    notes = list(notes)
    at_once = Counter(note.start for note in notes)
    for note in notes:
        chord = track.at(note.start)
        if chord:
            chordal = at_once[note.start] >= _STRUCK_TOGETHER
            value = _COVERAGE * (_STRUCK_TOGETHER if chordal else 1)
            heard.setdefault(chord.symbol, []).append((note.midi, value))
    shapes = {
        symbol: _best_shape(symbol, heard.get(symbol, []), tuning, capo)
        for symbol in {c.symbol for c in chords}
    }
    return [c.model_copy(update={"shape": shapes[c.symbol]}) for c in chords]


def _best_shape(
    symbol: str, heard: Sequence[tuple[int, float]], tuning: Tuning, capo: int
) -> list[int | None] | None:
    """`heard` is every note over this chord and what it is worth when the shape contains it."""

    def cost(shape: Voicing) -> float:
        held = set(shape.pitches(tuning, capo).values())
        covered = sum(value for midi, value in heard if midi in held)
        return shape.cost - covered / max(len(heard), 1)

    best = min(voicings(symbol, tuning, capo, _OPTIONS), key=cost, default=None)
    return list(best.frets) if best else None


def guide_for(
    chords: Sequence[ChordEvent],
    starts: Sequence[int],
    notes: Iterable[Pluck],
    tuning: Tuning,
    capo: int,
) -> Callable[[int], Guide | None]:
    """Looks up the held shape at a song tick.

    The shape only counts as much as the notes agree with it. A riff or solo over a chord does not
    come out of its shape, and a wrongly detected chord must not bend the fingering.
    """
    track = ChordTrack(chords, starts)
    pitches = [_pitches(chord.shape, tuning, capo) for chord in track.chords]
    inside, total = Counter[int](), Counter[int]()
    for note in notes:
        index = track.index_at(note.start)
        if index is not None:
            total[index] += 1
            inside[index] += note.midi in pitches[index]
    guides: list[Guide | None] = []
    for index, chord in enumerate(track.chords):
        agreement = inside[index] / total[index] if total[index] else 0
        # Rounded so that equal chords share their cached states.
        weight = round(max(chord.confidence, 0.3) * agreement**8, 1)
        frets = tuple(chord.shape) if chord.shape else ()
        guides.append(Guide(frets, weight) if frets and weight else None)

    def at(tick: int) -> Guide | None:
        index = track.index_at(tick)
        return None if index is None else guides[index]

    return at


def _pitches(shape: Sequence[int | None] | None, tuning: Tuning, capo: int) -> frozenset[int]:
    return frozenset(
        tuning.strings[i] + capo + fret for i, fret in enumerate(shape or ()) if fret is not None
    )
