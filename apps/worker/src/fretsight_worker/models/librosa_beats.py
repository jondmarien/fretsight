"""Beat tracking without a neural network. Assumes four beats to the bar."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

import numpy as np
from numpy.typing import ArrayLike

from fretsight_worker.models.device import run_on_device
from fretsight_worker.models.loading import loading, package_version
from fretsight_worker.types import Audio, BeatGrid, Report

BEATS_PER_BAR = 4
SAMPLE_RATE = 22_050


class LibrosaBeatTracker:
    name = "librosa-beats"
    device_used = "cpu"

    def __init__(self) -> None:
        self.version = package_version("librosa")

    def track(self, audio: Audio, report: Report) -> BeatGrid:
        report(0.0)
        with loading("the beat tracker"):
            import librosa

        def work(_: str) -> tuple[list[float], list[float]]:
            samples, _rate = librosa.load(str(audio.path), sr=SAMPLE_RATE, mono=True)
            report(0.3)
            strength = librosa.onset.onset_strength(y=samples, sr=SAMPLE_RATE)
            _tempo, frames = librosa.beat.beat_track(
                onset_envelope=strength, sr=SAMPLE_RATE, trim=False
            )
            times = librosa.frames_to_time(frames, sr=SAMPLE_RATE) * 1000
            return times.tolist(), strength[frames].tolist()

        (times, accents), _device = run_on_device("cpu", work, task="Finding the beat")
        report(1.0)
        first = strongest_phase(accents, BEATS_PER_BAR)
        return BeatGrid(beats_ms=times, downbeats_ms=times[first::BEATS_PER_BAR])


def strongest_phase(accents: ArrayLike, period: int) -> int:
    """Which of the first `period` beats starts the most accented pattern."""
    values = np.asarray(accents, dtype=float)
    if len(values) < period:
        return 0
    return int(np.argmax([values[phase::period].mean() for phase in range(period)]))
