"""Runs the real models on a recording. Needs the ML extras."""

from __future__ import annotations

import wave
from pathlib import Path

from fretsight_worker.models.basic_pitch import BasicPitchTranscriber
from fretsight_worker.models.beat_this import BeatThisTracker
from fretsight_worker.models.demucs import DemucsSeparator
from fretsight_worker.models.guitar_gaps import GuitarGapsTranscriber
from fretsight_worker.models.lv_chordia import LvChordiaDetector
from fretsight_worker.process import run
from fretsight_worker.types import SAMPLE_RATE, Audio, BeatGrid, RawChord, RawNote, Stems


class Listener:
    def __init__(self, folder: Path, *, notes: str, separate: bool) -> None:
        self._folder = folder
        self._separator = DemucsSeparator() if separate else None
        self._beats = BeatThisTracker()
        self._chords = LvChordiaDetector()
        self._notes = BasicPitchTranscriber() if notes == "basic_pitch" else GuitarGapsTranscriber()

    def hear(self, path: Path) -> tuple[BeatGrid, list[RawChord], list[RawNote], float]:
        audio = self._normalize(path)
        stems = (
            self._separator.separate(audio, self._folder, _ignore)
            if self._separator
            else Stems(None, None, None)
        )
        guitar = Audio(stems.guitar, audio.duration_ms) if stems.guitar else audio
        return (
            self._beats.track(audio, _ignore),
            self._chords.detect(audio, stems, _ignore),
            self._notes.transcribe(guitar, _ignore),
            audio.duration_ms,
        )

    def _normalize(self, path: Path) -> Audio:
        target = self._folder / "input.wav"
        # The data set is trusted, so this skips the hardening that uploads get.
        command = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(path)]
        run(
            [*command, "-ac", "2", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(target)],
            timeout=60,
        )
        with wave.open(str(target)) as wav:
            return Audio(target, wav.getnframes() * 1000 / wav.getframerate())


def _ignore(_progress: float) -> None:
    """No progress bar here."""
