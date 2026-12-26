"""Scores one take against its labels. Times are seconds, scores 0 to 1."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import mir_eval
import numpy as np

from fretsight_worker.contracts import Bar
from fretsight_worker.evaluation.guitarset import Take
from fretsight_worker.evaluation.harte import to_harte
from fretsight_worker.music.score import Score
from fretsight_worker.types import BeatGrid, RawChord, RawNote

ONSET_TOLERANCE = 0.05
WRITTEN_TOLERANCE = 0.1
"""Written notes sit on a sixteenth grid, so they may be further from the player's real onset."""


@dataclass(frozen=True)
class TimedNote:
    start: float
    end: float
    midi: int
    string: int | None = None


def match(take: Take, notes: Sequence[TimedNote], tolerance: float) -> list[tuple[int, int]]:
    """Pairs of a label and a note, by index, with the same pitch and nearly the same onset."""
    if not take.notes or not notes:
        return []
    return mir_eval.transcription.match_notes(
        np.array([[n.start, max(n.end, n.start + 0.01)] for n in take.notes]),
        mir_eval.util.midi_to_hz(np.array([n.midi for n in take.notes])),
        np.array([[n.start, max(n.end, n.start + 0.01)] for n in notes]),
        mir_eval.util.midi_to_hz(np.array([float(n.midi) for n in notes])),
        onset_tolerance=tolerance,
        offset_ratio=None,
    )


def note_f1(take: Take, notes: Sequence[TimedNote], tolerance: float) -> dict[str, float]:
    """Pitch and onset must match. `tab_f1` also needs the same string, and so the same fret."""
    if not notes:
        return {"precision": 0.0, "recall": 0.0, "f1": 0.0, "tab_f1": 0.0, "same_string": 0.0}
    pairs = match(take, notes, tolerance)
    same = sum(take.notes[r].string == notes[e].string for r, e in pairs)
    total = len(take.notes) + len(notes)
    return {
        "precision": len(pairs) / len(notes),
        "recall": len(pairs) / len(take.notes),
        "f1": 2 * len(pairs) / total,
        "tab_f1": 2 * same / total,
        "same_string": same / len(pairs) if pairs else 0.0,
    }


def chord_scores(
    take: Take, intervals: Sequence[tuple[float, float]], symbols: Sequence[str]
) -> dict[str, float]:
    reference = np.array(take.chord_intervals)
    kept = [(i, s) for i, s in zip(intervals, symbols, strict=True) if i[1] > i[0]]
    if not kept:
        return {"root": 0.0, "majmin": 0.0, "sevenths": 0.0}
    spans, labels = mir_eval.util.adjust_intervals(
        np.array([i for i, _ in kept]),
        [to_harte(s) for _, s in kept],
        reference.min(),
        reference.max(),
        "N",
        "N",
    )
    merged, expected, found = mir_eval.util.merge_labeled_intervals(
        reference, list(take.chord_labels), spans, labels
    )
    weights = mir_eval.util.intervals_to_durations(merged)
    scores = {}
    for name in ("root", "majmin", "sevenths"):
        marks = getattr(mir_eval.chord, name)(expected, found)
        # -1 = the played chord is outside this vocabulary, such as a power chord for majmin. A take
        # with nothing to compare has no score, which is not the same as scoring zero.
        if (marks >= 0).any():
            scores[name] = float(mir_eval.chord.weighted_accuracy(marks, weights))
    return scores


def beat_f1(take: Take, grid: BeatGrid) -> float:
    found = np.array(grid.beats_ms) / 1000
    return float(mir_eval.beat.f_measure(np.array(take.beats), found)) if found.size else 0.0


def heard_notes(notes: Sequence[RawNote]) -> list[TimedNote]:
    return [TimedNote(n.start_ms / 1000, n.end_ms / 1000, n.midi, n.string) for n in notes]


def heard_chords(chords: Sequence[RawChord]) -> tuple[list[tuple[float, float]], list[str]]:
    return [(c.start_ms / 1000, c.end_ms / 1000) for c in chords], [c.symbol for c in chords]


def written_notes(score: Score) -> list[TimedNote]:
    """The original arrangement as the player would see and hear it."""
    original = next(a for a in score.arrangements if a.id == "original")
    return [
        TimedNote(
            seconds_at(score.bars[bar.index], beat.tick),
            seconds_at(score.bars[bar.index], beat.tick + beat.durationTicks),
            note.midi,
            note.string,
        )
        for bar in original.bars
        for beat in bar.beats
        for note in beat.notes
    ]


def written_chords(score: Score) -> tuple[list[tuple[float, float]], list[str]]:
    spans = [
        (
            seconds_at(score.bars[c.bar], c.tick),
            seconds_at(score.bars[c.bar], c.tick + c.durationTicks),
        )
        for c in score.chords
    ]
    return spans, [c.symbol for c in score.chords]


def seconds_at(bar: Bar, tick: int) -> float:
    ticks_per_beat = 3840 / bar.denominator
    marks = [*bar.beatsMs, bar.endMs]
    return float(np.interp(tick / ticks_per_beat, range(len(marks)), marks)) / 1000
