from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.models.pcm import write_stereo
from fretsight_worker.types import SAMPLE_RATE, Audio, JobCancelled

MakeAudio = Callable[..., Audio]


@pytest.fixture
def make_audio(tmp_path: Path) -> MakeAudio:
    """Write a normalized WAV. Defaults to one second of quiet noise."""

    def make(samples: np.ndarray | None = None, name: str = "source.wav") -> Audio:
        if samples is None:
            samples = np.random.default_rng(0).normal(0, 0.1, (2, SAMPLE_RATE))
        path = tmp_path / name
        write_stereo(path, samples.astype(np.float32))
        return Audio(path, samples.shape[1] * 1000 / SAMPLE_RATE)

    return make


class Recorder:
    """A `report` callback that remembers, and can cancel like the real one."""

    def __init__(self, cancel_at: float | None = None) -> None:
        self.values: list[float] = []
        self._cancel_at = cancel_at

    def __call__(self, value: float) -> None:
        self.values.append(value)
        if self._cancel_at is not None and value >= self._cancel_at:
            raise JobCancelled


@pytest.fixture
def recorder() -> type[Recorder]:
    return Recorder
