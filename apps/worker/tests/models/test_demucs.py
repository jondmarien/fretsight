from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.models.demucs import DemucsSeparator, separate_mix
from fretsight_worker.models.loading import downloading
from fretsight_worker.models.pcm import read_stereo
from fretsight_worker.types import JobCancelled, StageError

SEGMENT = 1000
SHARES = {"drums": 0.1, "vocals": 0.3, "guitar": 0.6}


class FakeModel:
    """Each source is a fixed share of the mix, so the right answer is known."""

    sources = tuple(SHARES)
    segment_frames = SEGMENT

    def __init__(self, broken_on: tuple[str, ...] = ()) -> None:
        self.device = "cpu"
        self.calls: list[tuple[str, int]] = []
        self._broken_on = broken_on

    def move_to(self, device: str) -> None:
        self.device = device

    def predict(self, mix: np.ndarray, start: int) -> np.ndarray:
        self.calls.append((self.device, start))
        if self.device in self._broken_on and start > 0:
            raise RuntimeError("out of memory")
        chunk = mix[:, start : start + SEGMENT]
        return np.stack([chunk * share for share in SHARES.values()])


def noise(frames: int) -> np.ndarray:
    return np.random.default_rng(3).normal(0, 0.1, (2, frames)).astype(np.float32)


@pytest.mark.parametrize("frames", [1, 2, 749, 750, 751, 1000, 1001, 5000])
def test_segments_join_without_seams(frames: int) -> None:
    mix = noise(frames)
    stems = separate_mix(FakeModel(), mix, lambda _: None)
    assert set(stems) == {"guitar", "vocals"}
    # The mean is added back to every source, as Demucs does, so allow for its share.
    tolerance = abs(mix.mean()) + 1e-5
    assert np.allclose(stems["guitar"], mix * 0.6, atol=tolerance)
    assert np.allclose(stems["vocals"], mix * 0.3, atol=tolerance)


def test_progress_moves_with_every_segment(make_audio, tmp_path: Path, recorder) -> None:
    report = recorder()
    model = FakeModel()
    DemucsSeparator(load=lambda: model).separate(make_audio(noise(7500)), tmp_path / "out", report)
    assert len(model.calls) == 10
    assert report.values == [pytest.approx(i / 10) for i in range(11)]


def test_stems_are_written_next_to_each_other(make_audio, tmp_path: Path) -> None:
    audio = make_audio(noise(3000))
    separator = DemucsSeparator(load=FakeModel)
    stems = separator.separate(audio, tmp_path / "out", lambda _: None)
    mix = read_stereo(audio.path)
    assert np.allclose(read_stereo(stems.guitarless), mix * 0.4, atol=1e-2)
    assert np.allclose(read_stereo(stems.instrumental), mix * 0.7, atol=1e-2)


def test_cancelling_stops_before_the_next_segment(make_audio, tmp_path: Path, recorder) -> None:
    model = FakeModel()
    out = tmp_path / "out"
    with pytest.raises(JobCancelled):
        DemucsSeparator("cuda", load=lambda: model).separate(
            make_audio(noise(7500)), out, recorder(cancel_at=0.3)
        )
    assert len(model.calls) == 3
    assert model.device == "cpu"
    assert not out.exists()


def test_a_broken_gpu_falls_back_to_the_cpu(make_audio, tmp_path: Path, recorder, caplog) -> None:
    report = recorder()
    model = FakeModel(broken_on=("cuda",))
    separator = DemucsSeparator("cuda", load=lambda: model)
    with caplog.at_level(logging.WARNING):
        stems = separator.separate(make_audio(noise(3000)), tmp_path / "out", report)
    assert stems.guitar is not None
    assert separator.device_used == "cpu"
    assert "Retrying on the CPU" in caplog.text
    assert report.values == sorted(report.values)


def test_a_gpu_that_returns_garbage_falls_back_to_the_cpu(make_audio, tmp_path: Path) -> None:
    class Garbage(FakeModel):
        def predict(self, mix: np.ndarray, start: int) -> np.ndarray:
            output = super().predict(mix, start)
            return output * np.nan if self.device == "mps" else output

    separator = DemucsSeparator("mps", load=Garbage)
    stems = separator.separate(make_audio(noise(3000)), tmp_path / "out", lambda _: None)
    assert stems.guitar is not None
    assert separator.device_used == "cpu"


def test_running_out_of_memory_everywhere_is_a_stage_error(make_audio, tmp_path: Path) -> None:
    separator = DemucsSeparator("cuda", load=lambda: FakeModel(broken_on=("cuda", "cpu")))
    with pytest.raises(StageError, match="Separating the guitar"):
        separator.separate(make_audio(noise(3000)), tmp_path / "out", lambda _: None)


def test_the_model_is_loaded_once_and_a_failed_download_can_be_retried(
    make_audio, tmp_path: Path
) -> None:
    attempts = 0

    def load() -> FakeModel:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            with downloading():
                raise ConnectionError("https://example.invalid/?token=abc")
        return FakeModel()

    separator = DemucsSeparator(load=load)
    audio = make_audio(noise(1500))
    with pytest.raises(StageError) as caught:
        separator.separate(audio, tmp_path / "out", lambda _: None)
    assert caught.value.retryable
    assert "token" not in caught.value.message
    for _ in range(2):
        separator.separate(audio, tmp_path / "out", lambda _: None)
    assert attempts == 2


def test_missing_packages_are_explained(make_audio, tmp_path: Path) -> None:
    def load() -> FakeModel:
        raise ModuleNotFoundError("No module named 'demucs'")

    with pytest.raises(StageError, match="Install its model packages") as caught:
        DemucsSeparator(load=load).separate(make_audio(), tmp_path, lambda _: None)
    assert not caught.value.retryable
