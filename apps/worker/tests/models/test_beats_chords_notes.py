"""The adapters around the models, with the models replaced by fakes."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.models.basic_pitch import BasicPitchTranscriber, join_windows
from fretsight_worker.models.beat_this import BeatThisTracker
from fretsight_worker.models.librosa_beats import strongest_phase
from fretsight_worker.models.lv_chordia import FRAME_MS, LvChordiaDetector
from fretsight_worker.models.template_chords import ROOTS, match_templates
from fretsight_worker.types import BeatGrid, JobCancelled, RawChord, RawNote, Stems

NO_STEMS = Stems(None, None, None)


class FakeBeats:
    def __init__(self, broken_on: str = "") -> None:
        self.device = "cpu"
        self.broken_on = broken_on

    def move_to(self, device: str) -> None:
        self.device = device

    def find(self, signal, report):
        report(0.5)
        if self.device == self.broken_on:
            raise RuntimeError("out of memory")
        return np.array([0.5, 0.02, 0.5, 1.7]), np.array([0.02])


def test_beats_are_sorted_unique_ms_inside_the_audio(make_audio, recorder) -> None:
    report = recorder()
    tracker = BeatThisTracker("cuda", load=lambda: FakeBeats(broken_on="cuda"))
    assert tracker.track(make_audio(), report) == BeatGrid([20.0, 500.0], [20.0])
    assert tracker.device_used == "cpu"
    assert report.values[-1] == 1.0


class FakeChords:
    def __init__(self) -> None:
        self.device = "cpu"

    def move_to(self, device: str) -> None:
        self.device = device

    def label_frames(self, path: Path, report):
        report(0.5)
        return ["N", "A:min7/b3", "A:min7/b3", "D:maj/3"], [1.0, 0.5, 0.7, 0.9]


def test_chords_use_our_notation(make_audio, recorder) -> None:
    detector = LvChordiaDetector(load=FakeChords)
    chords = detector.detect(make_audio(), NO_STEMS, recorder())
    assert [chord.symbol for chord in chords] == ["N.C.", "Am7/C", "D/F#"]
    assert chords[1] == RawChord(
        pytest.approx(FRAME_MS), pytest.approx(3 * FRAME_MS), "Am7/C", pytest.approx(0.6)
    )


def test_chords_never_run_on_metal() -> None:
    assert LvChordiaDetector("mps", load=FakeChords).device_used == "cpu"
    assert LvChordiaDetector("cuda", load=FakeChords).device_used == "cuda"


def test_notes_are_clean_and_sorted(make_audio, recorder) -> None:
    def model(path: Path, duration_ms: float, report):
        report(0.4)
        return [
            (0.5, 1.4, 64, 1.2),
            (0.5, 0.9, np.int64(40), np.float32(0.25)),
            (-0.001, 0.2, 52, 0.5),
            (1.1, 1.3, 60, 0.9),
        ]

    report = recorder()
    notes = BasicPitchTranscriber(load=lambda: model).transcribe(make_audio(), report)
    assert notes == [
        RawNote(0.0, 200.0, 52, 0.5),
        RawNote(500.0, 900.0, 40, 0.25),
        RawNote(500.0, 1000.0, 64, 1.0),
    ]
    assert type(notes[1].midi) is int
    assert report.values == [0.0, 0.4, 1.0]


def test_doubtful_notes_are_kept_for_the_later_steps(make_audio, recorder) -> None:
    def model(*_: object):
        return [(0.1 * i, 0.1 * i + 0.05, 60, level) for i, level in enumerate((0.9, 0.3, 0.01))]

    notes = BasicPitchTranscriber(load=lambda: model).transcribe(make_audio(), recorder())
    assert [note.confidence for note in notes] == [0.9, 0.3, 0.01]


def test_note_windows_join_up_to_the_last_moment() -> None:
    # Windows of 172 frames overlap by 30, so each adds 142. Frames are numbered as they belong.
    windows = np.stack([np.arange(172) - 15 + 142 * index for index in range(3)])[..., None]
    joined = join_windows(windows.astype(np.float32), 2.5)
    assert joined.shape == (355, 1)
    assert np.array_equal(joined[:, 0], np.arange(355))


@pytest.mark.parametrize("stage", ["beats", "chords", "notes"])
def test_cancelling_gets_through(stage: str, make_audio, recorder) -> None:
    audio, report = make_audio(), recorder(cancel_at=0.2)
    with pytest.raises(JobCancelled):
        if stage == "beats":
            BeatThisTracker(load=FakeBeats).track(audio, report)
        elif stage == "chords":
            LvChordiaDetector(load=FakeChords).detect(audio, NO_STEMS, report)
        else:
            BasicPitchTranscriber(load=lambda: lambda *a: a[2](0.4)).transcribe(audio, report)


def test_the_downbeat_is_the_most_accented_beat() -> None:
    assert strongest_phase([1, 1, 5, 1, 1, 1, 4, 1, 1], 4) == 2
    assert strongest_phase([1, 9], 4) == 0
    assert strongest_phase([], 4) == 0


def chroma_of(*pitches: int, frames: int) -> np.ndarray:
    chroma = np.full((12, frames), 0.05)
    chroma[list(pitches)] = 1.0
    return chroma


def test_templates_find_chords_and_silence() -> None:
    chroma = np.hstack(
        [
            chroma_of(9, 0, 4, frames=20),
            chroma_of(7, 11, 2, 5, frames=20),
            chroma_of(0, 4, 7, frames=20),
        ]
    )
    level = np.repeat([1.0, 1.0, 0.001], 20)
    labels, confidence = match_templates(chroma, level)
    assert labels == ["Am"] * 20 + ["G7"] * 20 + ["N.C."] * 20
    assert all(0 < value <= 1 for value in confidence)


def test_one_odd_frame_does_not_change_the_chord() -> None:
    chroma = chroma_of(0, 4, 7, frames=21)
    chroma[:, 10] = chroma_of(9, 0, 4, frames=1)[:, 0]
    labels, _ = match_templates(chroma, np.ones(21))
    assert labels == ["C"] * 21


def test_templates_cover_every_root() -> None:
    for root, name in enumerate(ROOTS):
        chroma = chroma_of(root, (root + 4) % 12, (root + 7) % 12, frames=3)
        assert match_templates(chroma, np.ones(3))[0] == [name] * 3


def test_templates_accept_nothing() -> None:
    assert match_templates(np.zeros((12, 0)), np.zeros(0)) == ([], [])
