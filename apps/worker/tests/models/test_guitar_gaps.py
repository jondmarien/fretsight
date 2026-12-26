"""From what the guitar model hears to notes, with the model replaced by a fake."""

from __future__ import annotations

from itertools import pairwise

import numpy as np
import pytest

from fretsight_worker.models import guitar_gaps
from fretsight_worker.models.guitar_gaps import (
    BATCH,
    HOP,
    MARGIN,
    WINDOW,
    GuitarGapsTranscriber,
    Heard,
    find_notes,
    listen,
    peaks,
    windows,
)
from fretsight_worker.types import SAMPLE_RATE, JobCancelled

KEY = 64 - 21
"""The open high E string."""


def silence(frames: int = 200) -> Heard:
    return Heard(*(np.zeros((frames, 88), np.float32) for _ in range(3)))


def attack(output: np.ndarray, at: float, key: int = KEY, height: float = 0.9) -> None:
    """The triangle that the model draws around a moment, given in frames."""
    for frame in range(max(0, int(at) - 6), min(len(output), int(at) + 7)):
        output[frame, key] = max(output[frame, key], height * (1 - abs(frame - at) / 5))


def test_a_moment_between_two_frames_is_found() -> None:
    heard = silence()
    attack(heard.onset, 50.3)
    found, shift = peaks(heard.onset, 0.3, 2)
    assert np.argwhere(found).tolist() == [[50, KEY]]
    assert 50 + shift[50, KEY] == pytest.approx(50.3, abs=0.05)
    assert not peaks(silence().onset, 0.3, 2)[0].any()


@pytest.mark.parametrize("at", [0, 0.4, 1, 1.6, 2, 197, 198, 199])
def test_a_note_at_the_very_start_or_end_is_found(at: float) -> None:
    heard = silence()
    attack(heard.onset, at)
    heard.frame[int(at) :, KEY] = 0.8
    [note] = find_notes(heard)
    assert note.start == pytest.approx(at / 100, abs=0.006)
    assert note.end >= note.start


def test_a_note_lasts_until_it_fades() -> None:
    heard = silence()
    attack(heard.onset, 50)
    heard.frame[50:120, KEY] = 0.8
    [note] = find_notes(heard)
    assert (note.midi, note.start, note.end) == (64, 0.5, 1.2)
    assert note.confidence == pytest.approx(0.9)


def test_a_released_note_ends_there_unless_the_release_comes_right_after_the_attack() -> None:
    heard = silence()
    attack(heard.onset, 50)
    heard.frame[50:120, KEY] = 0.8
    attack(heard.offset, 110)
    assert find_notes(heard)[0].end == pytest.approx(1.1)
    heard.offset[:] = 0
    attack(heard.offset, 60)
    assert find_notes(heard)[0].end == pytest.approx(1.2)


def test_a_string_struck_again_while_it_rings_gives_two_notes() -> None:
    heard = silence()
    attack(heard.onset, 50)
    attack(heard.onset, 90)
    heard.frame[50:120, KEY] = 0.8
    assert [(note.start, note.end) for note in find_notes(heard)] == [(0.5, 0.89), (0.9, 1.2)]


def test_a_note_still_sounding_at_the_end_stops_there() -> None:
    heard = silence()
    attack(heard.onset, 150)
    heard.frame[150:, KEY] = 0.8
    assert find_notes(heard)[0].end == pytest.approx(1.99)


@pytest.mark.parametrize("frames", [1, 999, 1000, 1001, 1801, 24_000])
def test_every_frame_is_kept_once_and_heard_in_context(frames: int) -> None:
    kept = [(start, first, last) for start, first, last in windows(frames)]
    assert kept[0][1] == 0
    assert kept[-1][2] == frames
    for (_, _, last), (start, first, _) in pairwise(kept):
        assert last == first == start + MARGIN
    assert all(start <= first < last <= start + WINDOW for start, first, last in kept)


