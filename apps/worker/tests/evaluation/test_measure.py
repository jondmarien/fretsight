"""The scores decide whether a change to the music code is kept, so they need checking as well."""

import json
from pathlib import Path

import pytest

pytest.importorskip("mir_eval", reason="needs the eval extra")

from fretsight_worker.evaluation import guitarset, measure
from fretsight_worker.evaluation.__main__ import choose, score_take
from fretsight_worker.evaluation.guitarset import LabelledNote, Take
from fretsight_worker.evaluation.measure import ONSET_TOLERANCE, TimedNote
from fretsight_worker.types import BeatGrid

BEATS = [i * 0.5 for i in range(16)]
"""Four bars of 4/4 at 120 BPM."""


def take(**changes) -> Take:
    # The open strings one after the other, one on each beat, string 6 first.
    notes = [
        LabelledNote(i * 0.5, i * 0.5 + 0.45, 40 + pitch, 6 - i)
        for i, pitch in enumerate((0, 5, 10, 15, 19, 24))
    ]
    values = {
        "name": "00_Test-120-C_comp",
        "audio": Path("unused.wav"),
        "notes": notes,
        "beats": BEATS,
        "chord_intervals": [(0.0, 4.0), (4.0, 8.0)],
        "chord_labels": ["C:maj", "A:min"],
    }
    return Take(**{**values, **changes})


def played(labels: list[LabelledNote], *, late: float = 0.0) -> list[TimedNote]:
    return [TimedNote(n.start + late, n.end + late, round(n.midi), n.string) for n in labels]


def test_a_perfect_answer_scores_one_and_no_answer_zero() -> None:
    labels = take()
    assert set(measure.note_f1(labels, played(labels.notes), ONSET_TOLERANCE).values()) == {1.0}
    assert set(measure.note_f1(labels, [], ONSET_TOLERANCE).values()) == {0.0}


def test_missing_and_extra_notes_cost_recall_and_precision() -> None:
    labels = take()
    half = measure.note_f1(labels, played(labels.notes[:3]), ONSET_TOLERANCE)
    assert (half["precision"], half["recall"]) == (1.0, 0.5)
    extra = [*played(labels.notes), *(TimedNote(5.0 + i, 5.4 + i, 70, 1) for i in range(2))]
    more = measure.note_f1(labels, extra, ONSET_TOLERANCE)
    assert (more["precision"], more["recall"]) == (0.75, 1.0)


def test_a_note_counts_only_near_its_time_and_at_its_pitch() -> None:
    labels = take()
    assert measure.note_f1(labels, played(labels.notes, late=0.04), ONSET_TOLERANCE)["f1"] == 1.0
    assert measure.note_f1(labels, played(labels.notes, late=0.06), ONSET_TOLERANCE)["f1"] == 0.0
    sharp = [TimedNote(n.start, n.end, n.midi + 1, n.string) for n in played(labels.notes)]
    assert measure.note_f1(labels, sharp, ONSET_TOLERANCE)["f1"] == 0.0


def test_the_string_is_scored_apart_from_the_pitch() -> None:
    labels = take()
    notes = played(labels.notes)
    moved = [
        TimedNote(n.start, n.end, n.midi, 6 if i < 3 else n.string) for i, n in enumerate(notes)
    ]
    scores = measure.note_f1(labels, moved, ONSET_TOLERANCE)
    assert scores["f1"] == 1.0
    assert scores["same_string"] == pytest.approx(4 / 6)
    assert scores["tab_f1"] == pytest.approx(4 / 6)


def test_chords_are_weighted_by_how_long_they_last() -> None:
    labels = take()
    right = measure.chord_scores(labels, [(0.0, 4.0), (4.0, 8.0)], ["C", "Am"])
    assert right == {"root": 1.0, "majmin": 1.0, "sevenths": 1.0}
    late = measure.chord_scores(labels, [(0.0, 6.0), (6.0, 8.0)], ["C", "Am"])
    assert late["root"] == pytest.approx(0.75)
    major = measure.chord_scores(labels, [(0.0, 4.0), (4.0, 8.0)], ["C", "A"])
    assert (major["root"], major["majmin"]) == (1.0, 0.5)
    assert measure.chord_scores(labels, [], [])["root"] == 0.0


def test_a_chord_outside_the_vocabulary_is_left_out_not_failed() -> None:
    power = take(chord_intervals=[(0.0, 8.0)], chord_labels=["C:5"])
    scores = measure.chord_scores(power, [(0.0, 8.0)], ["C"])
    assert scores["root"] == 1.0
    assert "majmin" not in scores


