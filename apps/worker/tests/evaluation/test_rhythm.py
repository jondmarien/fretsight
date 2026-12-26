"""Whether a triplet was found is decided by these counts, so they need checking as well."""

import pytest

pytest.importorskip("mir_eval", reason="needs the eval extra")

from pathlib import Path

from music.music_checks import even_bars, grid_note

from fretsight_worker.evaluation.guitarset import LabelledNote, Take
from fretsight_worker.evaluation.rhythm import label_beats, rhythm_counts, summary

BEATS = [i * 0.5 for i in range(17)]


def take(*starts: float, late: float = 0.0) -> Take:
    """Notes at these beats, 120 BPM, each a semitone above the one before it."""
    notes = [
        LabelledNote(at * 0.5 + late, at * 0.5 + late + 0.1, 50 + i, 3)
        for i, at in enumerate(starts)
    ]
    return Take("00_Test-120-C_solo", Path("unused.wav"), notes, BEATS, [(0, 8)], ["C:maj"])


STRAIGHT = (0, 1, 1.5, 2, 2.25, 2.5, 2.75)
TRIPLET = (4, 4 + 1 / 3, 4 + 2 / 3)


def test_each_beat_of_the_labels_is_straight_in_thirds_or_neither() -> None:
    kinds = [beat.kind for beat in label_beats(take(*STRAIGHT, *TRIPLET, 6, 6.29))]
    assert kinds[:7] == ["plain", "straight", "straight", "plain", "thirds", "plain", "unclear"]


def test_a_player_who_is_always_late_is_not_off_the_grid() -> None:
    beats = label_beats(take(*STRAIGHT, *TRIPLET, late=0.03))
    assert [beat.kind for beat in beats][1:5] == ["straight", "straight", "plain", "thirds"]


def written(*ticks: int) -> list:
    return [grid_note(50 + i, tick // 3840, tick % 3840, 240) for i, tick in enumerate(ticks)]


def test_counts_what_is_on_its_step_and_which_beats_are_triplets() -> None:
    labels = take(*STRAIGHT, *TRIPLET)
    straight = [int(at * 960) for at in STRAIGHT]
    right = rhythm_counts(labels, even_bars(4), written(*straight, 3840, 4160, 4480))
    assert (right["notes"], right["notes right"]) == (10, 10)
    assert (right["thirds"], right["thirds found"]) == (1, 1)
    assert (right["straight"], right["straight in thirds"]) == (15, 0)
    assert summary([right])["Timing error of written notes, ms"] == pytest.approx(0, abs=0.5)

    # What sixteenths make of it: the first note of the triplet a little early, the last one late.
    wrong = rhythm_counts(labels, even_bars(4), written(*straight, 3840, 4080, 4560))
    assert (wrong["notes"], wrong["notes right"]) == (10, 8)
    assert (wrong["thirds"], wrong["thirds found"]) == (1, 0)


def test_a_triplet_where_nobody_played_one_is_false() -> None:
    labels = take(*STRAIGHT)
    ticks = [0, 960, 1440, 1920, 2240, 2560, 2640]
    counts = rhythm_counts(labels, even_bars(4), written(*ticks))
    assert (counts["straight"], counts["straight in thirds"]) == (16, 1)
    assert counts["notes right"] == 5


def test_a_bar_of_twelve_eighths_has_its_beats_in_thirds() -> None:
    bars = even_bars(4, numerator=12, denominator=8, beat_ms=500 / 3)
    labels = take(*TRIPLET)
    notes = [grid_note(50 + i, 1, i * 480, 480) for i in range(3)]
    assert rhythm_counts(labels, bars, notes)["thirds found"] == 1
