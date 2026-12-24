"""Large-vocabulary chord recognition with the five lv-chordia networks."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

from collections.abc import Callable
from importlib import resources
from pathlib import Path
from typing import Any, Protocol

import numpy as np
from numpy.typing import NDArray

from fretsight_worker.models.chord_labels import frames_to_chords, to_symbol
from fretsight_worker.models.device import Movable, placed_on, run_on_device
from fretsight_worker.models.loading import Lazy, package_version
from fretsight_worker.models.progress import forward_only, part
from fretsight_worker.models.safe_load import load_checkpoint
from fretsight_worker.types import Audio, RawChord, Report, Stems

VOCABULARY = "submission_chord_list.txt"
MODEL_COUNT = 5
SAMPLE_RATE = 22_050
HOP = 512
FRAME_MS = HOP / SAMPLE_RATE * 1000


class ChordModel(Movable, Protocol):
    def label_frames(self, path: Path, report: Report) -> tuple[list[str], list[float]]:
        """The model's own label and a 0..1 confidence for every frame."""
        ...


class LvChordia:
    """The real model behind `ChordModel`.

    The package's own entry point downloads URLs, unpickles freely and picks the device by itself,
    so this drives its networks and decoder directly. The labels are identical.
    """

    def __init__(self, networks: list[Any], decoder: Any) -> None:
        self._networks = networks
        self._decoder = decoder
        self._device = "cpu"

    def move_to(self, device: str) -> None:
        # The networks create their LSTM state on either CUDA or the CPU, never on Metal.
        self._device = device if device == "cuda" else "cpu"
        for network in self._networks:
            network.use_gpu = self._device == "cuda"
            network.to(self._device)

    def label_frames(self, path: Path, report: Report) -> tuple[list[str], list[float]]:
        import torch

        features = torch.from_numpy(_constant_q(path))
        report(0.3)
        outputs = []
        for done, network in enumerate(self._networks, start=1):
            with torch.inference_mode():
                outputs.append(network.inference(features.to(self._device)))
            report(0.3 + 0.5 * done / len(self._networks))
        average = [np.mean(heads, axis=0) for heads in zip(*outputs, strict=True)]
        labels = self._decoder.decode(average, np.ones(len(features), dtype=np.int8))
        names, log_likelihood = self._decoder.get_chord_tag_obs(average)
        return labels, _confidence(labels, names, log_likelihood)


def _constant_q(path: Path) -> NDArray[np.float32]:
    import librosa

    audio, _ = librosa.load(str(path), sr=SAMPLE_RATE, mono=True)
    spectrum = librosa.hybrid_cqt(
        audio,
        sr=SAMPLE_RATE,
        hop_length=HOP,
        fmin=librosa.note_to_hz("F#0"),
        n_bins=288,
        bins_per_octave=36,
        tuning=None,
    )
    return np.abs(spectrum).T.astype(np.float32)


def _confidence(
    labels: list[str], names: list[str], log_likelihood: NDArray[np.floating]
) -> list[float]:
    """Probability of the chosen label among all labels, frame by frame."""
    shifted = log_likelihood - log_likelihood.max(axis=1, keepdims=True)
    probability = np.exp(shifted)
    probability /= probability.sum(axis=1, keepdims=True)
    column = {name: index for index, name in enumerate(names)}
    chosen = np.array([column[label] for label in labels])
    return probability[np.arange(len(labels)), chosen].tolist()


def load_lv_chordia() -> ChordModel:
    from lv_chordia.chord_recognition import MODEL_NAMES
    from lv_chordia.chordnet_ismir_naive import ChordNet
    from lv_chordia.extractors.xhmm_ismir import XHMMDecoder
    from lv_chordia.mir.common import CACHE_DATA_PATH

    folder = Path(str(CACHE_DATA_PATH))
    networks = []
    for name in MODEL_NAMES[:MODEL_COUNT]:
        network = ChordNet(None)
        network.load_state_dict(load_checkpoint(folder / f"{name}.sdict")["net"])
        network.eval()
        networks.append(network)
    vocabulary = resources.files("lv_chordia").joinpath("data", VOCABULARY)
    with resources.as_file(vocabulary) as template:
        decoder = XHMMDecoder(template_file=str(template))
    model = LvChordia(networks, decoder)
    model.move_to("cpu")
    return model


class LvChordiaDetector:
    name = "lv-chordia"

    def __init__(
        self, device: str = "cpu", *, load: Callable[[], ChordModel] = load_lv_chordia
    ) -> None:
        self.version = package_version("lv-chordia")
        self._device = device if device == "cuda" else "cpu"
        self.device_used = self._device
        self._model = Lazy(load, "the chord model")

    def detect(self, audio: Audio, stems: Stems, report: Report) -> list[RawChord]:
        """Uses the full mix, which the model was trained on, not the stems."""
        report(0.0)
        model, progress = self._model.get(), forward_only(report)
        progress(0.05)

        def work(device: str) -> tuple[list[str], list[float]]:
            with placed_on(model, device):
                return model.label_frames(audio.path, part(progress, 0.05, 0.95))

        (labels, confidence), self.device_used = run_on_device(
            self._device, work, task="Finding the chords"
        )
        symbols = {label: to_symbol(label) for label in set(labels)}
        report(1.0)
        return frames_to_chords(
            [symbols[label] for label in labels], confidence, FRAME_MS, audio.duration_ms
        )
