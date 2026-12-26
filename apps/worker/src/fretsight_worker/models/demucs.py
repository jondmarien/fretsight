"""Guitar and vocal separation with Demucs `htdemucs_6s`."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, Protocol

import numpy as np

from fretsight_worker.models.device import Movable, run_model
from fretsight_worker.models.download import Weights, fetch_checkpoint
from fretsight_worker.models.loading import Lazy, package_version
from fretsight_worker.models.pcm import Samples, read_stereo
from fretsight_worker.models.progress import forward_only
from fretsight_worker.models.stems import write_stems
from fretsight_worker.types import Audio, Report, Stems

# Pinned by content: the file names the class to build, so it must not change under us.
WEIGHTS = Weights(
    name="htdemucs_6s-5c90dfd2.safetensors",
    url="https://huggingface.co/adefossez/HTDemucs-6s/resolve"
    "/3c5ee475be622df764938de97e4281a7b07ffa58/5c90dfd2.safetensors",
    sha256="d2a1745f0744721f6b8ca5bf469b67c651ea5ed1b52998cab033b2158609d411",
    size=54_885_744,
)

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
    import torch
    from demucs.hf import load_safetensors_model

    # What PyTorch calls the fast path is the slow one here. Without it, attention goes through
    # `scaled_dot_product_attention`, which gives the same result sooner. A setting of the process.
    torch.backends.mha.set_fastpath_enabled(False)
    model: Any = load_safetensors_model(fetch_checkpoint(WEIGHTS))
    model.eval()
    keep_stems(model, STEMS)
    return HtDemucs(model)


def keep_stems(model: Any, stems: Sequence[str]) -> None:
    """Take the other stems out of the network. What is left gives exactly the same sound.

    All stems share the network up to its two last layers, which hold a few channels for each. The
    ones we do not need would still be computed, turned back into sound and copied off the GPU.
    """
    import torch

    kept = [model.sources.index(name) for name in stems]
    for layer in (model.decoder[-1].conv_tr, model.tdecoder[-1].conv_tr):
        size = layer.out_channels // len(model.sources)
        channels = torch.tensor([stem * size + i for stem in kept for i in range(size)])
        layer.weight = torch.nn.Parameter(layer.weight.detach()[:, channels])
        layer.bias = torch.nn.Parameter(layer.bias.detach()[channels])
        layer.out_channels = len(channels)
    model.sources = list(stems)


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
        if not np.isfinite(output).all():
            # Some GPUs return garbage instead of failing. Raising lets the CPU have a try.
            raise RuntimeError("The model returned values that are not numbers")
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
        progress = forward_only(report)
        stems, self.device_used = run_model(
            self._model,
            self._device,
            lambda model: separate_mix(model, mix, progress),
            task="Separating the guitar",
        )
        return write_stems(mix, guitar=stems["guitar"], vocals=stems["vocals"], out_dir=out_dir)