class Metronome:
    """Hears an attack wherever the signal is loud, and nothing else."""

    batch = BATCH

    def __init__(self, broken_on: str = "") -> None:
        self.device = "cpu"
        self.broken_on = broken_on
        self.batches: list[int] = []

    def move_to(self, device: str) -> None:
        self.device = device

    def prepare(self, samples):
        mono = np.zeros(samples.shape[1] * guitar_gaps.MODEL_RATE // SAMPLE_RATE, np.float32)
        loud = np.flatnonzero(samples[0] > 0.5) * guitar_gaps.MODEL_RATE // SAMPLE_RATE
        mono[loud] = 1
        return mono

    def hear(self, windows) -> list[Heard]:
        if self.device == self.broken_on:
            raise RuntimeError("out of memory")
        self.batches.append(len(windows))
        return [self._hear(window) for window in windows]

    def _hear(self, window) -> Heard:
        assert window.shape == (WINDOW * HOP,)
        heard = silence(WINDOW)
        for sample in np.flatnonzero(window):
            at = int(sample) // HOP
            attack(heard.onset, at)
            heard.frame[at : at + 20, KEY] = 0.8
        return heard


def test_notes_keep_their_time_across_windows(make_audio, recorder) -> None:
    times = [0.5, 7.9, 8.0 + 1.1, 12.0, 17.2, 23.4]
    samples = np.zeros((2, 24 * SAMPLE_RATE), np.float32)
    samples[:, [round(at * SAMPLE_RATE) for at in times]] = 0.9
    report = recorder()
    transcriber = GuitarGapsTranscriber("cuda", load=lambda: Metronome(broken_on="cuda"))
    notes = transcriber.transcribe(make_audio(samples), report)
    assert [note.start_ms for note in notes] == pytest.approx([at * 1000 for at in times], abs=10)
    assert {note.midi for note in notes} == {64}
    assert [note.confidence for note in notes] == pytest.approx([0.9] * 6)
    assert transcriber.device_used == "cpu", "a full graphics card is not the end"
    assert report.values == sorted(report.values)
    assert report.values[-1] == 1.0


def test_a_recording_shorter_than_a_window(make_audio, recorder) -> None:
    samples = np.zeros((2, SAMPLE_RATE // 2), np.float32)
    samples[:, SAMPLE_RATE // 4] = 0.9
    audio = make_audio(samples)
    [note] = GuitarGapsTranscriber(load=Metronome).transcribe(audio, recorder())
    assert note.start_ms == pytest.approx(250, abs=10)
    assert note.end_ms <= audio.duration_ms
    quiet = make_audio(np.zeros((2, 100), np.float32), "quiet.wav")
    assert GuitarGapsTranscriber(load=Metronome).transcribe(quiet, recorder()) == []


def test_it_can_be_cancelled_between_batches(recorder) -> None:
    report = recorder(cancel_at=0.01)
    model = Metronome()
    with pytest.raises(JobCancelled):
        listen(model, np.zeros(60 * guitar_gaps.MODEL_RATE, np.float32), report)
    assert len(report.values) == 1
    assert model.batches == [BATCH]


def test_a_long_recording_never_needs_more_than_a_batch_at_once() -> None:
    model = Metronome()
    listen(model, np.zeros(60 * guitar_gaps.MODEL_RATE, np.float32), lambda _: None)
    assert model.batches == [BATCH, BATCH]
    assert sum(model.batches) == len(list(windows(6000)))


@pytest.mark.parametrize("batch", [1, 3, 32])
def test_the_size_of_a_batch_does_not_change_what_is_heard(batch: int) -> None:
    signal = np.zeros(60 * guitar_gaps.MODEL_RATE, np.float32)
    signal[[8_000, 128_500, 300_000, 700_000]] = 1
    usual, other = Metronome(), Metronome()
    other.batch = batch
    expected, heard = (listen(model, signal, lambda _: None) for model in (usual, other))
    assert other.batches[0] == min(batch, len(list(windows(6000))))
    assert len(find_notes(heard)) == 4
    assert find_notes(heard) == find_notes(expected)
