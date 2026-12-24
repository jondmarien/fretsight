"""The musical half of a `SongAnalysis`, built in one call."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from fretsight_worker.contracts import (
    Arrangement,
    Bar,
    ChordEvent,
    Key,
    Section,
    SyncPoint,
    Tuning,
    TuningSuggestion,
)
from fretsight_worker.music.arrange import arrange
from fretsight_worker.music.grid import build_bars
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
) -> Score:
    """Bars, chords, a tuning and three arrangements from what the models heard.

    Never fails on poor input: missing beats, chords or notes give an emptier score and a warning.
    """
    warnings = []
    if len(grid.beats_ms) < 2:
        warnings.append("No steady beat was found, so the bars are an even grid.")
    bars, sync_points, tempo = build_bars(grid, duration_ms, notes)
    events = snap_chords(chords, bars)
    grid_notes = quantize_notes(notes, bars)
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

    suggestions = suggest(grid_notes, events, bars)
    tuning, capo = suggestions[0].tuning, suggestions[0].capo
    arranged = arrange(grid_notes, events, bars, tuning, capo)
    return Score(
        tempo_bpm=tempo,
        key=key,
        bars=bars,
        sync_points=sync_points,
        sections=find_sections(events, bars),
        chords=arranged.chords,
        tuning=tuning,
        capo=capo,
        suggestions=suggestions,
        arrangements=arranged.arrangements,
        warnings=warnings + arranged.warnings,
    )
