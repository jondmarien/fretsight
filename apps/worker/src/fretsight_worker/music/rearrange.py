"""The same song in another tuning, capo or key."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace

from fretsight_worker.contracts import Request, SongAnalysis, TabBar, TabBeat, Tuning
from fretsight_worker.music.arrange import all_three, assign, range_warnings, style_of
from fretsight_worker.music.fretting import Placement, Pluck
from fretsight_worker.music.key import transpose_key
from fretsight_worker.music.suggest import suggest
from fretsight_worker.music.tab import picking_fingers
from fretsight_worker.music.theory import key_uses_flats, transpose_symbol
from fretsight_worker.music.timeline import bar_starts
from fretsight_worker.music.tunings import PRESETS
from fretsight_worker.types import GridNote

_EARLIER_WARNING = re.compile(r"^\d+ of \d+ notes (are outside|were left out)")
_MAX_WARNINGS = 20


def rearrange(song: SongAnalysis, request: Request) -> SongAnalysis:
    """New strings and frets for the current original, and fresh simplified versions.

    Rhythm, note ids, techniques and the user's edits stay. Pitches only change by the
    transposition, or by an octave when the new setup cannot reach them.
    """
    shift = request.transpose - song.transpose
    original = next(a for a in song.arrangements if a.id == "original").bars
    key = transpose_key(song.key, shift)
    flats = key_uses_flats(key.tonic, key.mode) if key else None
    chords = song.chords
    if shift:
        chords = [
            c.model_copy(update={"symbol": transpose_symbol(c.symbol, shift, flats=flats)})
            for c in chords
        ]
    same_guitar = song.tuning.strings == request.tuning.strings and song.capo == request.capo
    notes = _plucks(song, original, shift, keep_strings=same_guitar)
    placed, shaped = assign(notes, chords, song.bars, request.tuning, request.capo)
    if same_guitar and not shift:
        # Nothing to refinger: the user's own positions are worth more than ours.
        bars = original
        found = []
    else:
        bars = _with_positions(original, placed.by_key)
        found = range_warnings(placed, len(notes))

    suggestions = song.suggestions
    if shift:
        # From the pitches as they should sound, not as they were folded into this tuning.
        wanted = [replace(note, midi=note.midi + shift) for note in grid_notes(original)]
        suggestions = suggest(wanted, shaped, song.bars, custom=_custom(request.tuning))
    kept = [w for w in song.provenance.warnings if not _EARLIER_WARNING.match(w)]
    provenance = song.provenance.model_copy(update={"warnings": (found + kept)[:_MAX_WARNINGS]})
    return song.model_copy(
        update={
            "key": key,
            "chords": shaped,
            "tuning": request.tuning,
            "capo": request.capo,
            "transpose": request.transpose,
            "suggestions": suggestions,
            "arrangements": all_three(
                bars,
                shaped,
                song.bars,
                request.tuning,
                request.capo,
                style=style_of(song.arrangements),
            ),
            "provenance": provenance,
        }
    )


def _plucks(
    song: SongAnalysis, original: Sequence[TabBar], shift: int, *, keep_strings: bool
) -> list[Pluck]:
    """The original's notes in reading order; the position in that order is the key."""
    starts = bar_starts(song.bars)
    result: list[Pluck] = []
    for bar in original:
        bar_end = starts[bar.index + 1]
        for beat in bar.beats:
            start = starts[bar.index] + beat.tick
            for note in beat.notes:
                result.append(
                    Pluck(
                        key=len(result),
                        start=start,
                        end=bar_end if note.letRing else start + beat.durationTicks,
                        midi=note.midi + shift,
                        weight=note.confidence + (2 if note.edited else 0),
                        string=note.string if keep_strings and note.edited else None,
                    )
                )
    return result


def _with_positions(original: Sequence[TabBar], placements: dict[int, Placement]) -> list[TabBar]:
    """The same beats with new positions. A beat that loses all its notes becomes a rest."""
    key = 0
    bars = []
    for bar in original:
        beats: list[TabBeat] = []
        for beat in bar.beats:
            notes = []
            for note in beat.notes:
                placement = placements.get(key)
                key += 1
                if placement:
                    notes.append(
                        note.model_copy(
                            update={
                                "string": placement.string,
                                "fret": placement.fret,
                                "midi": placement.midi,
                            }
                        )
                    )
            if any(note.finger for note in notes):
                fingers = picking_fingers([note.string for note in notes])
                notes = [n.model_copy(update={"finger": fingers.get(n.string)}) for n in notes]
            beats.append(beat.model_copy(update={"notes": notes}))
        bars.append(bar.model_copy(update={"beats": beats}))
    return bars


def grid_notes(bars: Sequence[TabBar]) -> list[GridNote]:
    return [
        GridNote(bar.index, beat.tick, beat.durationTicks, note.midi, note.confidence)
        for bar in bars
        for beat in bar.beats
        for note in beat.notes
    ]


def _custom(tuning: Tuning) -> Tuning | None:
    known = any(tuning.strings == preset.strings for preset in PRESETS)
    return None if known else tuning
