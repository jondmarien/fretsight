"""Beats and downbeats with Beat This! (`final0`, without the DBN, which needs madmom)."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any, Protocol

from fretsight_worker.models.device import Movable, placed_on, run_on_device
from fretsight_worker.models.loading import Lazy, package_version
from fretsight_worker.models.pcm import Samples, read_stereo
from fretsight_worker.models.progress import forward_only
from fretsight_worker.types import SAMPLE_RATE, Audio, BeatGrid, Report

CHECKPOINT = "final0"
CHECKPOINT_SHA256 = "8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331"
CHUNK_SECONDS = (1500 - 2 * 6) / 50
"""Beat This! works through 1500 frames at 50 fps, of which 6 on each side are thrown away."""

BeatTimes = tuple[Iterable[float], Iterable[float]]
"""Beats and downbeats in seconds."""


class BeatModel(Movable, Protocol):
    def find(self, signal: Samples, report: Report) -> BeatTimes: ...


def _checkpoint_path() -> Path:
    """Download the weights once, checked against a pinned hash.

    The package would do it itself, but it unpickles a fresh download without `weights_only`.
    """
    import torch
    from beat_this.inference import CHECKPOINT_URL

    path = Path(torch.hub.get_dir()) / "checkpoints" / f"beat_this-{CHECKPOINT}.ckpt"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        torch.hub.download_url_to_file(
            f"{CHECKPOINT_URL}/{CHECKPOINT}.ckpt",
            str(path),
            hash_prefix=CHECKPOINT_SHA256,
            progress=False,
        )
    return path


class Final0:
    """The real model behind `BeatModel`."""

    def __init__(self, tracker: Any) -> None:
        self._tracker = tracker

    def move_to(self, device: str) -> None:
        import torch

        self._tracker.device = torch.device(device)
        self._tracker.model.to(device)
        self._tracker.spect.to(device)

    def find(self, signal: Samples, report: Report) -> BeatTimes:
        chunks = max(1.0, signal.shape[1] / SAMPLE_RATE / CHUNK_SECONDS)
        done = 0

        def before_chunk(*_: object) -> None:
            nonlocal done
            report(min(done / chunks, 0.95))
            done += 1

        hook = self._tracker.model.register_forward_pre_hook(before_chunk)
        try:
            return self._tracker(signal.T, SAMPLE_RATE)
        finally:
            hook.remove()


def load_final0() -> BeatModel:
    from beat_this.inference import Audio2Beats

    return Final0(Audio2Beats(str(_checkpoint_path()), device="cpu", dbn=False))


class BeatThisTracker:
    name = f"beat-this-{CHECKPOINT}"

    def __init__(self, device: str = "cpu", *, load: Callable[[], BeatModel] = load_final0) -> None:
        self.version = package_version("beat-this")
        self.device_used = device
        self._device = device
        self._model = Lazy(load, "the beat model")

    def track(self, audio: Audio, report: Report) -> BeatGrid:
        report(0.0)
        signal = read_stereo(audio.path)
        model, progress = self._model.get(), forward_only(report)

        def work(device: str) -> BeatTimes:
            with placed_on(model, device):
                return model.find(signal, progress)

        (beats, downbeats), self.device_used = run_on_device(
            self._device, work, task="Finding the beat"
        )
        report(1.0)
        return BeatGrid(
            beats_ms=_to_ms(beats, audio.duration_ms),
            downbeats_ms=_to_ms(downbeats, audio.duration_ms),
        )


def _to_ms(seconds: Iterable[float], duration_ms: float) -> list[float]:
    times = sorted({round(float(value) * 1000, 3) for value in seconds})
    return [time for time in times if 0 <= time <= duration_ms]
