"""Guitar and vocal separation with Demucs `htdemucs_6s`."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, Protocol

import numpy as np

from fretsight_worker.models.device import Movable, placed_on, run_on_device
from fretsight_worker.models.loading import Lazy, package_version
from fretsight_worker.models.pcm import Samples, read_stereo
from fretsight_worker.models.progress import forward_only
from fretsight_worker.models.stems import write_stems
from fretsight_worker.types import Audio, Report, Stems

# A pinned revision: the file names the class to build, so it must not change under us.
REPOSITORY = "adefossez/HTDemucs-6s"
REVISION = "3c5ee475be622df764938de97e4281a7b07ffa58"
WEIGHTS = "5c90dfd2.safetensors"

STEMS = ("guitar", "vocals")
OVERLAP = 0.25


class SegmentModel(Movable, Protocol):
    sources: Sequence[str]
    segment_frames: int

    def predict(self, mix: Samples, start: int) -> Samples:
        """Sources of `mix[:, start:start + segment_frames]`, shape (sources, 2, frames)."""
        ...


class HtDemucs:
    """The real model behind `SegmentModel`."""

    def __init__(self, model: Any) -> None:
        self._model = model
        self._device = "cpu"
        self.sources: Sequence[str] = model.sources
        self.segment_frames = int(model.samplerate * model.segment)

    def move_to(self, device: str) -> None:
        self._model.to(device)
        self._device = device

    def predict(self, mix: Samples, start: int) -> Samples:
        import torch
        from demucs.apply import TensorChunk, apply_model

        chunk = TensorChunk(torch.from_numpy(mix)[None], start, self.segment_frames)
        output = apply_model(self._model, chunk, shifts=0, split=False, device=self._device)
        return output[0].cpu().numpy()


def load_htdemucs() -> SegmentModel:
    from demucs.hf import load_safetensors_model
    from huggingface_hub import hf_hub_download

    model = load_safetensors_model(hf_hub_download(REPOSITORY, WEIGHTS, revision=REVISION))
    model.eval()
    return HtDemucs(model)


def separate_mix(model: SegmentModel, mix: Samples, report: Report) -> dict[str, Samples]:
    """Overlap-add over segments, keeping only the stems we need.

    `demucs.api.Separator` holds all six stems of the whole song several times over, which is close
    to 6 GB for 15 minutes. This gives the same result as its `shifts=0` mode in a fraction of that.
    """
    frames = mix.shape[1]
    mono = mix.mean(axis=0)
    mean, scale = float(mono.mean()), float(mono.std(ddof=1)) + 1e-8 if frames > 1 else 1.0
    normalized = ((mix - mean) / scale).astype(np.float32)
    keep = [model.sources.index(name) for name in STEMS]

    segment = model.segment_frames
    half = segment // 2
    fade = np.concatenate([np.arange(1, half + 1), np.arange(segment - half, 0, -1)])
    fade = (fade / fade.max()).astype(np.float32)

    total = np.zeros((len(keep), *mix.shape), dtype=np.float32)
    weight = np.zeros(frames, dtype=np.float32)
    starts = range(0, frames, int(segment * (1 - OVERLAP)))
    for done, start in enumerate(starts, start=1):
        output = model.predict(normalized, start)[keep]
        end = start + output.shape[-1]
        total[..., start:end] += output * fade[: end - start]
        weight[start:end] += fade[: end - start]
        report(done / len(starts))
    total /= weight
    total *= scale
    total += mean
    return dict(zip(STEMS, total, strict=True))


class DemucsSeparator:
    name = "demucs-htdemucs_6s"

    def __init__(
        self, device: str = "cpu", *, load: Callable[[], SegmentModel] = load_htdemucs
    ) -> None:
        self.version = package_version("demucs")
        self.device_used = device
        self._device = device
        self._model = Lazy(load, "the separation model")

    def separate(self, audio: Audio, out_dir: Path, report: Report) -> Stems:
        report(0.0)
        mix = read_stereo(audio.path)
        model, progress = self._model.get(), forward_only(report)

        def work(device: str) -> dict[str, Samples]:
            with placed_on(model, device):
                return separate_mix(model, mix, progress)

        stems, self.device_used = run_on_device(self._device, work, task="Separating the guitar")
        return write_stems(mix, guitar=stems["guitar"], vocals=stems["vocals"], out_dir=out_dir)
