"""Note transcription with a model trained on guitar: Riley et al., 2024, trained on GAPS.

The network is the one of Kong et al. (High-resolution Piano Transcription, 2020). Their code and
the weights are MIT. Written again here because their package needs a plotting library, and opens
weights in a way that can run code.
"""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

from collections.abc import Callable, Iterator, Sequence
from itertools import batched
from typing import Any, NamedTuple, Protocol

import numpy as np
from numpy.typing import NDArray

from fretsight_worker.models.device import Movable, half_precision, run_model
from fretsight_worker.models.download import Weights, fetch_checkpoint
from fretsight_worker.models.loading import Lazy, import_librosa
from fretsight_worker.models.pcm import Samples, read_stereo
from fretsight_worker.models.progress import forward_only
from fretsight_worker.models.safe_load import load_checkpoint
from fretsight_worker.types import SAMPLE_RATE, Audio, RawNote, Report

WEIGHTS = Weights(
    name="guitar-gaps.pth",
    url="https://huggingface.co/xavriley/midi-transcription-models/resolve/"
    "b7bec65a2b860aca72856b0feef58b5df407b777/guitar-gaps.pth",
    sha256="65483e7c0e340a90415b15b520687587698c8c728f5fa470a205f13ee45c6513",
    size=99_178_877,
)

MODEL_RATE = 16_000
FRAMES_PER_SECOND = 100
HOP = MODEL_RATE // FRAMES_PER_SECOND
LOWEST_MIDI = 21
"""The model covers the 88 keys of a piano."""
WINDOW = 1000
"""Frames the model hears at once: the 10 seconds it was trained on."""
MARGIN = 100
"""Frames at both ends of a window that the next one hears better, because it knows what follows."""

BATCH = 4
GPU_BATCH = 32
"""Windows heard together. The recurrent layers walk through a window step by step, and take several
at once in little more time than one. More than four gain a processor nothing. A graphics card
mostly waits between the steps, so it gets up to 4 minutes of music at once."""

TRAINED_EPS = 0.01
"""Not PyTorch's default. The original meant this number as the momentum but passed it as `eps`,
and that is how the weights were trained. Without it the model hears other notes."""

ONSET_THRESHOLD = 0.3
OFFSET_THRESHOLD = 0.3
FRAME_THRESHOLD = 0.1
LONGEST_FRAMES = 600

Signal = NDArray[np.float32]
Frames = NDArray[np.float32]
"""(frame, key), 0 to 1."""


class Heard(NamedTuple):
    onset: Frames
    offset: Frames
    frame: Frames


class NoteEvent(NamedTuple):
    start: float
    """Seconds."""
    end: float
    midi: int
    confidence: float
    """How clearly the attack was heard, from the threshold to 1. How loud the note is, or how long
    it is held, works equally well on GuitarSet."""


class NoteModel(Movable, Protocol):
    batch: int
    """How many windows `hear` should get at once, on the device the model is on."""

    def prepare(self, samples: Samples) -> Signal:
        """Mono, at `MODEL_RATE`."""
        ...

    def hear(self, windows: Sequence[Signal]) -> list[Heard]:
        """What is in each window of `WINDOW` frames."""
        ...


