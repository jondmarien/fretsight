"""Reading and writing the pipeline's only audio format, with nothing but numpy."""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

from fretsight_worker.types import SAMPLE_RATE, StageError

Samples = NDArray[np.float32]
"""Shape (2, frames), -1 to 1."""

_FULL_SCALE = 32768


def read_stereo(path: Path) -> Samples:
    with wave.open(str(path), "rb") as file:
        if (file.getnchannels(), file.getsampwidth(), file.getframerate()) != (2, 2, SAMPLE_RATE):
            raise StageError("analysis_failed", "The audio was not prepared correctly.")
        data = file.readframes(file.getnframes())
    frames = np.frombuffer(data, dtype="<i2").reshape(-1, 2)
    if len(frames) == 0:
        raise StageError("no_audio", "The recording is empty.")
    return (frames.T / np.float32(_FULL_SCALE)).astype(np.float32, copy=False)


def write_stereo(path: Path, samples: Samples) -> None:
    # Clip, because the mix minus a stem can go past full scale and would wrap around.
    scaled = np.clip(np.rint(samples * _FULL_SCALE), -_FULL_SCALE, _FULL_SCALE - 1)
    with wave.open(str(path), "wb") as file:
        file.setnchannels(2)
        file.setsampwidth(2)
        file.setframerate(SAMPLE_RATE)
        file.writeframes(scaled.astype("<i2").T.tobytes())
