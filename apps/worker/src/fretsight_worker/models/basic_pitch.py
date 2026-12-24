"""Note transcription with Basic Pitch, running its ONNX model on the CPU."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

import math
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from fretsight_worker.models.device import run_on_device
from fretsight_worker.models.loading import Lazy, import_librosa, package_version
from fretsight_worker.models.progress import forward_only
from fretsight_worker.types import Audio, RawNote, Report

ONSET_THRESHOLD = 0.5
FRAME_THRESHOLD = 0.3
MIN_NOTE_FRAMES = 11
"""About 128 ms, the package default."""
LOWEST_HZ = 55.0
HIGHEST_HZ = 1400.0
"""Low A of a dropped tuning, and just above fret 24 on the high E string."""

NoteEvent = tuple[float, float, int, float]
"""Start and end in seconds, MIDI pitch, amplitude 0..1."""

NoteModel = Callable[[Path, float, Report], Iterable[NoteEvent]]
"""Takes the file, its length in ms and a progress callback."""

_OVERLAP_FRAMES = 30
_INFERENCE_SHARE = 0.9


def load_basic_pitch() -> NoteModel:
    # basic_pitch hides why the runtime does not start, so import it first and let it say so.
    import onnxruntime  # noqa: F401

    import_librosa()
    # Importing also logs that TensorFlow, CoreML and TFLite are missing. That is on purpose.
    from basic_pitch import FilenameSuffix, build_icassp_2022_model_path
    from basic_pitch.constants import AUDIO_N_SAMPLES, AUDIO_SAMPLE_RATE, FFT_HOP
    from basic_pitch.inference import Model, get_audio_input
    from basic_pitch.note_creation import model_frames_to_time, output_to_notes_polyphonic

    model: Any = Model(build_icassp_2022_model_path(FilenameSuffix.onnx))
    overlap = _OVERLAP_FRAMES * FFT_HOP
    hop = AUDIO_N_SAMPLES - overlap

    def run(path: Path, duration_ms: float, report: Report) -> Iterable[NoteEvent]:
        """`basic_pitch.predict` without the prints, the MIDI file, the pitch bends and its bug.

        The package cuts its output at 86 frames per second of audio, but its windows give 86.6. So
        it loses the end of every recording: 1.6 s of a 4-minute song.
        """
        windows = max(1.0, duration_ms / 1000 * AUDIO_SAMPLE_RATE / hop)
        outputs: dict[str, list[Any]] = {"note": [], "onset": []}
        samples = 0
        for done, (window, _, length) in enumerate(get_audio_input(path, overlap, hop), start=1):
            samples = length
            prediction = model.predict(window)
            for key, parts in outputs.items():
                parts.append(prediction[key])
            report(min(done / windows, 1.0) * _INFERENCE_SHARE)
        frames, onsets = (
            join_windows(np.concatenate(parts), samples / hop) for parts in outputs.values()
        )
        times = model_frames_to_time(len(frames))
        notes = output_to_notes_polyphonic(
            frames,
            onsets,
            onset_thresh=ONSET_THRESHOLD,
            frame_thresh=FRAME_THRESHOLD,
            min_note_len=MIN_NOTE_FRAMES,
            infer_onsets=True,
            min_freq=LOWEST_HZ,
            max_freq=HIGHEST_HZ,
        )
        return [(times[start], times[end], pitch, level) for start, end, pitch, level in notes]

    return run


def join_windows(output: NDArray[np.float32], windows: float) -> NDArray[np.float32]:
    """(window, frame, pitch) to (frame, pitch), without the overlap and the padding at the end.

    `windows` is the length of the audio in windows, for example 2.4.
    """
    margin = _OVERLAP_FRAMES // 2
    kept = output[:, margin:-margin]
    return kept.reshape(-1, kept.shape[2])[: math.ceil(windows * kept.shape[1])]


class BasicPitchTranscriber:
    name = "basic-pitch-onnx"
    device_used = "cpu"

    def __init__(self, *, load: Callable[[], NoteModel] = load_basic_pitch) -> None:
        self.version = package_version("basic-pitch")
        self._model = Lazy(load, "the note model")

    def transcribe(self, guitar: Audio, report: Report) -> list[RawNote]:
        report(0.0)
        model, progress = self._model.get(), forward_only(report)
        events, _ = run_on_device(
            "cpu",
            lambda _: list(model(guitar.path, guitar.duration_ms, progress)),
            task="Finding the notes",
        )
        report(1.0)
        return _to_notes(events, guitar.duration_ms)


def _to_notes(events: Iterable[NoteEvent], duration_ms: float) -> list[RawNote]:
    notes = [
        RawNote(
            start_ms=max(0.0, float(start) * 1000),
            end_ms=min(float(end) * 1000, duration_ms),
            midi=int(pitch),
            confidence=min(max(float(level), 0.0), 1.0),
        )
        for start, end, pitch, level in events
    ]
    return sorted(
        (note for note in notes if note.end_ms > note.start_ms),
        key=lambda note: (note.start_ms, note.midi),
    )