def load_guitar_gaps() -> NoteModel:
    import torch
    from torch import nn
    from torch.nn import functional

    librosa = import_librosa()

    class Block(nn.Module):
        def __init__(self, before: int, after: int) -> None:
            super().__init__()
            self.conv1 = nn.Conv2d(before, after, 3, padding=1, bias=False)
            self.conv2 = nn.Conv2d(after, after, 3, padding=1, bias=False)
            self.bn1 = nn.BatchNorm2d(after, eps=TRAINED_EPS)
            self.bn2 = nn.BatchNorm2d(after, eps=TRAINED_EPS)

        def forward(self, x: Any) -> Any:
            x = functional.relu_(self.bn1(self.conv1(x)))
            x = functional.relu_(self.bn2(self.conv2(x)))
            return functional.avg_pool2d(x, (1, 2))

    class Branch(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.conv_block1 = Block(1, 48)
            self.conv_block2 = Block(48, 64)
            self.conv_block3 = Block(64, 96)
            self.conv_block4 = Block(96, 128)
            self.fc5 = nn.Linear(1792, 768, bias=False)
            self.bn5 = nn.BatchNorm1d(768)
            self.gru = nn.GRU(768, 256, num_layers=2, batch_first=True, bidirectional=True)
            self.fc = nn.Linear(512, 88)

        def look(self, x: Any) -> Any:
            with half_precision(x.device.type):
                for block in (
                    self.conv_block1,
                    self.conv_block2,
                    self.conv_block3,
                    self.conv_block4,
                ):
                    x = block(x)
            return x.float()

        def forward(self, x: Any) -> Any:
            # One window at a time: together they do not fit in the cache of a processor.
            x = torch.cat([self.look(window) for window in x.split(1)])
            x = self.fc5(x.transpose(1, 2).flatten(2))
            x = functional.relu(self.bn5(x.transpose(1, 2)).transpose(1, 2))
            return torch.sigmoid(self.fc(self.gru(x)[0]))

    class Network(nn.Module):
        """The attribute names are those of the checkpoint."""

        window: torch.Tensor
        mel: torch.Tensor

        def __init__(self) -> None:
            super().__init__()
            self.register_buffer("window", torch.hann_window(2048), persistent=False)
            self.register_buffer("mel", torch.zeros(1025, 229), persistent=False)
            self.bn0 = nn.BatchNorm2d(229, eps=TRAINED_EPS)
            self.frame_model = Branch()
            self.reg_onset_model = Branch()
            self.reg_offset_model = Branch()
            self.velocity_model = Branch()
            self.reg_onset_gru = nn.GRU(176, 256, batch_first=True, bidirectional=True)
            self.reg_onset_fc = nn.Linear(512, 88)
            self.frame_gru = nn.GRU(264, 256, batch_first=True, bidirectional=True)
            self.frame_fc = nn.Linear(512, 88)

        def forward(self, signal: Any) -> tuple[Any, Any, Any]:
            spectrum = torch.stft(
                signal, 2048, HOP, window=self.window, pad_mode="reflect", return_complex=True
            )
            power = spectrum.real**2 + spectrum.imag**2
            mel = 10 * torch.log10(torch.clamp(power.transpose(1, 2) @ self.mel, min=1e-10))
            x = self.bn0(mel[:, None].transpose(1, 3)).transpose(1, 3)
            frame, onset = self.frame_model(x), self.reg_onset_model(x)
            offset, velocity = self.reg_offset_model(x), self.velocity_model(x)
            attack = torch.cat((onset, onset.sqrt() * velocity), dim=2)
            onset = torch.sigmoid(self.reg_onset_fc(self.reg_onset_gru(attack)[0]))
            held = torch.cat((frame, onset, offset), dim=2)
            frame = torch.sigmoid(self.frame_fc(self.frame_gru(held)[0]))
            return onset, offset, frame

    class GuitarGaps:
        """The real model behind `NoteModel`."""

        def __init__(self, network: Network) -> None:
            self._network = network
            self._device = "cpu"
            self.batch = BATCH

        def move_to(self, device: str) -> None:
            self._network.to(device)
            # The layout that convolutions on a processor work in. With the usual one, a third of
            # the time goes into converting back and forth.
            on_cpu = device == "cpu"
            self._network.to(
                memory_format=torch.channels_last if on_cpu else torch.contiguous_format
            )
            self._device = device
            self.batch = GPU_BATCH if device == "cuda" else BATCH

        def prepare(self, samples: Samples) -> Signal:
            mono = samples.mean(axis=0)
            return librosa.resample(mono, orig_sr=SAMPLE_RATE, target_sr=MODEL_RATE)

        def hear(self, windows: Sequence[Signal]) -> list[Heard]:
            with torch.inference_mode():
                found = self._network(torch.from_numpy(np.stack(windows)).to(self._device))
            # Centred frames give one more than fits.
            parts = [part[:, :WINDOW].cpu().numpy() for part in found]
            return [Heard(*window) for window in zip(*parts, strict=True)]

    state = load_checkpoint(fetch_checkpoint(WEIGHTS), arrays=True)["model"]
    network = Network()
    network.mel.copy_(state.pop("logmel_extractor.melW"))
    # The same transform as `torch.stft`, written as a convolution.
    for part in ("real", "imag"):
        del state[f"spectrogram_extractor.stft.conv_{part}.weight"]
    network.load_state_dict(state)
    return GuitarGaps(network.eval())


class GuitarGapsTranscriber:
    name = "guitar-gaps"
    version = "2024-08"

    def __init__(
        self, device: str = "cpu", *, load: Callable[[], NoteModel] = load_guitar_gaps
    ) -> None:
        self.device_used = device
        self._device = device
        self._model = Lazy(load, "the note model")

    def transcribe(self, guitar: Audio, report: Report) -> list[RawNote]:
        report(0.0)
        samples = read_stereo(guitar.path)
        progress = forward_only(report)
        heard, self.device_used = run_model(
            self._model,
            self._device,
            lambda model: listen(model, model.prepare(samples), progress),
            task="Finding the notes",
        )
        notes = _to_notes(find_notes(heard), guitar.duration_ms)
        report(1.0)
        return notes


def windows(frames: int) -> Iterator[tuple[int, int, int]]:
    """(where the window starts, first and last + 1 frame to keep of the recording)."""
    start = 0
    while True:
        is_last = start + WINDOW >= frames
        first = start + MARGIN if start else 0
        yield start, first, frames if is_last else start + WINDOW - MARGIN
        if is_last:
            return
        start += WINDOW - 2 * MARGIN


def listen(model: NoteModel, signal: Signal, report: Report) -> Heard:
    """Goes through a recording of any length, a few windows at a time to need little memory."""
    frames = max(1, -(-len(signal) // HOP))
    padded = np.pad(signal, (0, (frames + WINDOW) * HOP - len(signal)))
    parts = []
    for batch in batched(windows(frames), model.batch):
        found = model.hear([padded[start * HOP : (start + WINDOW) * HOP] for start, _, _ in batch])
        for (start, first, last), heard in zip(batch, found, strict=True):
            parts.append([part[first - start : last - start] for part in heard])
            report(last / frames * 0.95)
    return Heard(*(np.concatenate(part) for part in zip(*parts, strict=True)))


def peaks(output: Frames, threshold: float, reach: int) -> tuple[NDArray[np.bool_], Frames]:
    """Frames where the output is highest, and how far from the middle of the frame the top lies.

    Around the true moment the model draws a triangle, so its slopes tell the time more exactly
    than the frames do.
    """
    found = output > threshold
    # Nothing is known outside the recording, which must not hide a note right at its start.
    padded = np.pad(output, ((reach, reach), (0, 0)), constant_values=-np.inf)
    count = len(output)
    at = lambda shift: padded[reach + shift : reach + shift + count]  # noqa: E731
    for step in range(reach):
        found &= (at(-step) >= at(-step - 1)) & (at(step) >= at(step + 1))
    before, after = at(-1), at(1)
    with np.errstate(divide="ignore", invalid="ignore"):
        shift = (after - before) / (output - np.minimum(before, after)) / 2
    return found, np.where(found, np.nan_to_num(shift, posinf=0, neginf=0), 0).astype(np.float32)


def find_notes(heard: Heard) -> list[NoteEvent]:
    """A note starts at an onset, and ends at the next one, at its offset or when it fades."""
    onsets, onset_shift = peaks(heard.onset, ONSET_THRESHOLD, 2)
    offsets, offset_shift = peaks(heard.offset, OFFSET_THRESHOLD, 4)
    last = len(heard.frame) - 1
    events = []
    for key in range(heard.onset.shape[1]):
        starts = np.flatnonzero(onsets[:, key])
        for i, start in enumerate(starts):
            following = int(starts[i + 1]) - 1 if i + 1 < len(starts) else last
            limit = min(following, int(start) + LONGEST_FRAMES)
            end = _end_of(heard.frame[:, key], offsets[:, key], int(start), limit)
            shift = offset_shift[end, key]
            events.append(
                NoteEvent(
                    start=float(start + onset_shift[start, key]) / FRAMES_PER_SECOND,
                    end=float(end + shift) / FRAMES_PER_SECOND,
                    midi=LOWEST_MIDI + key,
                    confidence=float(heard.onset[start, key]),
                )
            )
    return sorted(events)


def _end_of(frame: Frames, offsets: NDArray[np.bool_], start: int, limit: int) -> int:
    faded = np.flatnonzero(frame[start + 1 : limit + 1] <= FRAME_THRESHOLD)
    if faded.size == 0:
        return limit
    silent = start + 1 + int(faded[0])
    released = np.flatnonzero(offsets[start + 1 : silent + 1])
    if released.size:
        release = start + 1 + int(released[0])
        # An offset right after the attack is a mistake when the note goes on for much longer.
        if release - start > silent - release:
            return release
    return silent


def _to_notes(events: list[NoteEvent], duration_ms: float) -> list[RawNote]:
    notes = [
        RawNote(
            start_ms=max(0.0, event.start * 1000),
            end_ms=min(event.end * 1000, duration_ms),
            midi=event.midi,
            confidence=min(event.confidence, 1.0),
        )
        for event in events
    ]
    return [note for note in notes if note.end_ms > note.start_ms]
