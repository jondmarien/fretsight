"""Optional: run the separation on a rented GPU. See `modal_app.py` for the other side."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

import io
import logging
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

import numpy as np

from fretsight_worker.models.demucs import STEMS
from fretsight_worker.models.loading import package_version
from fretsight_worker.models.pcm import Samples, read_stereo
from fretsight_worker.models.progress import forward_only
from fretsight_worker.models.stems import write_stems
from fretsight_worker.types import (
    SAMPLE_RATE,
    Audio,
    JobCancelled,
    Report,
    Separator,
    StageError,
    Stems,
)

logger = logging.getLogger(__name__)

APP_NAME = "fretsight-separator"
CLASS_NAME = "GuitarSeparator"
DEADLINE_SECONDS = 900.0
POLL_SECONDS = 1.0
TYPICAL_SECONDS = 60.0
MAX_FRAMES = 60 * 60 * SAMPLE_RATE
"""One hour, a sanity limit for the remote side. The API enforces the real one."""


class RemoteCall(Protocol):
    def get(self, timeout: float | None = None) -> Any: ...

    def cancel(self) -> None: ...


Spawn = Callable[[bytes], RemoteCall]


def connect() -> Spawn:
    """Credentials come from Modal's own environment variables or config file."""
    import modal  # ty: ignore[import-not-found] - an optional extra

    return modal.Cls.from_name(APP_NAME, CLASS_NAME)().separate.spawn


class ModalSeparator:
    name = "modal-htdemucs_6s"

    def __init__(
        self,
        fallback: Separator | None = None,
        *,
        connect: Callable[[], Spawn] = connect,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.version = package_version("modal")
        self.device_used = "modal"
        self._fallback = fallback
        self._connect = connect
        self._clock = clock

    def separate(self, audio: Audio, out_dir: Path, report: Report) -> Stems:
        progress = forward_only(report)
        progress(0.0)
        mix = read_stereo(audio.path)
        try:
            stems = self._separate_remotely(mix, progress)
        except JobCancelled:
            raise
        except Exception as error:
            # Only the type: the text of a remote error can hold tokens or paths.
            logger.warning("Modal separation failed (%s)", type(error).__name__)
            if self._fallback is None:
                raise StageError(
                    "analysis_failed", "The remote separation service failed.", retryable=True
                ) from None
            stems = self._fallback.separate(audio, out_dir, progress)
            self.device_used = getattr(self._fallback, "device_used", "cpu")
            return stems
        self.device_used = "modal"
        return write_stems(mix, guitar=stems["guitar"], vocals=stems["vocals"], out_dir=out_dir)

    def _separate_remotely(self, mix: Samples, report: Report) -> dict[str, Samples]:
        call = self._connect()(encode_flac(mix))
        try:
            return parse_reply(self._wait(call, report), mix.shape[1])
        except BaseException:
            # Stop paying for work nobody will use. The first error matters more than this one.
            try:
                call.cancel()
            except Exception as error:
                logger.warning("Could not cancel the Modal call (%s)", type(error).__name__)
            raise

    def _wait(self, call: RemoteCall, report: Report) -> Any:
        started = self._clock()
        while True:
            try:
                return call.get(timeout=POLL_SECONDS)
            except TimeoutError:
                elapsed = self._clock() - started
                if elapsed > DEADLINE_SECONDS:
                    raise
                # Modal reports no progress, so approach 90% without ever claiming to be done.
                report(0.9 * elapsed / (elapsed + TYPICAL_SECONDS))


def encode_flac(samples: Samples) -> bytes:
    import soundfile

    buffer = io.BytesIO()
    soundfile.write(buffer, samples.T, SAMPLE_RATE, format="FLAC", subtype="PCM_16")
    return buffer.getvalue()


def decode_flac(data: bytes, max_frames: int) -> Samples:
    """Raises ValueError unless this is 44.1 kHz stereo FLAC of at most `max_frames`."""
    import soundfile

    with soundfile.SoundFile(io.BytesIO(data)) as file:
        if (file.format, file.samplerate, file.channels) != ("FLAC", SAMPLE_RATE, 2):
            raise ValueError("Expected 44.1 kHz stereo FLAC")
        if not 0 < file.frames <= max_frames:
            raise ValueError("Unexpected audio length")
        return np.ascontiguousarray(file.read(dtype="float32").T, dtype=np.float32)


def parse_reply(reply: object, frames: int) -> dict[str, Samples]:
    if not isinstance(reply, dict) or set(reply) != set(STEMS):
        raise ValueError("Unexpected reply")
    stems = {}
    for name in STEMS:
        data = reply[name]
        # FLAC never grows much beyond the PCM it holds, so anything larger is not our audio.
        if not isinstance(data, bytes) or len(data) > frames * 4 + 1_000_000:
            raise ValueError("Unexpected stem")
        stems[name] = decode_flac(data, frames)
        if stems[name].shape[1] != frames:
            raise ValueError("Stem length differs from the mix")
    return stems
