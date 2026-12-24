"""Puts the score and the record of how it was made into one `SongAnalysis`."""

from __future__ import annotations

import time
from collections.abc import Generator
from contextlib import contextmanager
from typing import Protocol

from fretsight_worker import __version__
from fretsight_worker.contracts import Lease, Provenance, SongAnalysis, StageRecord
from fretsight_worker.music.score import Score

_MAX_WARNINGS = 20


class Implementation(Protocol):
    name: str
    version: str


class StageLog:
    """Which implementation did each stage, how long it took, and what the user should know."""

    def __init__(self) -> None:
        self._stages: list[StageRecord] = []
        self._warnings: list[str] = []

    @contextmanager
    def timed(self, stage: str, implementation: Implementation | None = None) -> Generator[None]:
        """Records the stage only if it succeeds. Without an implementation it is our own code."""
        started = time.monotonic()
        yield
        self.record(stage, started, implementation)

    def record(
        self, stage: str, started: float, implementation: Implementation | None = None
    ) -> None:
        """`started` is a `time.monotonic()` value."""
        self._stages.append(
            StageRecord(
                stage=stage,
                implementation=implementation.name if implementation else "fretsight",
                version=implementation.version if implementation else __version__,
                # Read afterwards: a model that failed on the GPU may have finished on the CPU.
                device=getattr(implementation, "device_used", None),
                durationMs=round((time.monotonic() - started) * 1000),
            )
        )

    def warn(self, message: str) -> None:
        self._warnings.append(message)

    def provenance(self, earlier_warnings: list[str]) -> Provenance:
        warnings = list(dict.fromkeys([*earlier_warnings, *self._warnings]))
        return Provenance(
            pipeline="real",
            workerVersion=__version__,
            stages=self._stages,
            warnings=warnings[:_MAX_WARNINGS],
        )


def assemble(lease: Lease, duration_ms: float, score: Score, records: StageLog) -> SongAnalysis:
    return SongAnalysis(
        schemaVersion=1,
        title=lease.title,
        artist=lease.artist,
        durationMs=duration_ms,
        tempoBpm=score.tempo_bpm,
        key=score.key,
        bars=score.bars,
        syncPoints=score.sync_points,
        syncOffsetMs=0,
        sections=score.sections,
        chords=score.chords,
        tuning=score.tuning,
        capo=score.capo,
        transpose=0,
        suggestions=score.suggestions,
        arrangements=score.arrangements,
        provenance=records.provenance(score.warnings),
    )
