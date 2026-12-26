"""Interfaces between pipeline stages. Stages depend on this module, never on each other."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from fretsight_worker.contracts import Interpretation, InterpretRequest

SAMPLE_RATE = 44_100
TICKS_PER_QUARTER = 960
GRID_TICKS = 240
TRIPLET_TICKS = 320
"""An eighth of a triplet. A beat is written on this grid or on that of the sixteenths."""

Report = Callable[[float], None]
"""Called with 0..1 for progress inside one stage. May raise `JobCancelled`."""


class JobCancelled(Exception):
    """The lease is gone. Stop, clean up, report nothing."""


class StageError(Exception):
    """A failure that is safe to show the user. `code` is an ErrorCode from the shared schema."""

    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True)
class Audio:
    """A normalized file: 44.1 kHz stereo 16-bit PCM WAV."""

    path: Path
    duration_ms: float


@dataclass(frozen=True)
class Stems:
    """WAV files with the same start and length as the original. None = could not be separated."""

    instrumental: Path | None
    guitarless: Path | None
    guitar: Path | None


@dataclass(frozen=True)
class BeatGrid:
    beats_ms: list[float]
    downbeats_ms: list[float]


@dataclass(frozen=True)
class RawChord:
    start_ms: float
    end_ms: float
    symbol: str
    """Already in our notation (`F#m7/C#`, `N.C.`), not the model's."""
    confidence: float


@dataclass(frozen=True)
class RawNote:
    start_ms: float
    end_ms: float
    midi: int
    confidence: float
    string: int | None = None
    """1 = highest. Only from models that predict positions; a hint, not a decision."""


@dataclass(frozen=True)
class GridNote:
    """A note snapped to the bar grid. Never crosses a bar line."""

    bar: int
    tick: int
    duration_ticks: int
    midi: int
    confidence: float
    string: int | None = None
    id: str | None = None
    edited: bool = False


class Separator(Protocol):
    name: str
    version: str

    def separate(self, audio: Audio, out_dir: Path, report: Report) -> Stems: ...


class BeatTracker(Protocol):
    name: str
    version: str

    def track(self, audio: Audio, report: Report) -> BeatGrid: ...


class ChordDetector(Protocol):
    name: str
    version: str

    def detect(self, audio: Audio, stems: Stems, report: Report) -> list[RawChord]: ...


class NoteTranscriber(Protocol):
    name: str
    version: str

    def transcribe(self, guitar: Audio, report: Report) -> list[RawNote]: ...


class Interpreter(Protocol):
    """Makes musical sense of the measurements. The real one asks the API, which asks Astra."""

    name: str
    version: str

    def interpret(self, evidence: InterpretRequest) -> Interpretation | None:
        """None = not available. The caller then uses the confidence filter instead."""
        ...


@dataclass(frozen=True)
class Stages:
    """What `build_stages(settings)` returns."""

    separator: Separator
    beats: BeatTracker
    chords: ChordDetector
    notes: NoteTranscriber
    device: str = "cpu"
