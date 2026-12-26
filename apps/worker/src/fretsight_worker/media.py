"""Everything that touches ffmpeg. Files from users are hostile until they are decoded here."""

from __future__ import annotations

import json
import shutil
import wave
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from fretsight_worker.process import Completed, ProcessTimeout, run
from fretsight_worker.settings import Settings
from fretsight_worker.types import SAMPLE_RATE, Audio, StageError

# Containers that hold their own audio. Playlists (m3u8, concat, dash) can point at other files, so
# they must never be on this list, and `file` must stay the only protocol.
_INPUT_GUARD = (
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "wav,mp3,flac,ogg,aac,aiff,mov,matroska",
    "-max_streams",
    "32",
)
_PROBE_TIMEOUT = 30
_DECODE_TIMEOUT = 600
_ENCODE_TIMEOUT = 600
_MIN_DURATION_MS = 1000
_BYTES_PER_FRAME = 4
_MIN_WAV_LIMIT = 200_000_000
RECORDING_RATE = 16_000
"""Of the sound that Astra gets. Part of the contract in `packages/schema/src/worker.ts`."""
MAX_RECORDING_MS = 20 * 60_000
_SILENCE_PEAK = 32
"""About -60 dBFS."""

Check = Callable[[], None]

_UNREADABLE = "This file is not audio or video that Fretsight can read."


class MediaToolMissing(Exception):
    """ffmpeg or ffprobe is not installed."""


@dataclass(frozen=True)
class Media:
    ffmpeg: Path
    ffprobe: Path

    @classmethod
    def from_settings(cls, settings: Settings) -> Media:
        return cls(
            ffmpeg=_find("ffmpeg", settings.ffmpeg_path),
            ffprobe=_find("ffprobe", settings.ffprobe_path),
        )

    def normalize(self, source: Path, target: Path, *, max_ms: int, check: Check) -> Audio:
        """Decode any accepted file to the one format every stage reads."""
        duration_ms = self._probe(source, check)
        if duration_ms is not None and duration_ms > max_ms:
            raise _too_long(max_ms)
        # One second past the limit: browser recordings do not state a length and headers can lie,
        # so the decoded length decides.
        seconds = max_ms / 1000 + 1
        size_limit = max(_MIN_WAV_LIMIT, int((seconds + 1) * SAMPLE_RATE * _BYTES_PER_FRAME))
        result = self._run(
            [
                *(self.ffmpeg, "-nostdin", "-v", "error", *_INPUT_GUARD, "-i", _url(source)),
                *("-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1"),
                *("-t", f"{seconds:g}", "-ac", "2", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le"),
                *("-fs", str(size_limit), "-f", "wav", "-y", _url(target)),
            ],
            _DECODE_TIMEOUT,
            check,
        )
        frames = wav_frames(target) if target.exists() and target.stat().st_size else 0
        if frames == 0:
            raise StageError("unsupported_media" if result.returncode else "no_audio", _UNREADABLE)
        audio = Audio(target, frames * 1000 / SAMPLE_RATE)
        if audio.duration_ms > max_ms:
            raise _too_long(max_ms)
        if audio.duration_ms < _MIN_DURATION_MS:
            raise StageError("no_audio", "This recording is too short to analyze.")
        return audio

    def encode(self, wav: Path, target: Path, *, frames: int, check: Check) -> None:
        """Encode for the browser at exactly `frames` samples, so tracks can be swapped mid-song."""
        result = self._run(
            [
                *(self.ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file"),
                *("-format_whitelist", "wav", "-i", _url(wav), "-map_metadata", "-1"),
                *("-ac", "2", "-af"),
                f"aresample={SAMPLE_RATE},apad=whole_len={frames},atrim=end_sample={frames}",
                *("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"),
                *("-f", "mp4", "-y", _url(target)),
            ],
            _ENCODE_TIMEOUT,
            check,
        )
        if result.returncode:
            raise RuntimeError(f"ffmpeg could not encode {wav.name}: {result.stderr[-500:]}")

    def _probe(self, source: Path, check: Check) -> float | None:
        """The stated duration, or None if the file does not say."""
        result = self._run(
            [
                *(self.ffprobe, "-v", "error", *_INPUT_GUARD),
                *("-show_entries", "format=duration:stream=codec_type", "-of", "json"),
                _url(source),
            ],
            _PROBE_TIMEOUT,
            check,
        )
        if result.returncode:
            raise StageError("unsupported_media", _UNREADABLE)
        try:
            info = json.loads(result.stdout)
        except json.JSONDecodeError:
            raise StageError("unsupported_media", _UNREADABLE) from None
        if not any(stream.get("codec_type") == "audio" for stream in info.get("streams", [])):
            raise StageError("no_audio", "This file has no sound in it.")
        try:
            return float(info["format"]["duration"]) * 1000
        except (KeyError, ValueError):
            return None

    def _run(self, command: list[str | Path], timeout: float, check: Check) -> Completed:
        try:
            return run(command, timeout=timeout, check=check)
        except ProcessTimeout:
            raise StageError("unsupported_media", "This file took too long to read.") from None

    def recording(self, audio: Audio, target: Path, check: Check) -> bytes | None:
        """Bare mono samples for Astra. None if the song is too long for it."""
        if audio.duration_ms > MAX_RECORDING_MS:
            return None
        result = self._run(
            [
                *(self.ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file"),
                *("-format_whitelist", "wav", "-i", _url(audio.path), "-map_metadata", "-1"),
                *("-ac", "1", "-ar", str(RECORDING_RATE), "-c:a", "pcm_s16le"),
                *("-f", "s16le", "-y", _url(target)),
            ],
            _ENCODE_TIMEOUT,
            check,
        )
        if result.returncode:
            raise RuntimeError(f"ffmpeg could not make the recording: {result.stderr[-500:]}")
        return target.read_bytes()


def wav_frames(path: Path) -> int:
    with wave.open(str(path), "rb") as file:
        return file.getnframes()


def is_silent(path: Path) -> bool:
    """For a normalized file. Reads in blocks: a long song is over 100 MB."""
    with wave.open(str(path), "rb") as file:
        while block := file.readframes(SAMPLE_RATE * 10):
            samples = np.frombuffer(block, dtype="<i2")
            # Not abs(): the absolute value of -32768 does not fit in 16 bits.
            if samples.max() > _SILENCE_PEAK or samples.min() < -_SILENCE_PEAK:
                return False
    return True


def write_wav(path: Path, samples: np.ndarray) -> None:
    """Write float samples in -1..1, shaped (frames, 2)."""
    with wave.open(str(path), "wb") as file:
        file.setnchannels(2)
        file.setsampwidth(2)
        file.setframerate(SAMPLE_RATE)
        file.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def _find(name: str, override: Path | None) -> Path:
    if override:
        if override.is_file():
            return override
        raise MediaToolMissing(f"{name.upper()}_PATH does not point to a file")
    found = shutil.which(name)
    if not found:
        raise MediaToolMissing(f"{name} is not installed. Install it or set {name.upper()}_PATH")
    return Path(found)


def _url(path: Path) -> str:
    """The explicit scheme stops names like `concat:...` from selecting another protocol."""
    return f"file:{path}"


def _too_long(max_ms: int) -> StageError:
    return StageError("too_long", f"Songs can be up to {max_ms / 60_000:g} minutes long.")
