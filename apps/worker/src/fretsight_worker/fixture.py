"""Fixture mode: a demo song instead of an analysis, so the whole app runs without any ML package.

Uploads are still fetched and decoded, so bad files fail here exactly as they do in real mode.
YouTube is never contacted.
"""

from __future__ import annotations

import time
from pathlib import Path

from pydantic import ValidationError

from fretsight_worker.band import render
from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.job import Job, part_of
from fretsight_worker.media import write_wav
from fretsight_worker.rearrange import run_rearrange
from fretsight_worker.settings import SettingsError
from fretsight_worker.types import Report

_ANALYSIS_STAGES = ("beats", "chords", "notes", "review", "arrange")
_STEP_SECONDS = 0.1


class FixturePipeline:
    def __init__(self, song_path: Path, stage_seconds: float) -> None:
        try:
            self._song = SongAnalysis.model_validate_json(song_path.read_text(encoding="utf-8"))
        except (OSError, ValidationError) as error:
            raise SettingsError("FIXTURE_SONG: cannot read the demo song") from error
        self._stage_seconds = stage_seconds

    def run(self, job: Job) -> SongAnalysis | None:
        if job.lease.kind == "rearrange":
            return run_rearrange(job, before=self._pretend)

        ingest = job.stage("ingest")
        if job.lease.source and job.lease.source.type == "file":
            job.ingest(part_of(ingest, 0.0, 0.5), ytdlp_enabled=False)
        self._pretend(part_of(ingest, 0.5, 1.0))

        separate = job.stage("separate")
        tracks = self._record(job.folder, part_of(separate, 0.0, 0.5))
        self._pretend(part_of(separate, 0.5, 1.0))

        if job.lease.kind == "analyze":
            for stage in _ANALYSIS_STAGES:
                self._pretend(job.stage(stage))
        job.publish(tracks, job.stage("finish"))
        if job.lease.kind == "separate":
            return None
        return self._song.model_copy(
            update={"title": job.lease.title, "artist": job.lease.artist}, deep=True
        )

    def _record(self, folder: Path, report: Report) -> dict[str, Path]:
        paths = {}
        for kind, samples in render(self._song, report).items():
            paths[kind] = folder / f"fixture-{kind}.wav"
            write_wav(paths[kind], samples)
        return paths

    def _pretend(self, report: Report) -> None:
        """Take a moment, so people and tests can watch the progress move."""
        steps = max(1, round(self._stage_seconds / _STEP_SECONDS))
        for step in range(steps):
            report(step / steps)
            time.sleep(self._stage_seconds / steps)
        report(1.0)
