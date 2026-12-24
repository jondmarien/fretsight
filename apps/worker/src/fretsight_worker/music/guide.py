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
    heard: dict[str, Counter[int]] = {}
    for note in notes:
        chord = track.at(note.start)
        if chord:
            heard.setdefault(chord.symbol, Counter())[note.midi] += 1
    shapes = {
        symbol: _best_shape(symbol, heard.get(symbol, Counter()), tuning, capo)
        for symbol in {c.symbol for c in chords}
    }
    return [c.model_copy(update={"shape": shapes[c.symbol]}) for c in chords]


def _best_shape(
    symbol: str, heard: Counter[int], tuning: Tuning, capo: int
) -> list[int | None] | None:
    total = heard.total()

    def cost(shape: Voicing) -> float:
        if not total:
            return shape.cost
        held = set(shape.pitches(tuning, capo).values())
        covered = sum(count for midi, count in heard.items() if midi in held)
        return shape.cost - _COVERAGE * covered / total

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
        guides.append(Guide(frets, pitches[index], weight) if frets and weight else None)

    def at(tick: int) -> Guide | None:
        index = track.index_at(tick)
        return None if index is None else guides[index]

    return at


def _pitches(shape: Sequence[int | None] | None, tuning: Tuning, capo: int) -> frozenset[int]:
    return frozenset(
        tuning.strings[i] + capo + fret for i, fret in enumerate(shape or ()) if fret is not None
    )
