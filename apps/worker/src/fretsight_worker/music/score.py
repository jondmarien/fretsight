"""The musical half of a `SongAnalysis`, built in one call."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from fretsight_worker.contracts import (
    Arrangement,
    Bar,
    ChordEvent,
    Interpretation,
    Key,
    Section,
    SyncPoint,
    Tuning,
    TuningSuggestion,
)
from fretsight_worker.music.arrange import arrange
from fretsight_worker.music.grid import build_bars
from fretsight_worker.music.interpretation import (
    interpreted_chords,
    interpreted_sections,
    real_notes,
)
from fretsight_worker.music.key import find_key
from fretsight_worker.music.quantize import quantize_notes, snap_chords
from fretsight_worker.music.sections import find_sections
from fretsight_worker.music.suggest import suggest
from fretsight_worker.music.theory import NO_CHORD, key_uses_flats, transpose_symbol
from fretsight_worker.types import BeatGrid, RawChord, RawNote


@dataclass(frozen=True)
class Score:
    """Everything the pipeline knows about the music. Names follow `SongAnalysis`."""

    tempo_bpm: float
    key: Key | None
    bars: list[Bar]
    sync_points: list[SyncPoint]
    sections: list[Section]
    chords: list[ChordEvent]
    tuning: Tuning
    capo: int
    suggestions: list[TuningSuggestion]
    arrangements: list[Arrangement]
    warnings: list[str]
    """Plain sentences for the user, for `provenance.warnings`."""


def build_score(
    grid: BeatGrid,
    chords: Sequence[RawChord],
    notes: Sequence[RawNote],
    duration_ms: float,
    *,
    interpretation: Interpretation | None = None,
) -> Score:
    """Bars, chords, a tuning and three arrangements from what the models heard.

    An `interpretation` has the last word on chords, false notes and section names, and an opinion
    on the tuning and the simplified versions. Its beats count in `grid.beats_ms` and its false
    notes in `notes`, so both must be in the order in which they were sent.

    Never fails on poor input: missing beats, chords or notes give an emptier score and a warning.
    """
    warnings = []
    if len(grid.beats_ms) < 2:
        warnings.append("No steady beat was found, so the bars are an even grid.")
    if interpretation:
        notes = real_notes(notes, interpretation)
    bars, sync_points, tempo = build_bars(grid, duration_ms, notes)
    if interpretation:
        chords = interpreted_chords(interpretation, grid.beats_ms, chords, bars)
    events = snap_chords(chords, bars)
    # An answer without false notes may just have nothing to say, so our own filter stays.
    checked = interpretation is not None and bool(interpretation.falseNotes)
    grid_notes = quantize_notes(notes, bars, checked=checked)
    key = find_key(events, grid_notes)
    if key:
        flats = key_uses_flats(key.tonic, key.mode)
        events = [
            e.model_copy(update={"symbol": transpose_symbol(e.symbol, 0, flats=flats)})
            for e in events
        ]
    if not any(event.symbol != NO_CHORD for event in events):
        warnings.append("No chords were found, so there is no strumming version.")
    if not grid_notes:
        warnings.append("No guitar notes were found, so the original version is empty.")

    sections = interpreted_sections(interpretation, grid.beats_ms, bars) if interpretation else []
    suggestions = suggest(
        grid_notes, events, bars, hint=interpretation.tuningHint if interpretation else None
    )
    tuning, capo = suggestions[0].tuning, suggestions[0].capo
    style = interpretation.style if interpretation else None
    arranged = arrange(grid_notes, events, bars, tuning, capo, style=style)
    return Score(
        tempo_bpm=tempo,
        key=key,
        bars=bars,
        sync_points=sync_points,
        sections=sections or find_sections(events, bars),
        chords=arranged.chords,
        tuning=tuning,
        capo=capo,
        suggestions=suggestions,
        arrangements=arranged.arrangements,
        warnings=warnings + arranged.warnings,
    )
