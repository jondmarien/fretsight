"""The `rearrange` job: the same song for another tuning, capo or key. Needs no audio."""

from __future__ import annotations

from collections.abc import Callable

from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.job import Job
from fretsight_worker.music import rearrange as music
from fretsight_worker.types import Report, StageError


def run_rearrange(job: Job, *, before: Callable[[Report], None] | None = None) -> SongAnalysis:
    work = job.lease.rearrange
    if work is None:
        raise StageError("invalid_request", "There is nothing to rearrange.")
    report = job.stage("arrange")
    if before:
        before(report)
    song = music.rearrange(work.analysis, work.request)
    job.stage("finish")
    return song