def test_beats() -> None:
    # mir_eval ignores the first five seconds, while listeners find the beat.
    beats = [i * 0.5 for i in range(40)]
    labels = take(beats=beats)
    grid = BeatGrid(beats_ms=[b * 1000 for b in beats], downbeats_ms=[b * 1000 for b in beats[::4]])
    assert measure.beat_f1(labels, grid) == 1.0
    assert measure.beat_f1(labels, BeatGrid(beats_ms=[], downbeats_ms=[])) == 0.0


def test_a_perfectly_heard_take_comes_out_right_in_the_tab() -> None:
    labels = take()
    heard = {
        "duration_ms": 8000.0,
        "grid": {
            "beats_ms": [b * 1000 for b in BEATS],
            "downbeats_ms": [b * 1000 for b in BEATS[::4]],
        },
        "chords": [
            {"start_ms": 0.0, "end_ms": 4000.0, "symbol": "C", "confidence": 0.9},
            {"start_ms": 4000.0, "end_ms": 8000.0, "symbol": "Am", "confidence": 0.9},
        ],
        "notes": [
            {
                "start_ms": n.start * 1000,
                "end_ms": n.end * 1000,
                "midi": round(n.midi),
                "confidence": 0.9,
            }
            for n in labels.notes
        ],
    }
    scores = score_take(labels, heard)
    assert scores["Notes heard, all, F1"] == 1.0
    assert scores["Notes written, F1"] == 1.0
    assert scores["Chords written, root"] == 1.0
    # Just under the limit for ghosts, and more than the music code itself would throw away.
    heard["notes"].append({"start_ms": 5000.0, "end_ms": 5400.0, "midi": 71, "confidence": 0.38})
    assert score_take(labels, heard)["Notes heard, all, F1"] < 1.0
    assert score_take(labels, heard)["Notes written, F1"] == 1.0


def test_the_same_seed_always_picks_the_same_takes_half_of_each_kind() -> None:
    takes = [take(name=f"{i:02}_Test_{kind}") for i in range(20) for kind in ("comp", "solo")]
    picked = choose(takes, 10, seed=1)
    assert picked == choose(takes, 10, seed=1)
    assert picked != choose(takes, 10, seed=2)
    assert sum(t.is_solo for t in picked) == 5
    assert len({t.name for t in picked}) == 10


@pytest.mark.parametrize("columns", [False, True])
def test_reads_a_guitarset_take_in_both_ways_jams_stores_rows(
    tmp_path: Path, *, columns: bool
) -> None:
    def data(*rows: tuple[float, float, object]) -> object:
        if columns:
            times, durations, values = zip(*rows, strict=True)
            return {"time": times, "duration": durations, "value": values}
        return [{"time": t, "duration": d, "value": v} for t, d, v in rows]

    def notes(source: str, *rows: tuple[float, float, object]) -> dict:
        return {
            "namespace": "note_midi",
            "annotation_metadata": {"data_source": source},
            "data": data(*rows),
        }

    annotations = [
        # GuitarSet counts strings from the lowest, starting at 0. We count from the highest.
        notes("0", (1.0, 0.5, 43.02)),
        notes("5", (0.0, 0.5, 64.0)),
        {"namespace": "beat_position", "data": data((0.5, 0.0, 2), (0.0, 0.0, 1))},
        {"namespace": "chord", "data": data((0.0, 2.0, "G:maj"))},
        {"namespace": "chord", "data": data((0.0, 2.0, "G:7"))},
    ]
    for name in ("00_A-100-G_comp", "00_NoAudio-100-G_comp"):
        path = tmp_path / "annotation" / f"{name}.jams"
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps({"annotations": annotations}), encoding="utf-8")
    (tmp_path / "audio_mono-mic").mkdir()
    (tmp_path / "audio_mono-mic" / "00_A-100-G_comp_mic.wav").touch()

    [found] = guitarset.load(tmp_path)
    assert [(n.string, n.fret) for n in found.notes] == [(1, 0), (6, 3)]
    assert found.beats == [0.0, 0.5]
    assert found.chord_labels == ["G:7"], "what was played, not what the sheet said"
    assert not found.is_solo


def test_a_folder_without_recordings_says_what_to_do(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="--download"):
        guitarset.load(tmp_path)
