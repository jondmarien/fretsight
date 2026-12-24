"""The real analysis: runs the chosen models in order and puts their results together."""

from __future__ import annotations

import logging
from pathlib import Path

from fretsight_worker.assemble import StageLog, assemble
from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.job import Job
from fretsight_worker.media import is_silent
from fretsight_worker.music.score import build_score
from fretsight_worker.rearrange import run_rearrange
from fretsight_worker.types import Audio, JobCancelled, Reviewer, StageError, Stages, Stems

log = logging.getLogger(__name__)

_NO_GUITAR_STEM = (
    "The guitar was not separated from the other instruments, so the tab may contain their notes."
)
_NO_REVIEW = "The optional review did not finish. This is the result without it."


class AnalysisPipeline:
    def __init__(self, stages: Stages, *, ytdlp_enabled: bool) -> None:
        self._stages = stages
        self._ytdlp_enabled = ytdlp_enabled

    def run(self, job: Job) -> SongAnalysis | None:
        if job.lease.kind == "rearrange":
            return run_rearrange(job)
        records = StageLog()
        audio = job.ingest(job.stage("ingest"), ytdlp_enabled=self._ytdlp_enabled)
        stems = self._separate(job, audio, records)
        tracks = _tracks(audio, stems)
        song = None
        if job.lease.kind == "analyze":
            song = self._analyze(job, audio, stems, records)
        job.publish(tracks, job.stage("finish"))
        return song

    def _separate(self, job: Job, audio: Audio, records: StageLog) -> Stems:
        separator = self._stages.separator
        report = job.stage("separate")
        folder = job.folder / "stems"
        folder.mkdir()
        with records.timed("separate", separator):
            return separator.separate(audio, folder, report)

    def _analyze(self, job: Job, audio: Audio, stems: Stems, records: StageLog) -> SongAnalysis:
        if is_silent(audio.path):
            raise StageError("no_audio", "This recording is silent.")
        stages = self._stages
        report = job.stage("beats")
        with records.timed("beats", stages.beats):
            grid = stages.beats.track(audio, report)
        report = job.stage("chords")
        with records.timed("chords", stages.chords):
            chords = stages.chords.detect(audio, stems, report)
        report = job.stage("notes")
        guitar = Audio(stems.guitar, audio.duration_ms) if stems.guitar else audio
        with records.timed("notes", stages.notes):
            notes = stages.notes.transcribe(guitar, report)

        job.stage("arrange")
        with records.timed("arrange"):
            score = build_score(grid, chords, notes, audio.duration_ms)
        if stems.guitar is None:
            records.warn(_NO_GUITAR_STEM)
        song = assemble(job.lease, audio.duration_ms, score, records)
        return self._review(job, stages.reviewer, song, audio, records) if stages.reviewer else song

    def _review(
        self, job: Job, reviewer: Reviewer, draft: SongAnalysis, audio: Audio, records: StageLog
    ) -> SongAnalysis:
        """An opinion on a finished result, so its failure must not cost the user the song."""
        report = job.stage("review")
        song = draft
        try:
            with records.timed("review", reviewer):
                song = reviewer.review(draft, audio, report)
        except JobCancelled:
            raise
        except Exception:
            log.exception("the reviewer failed")
            records.warn(_NO_REVIEW)
        return records.attach(song)


def _tracks(audio: Audio, stems: Stems) -> dict[str, Path]:
    optional = {
        "instrumental": stems.instrumental,
        "guitarless": stems.guitarless,
        "guitar": stems.guitar,
    }
    return {"original": audio.path} | {kind: path for kind, path in optional.items() if path}
