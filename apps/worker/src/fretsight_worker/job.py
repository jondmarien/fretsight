"""What a pipeline sees of the job it is working on."""

from __future__ import annotations

import contextlib
import os
import threading
from collections.abc import Callable, Generator, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import httpx

from fretsight_worker import youtube
from fretsight_worker.client import ApiClient, ApiRejected
from fretsight_worker.contracts import Lease, SongAnalysis
from fretsight_worker.media import Media, wav_frames
from fretsight_worker.progress import JobProgress
from fretsight_worker.types import Audio, JobCancelled, Report, StageError


@dataclass(frozen=True)
class Job:
    lease: Lease
    folder: Path
    client: ApiClient
    progress: JobProgress
    media: Media

    def stage(self, name: str) -> Report:
        return self.progress.stage(name)

    def check(self) -> None:
        self.progress.check()

    def ingest(self, report: Report, *, ytdlp_enabled: bool, browser: str | None = None) -> Audio:
        """Fetch the song from wherever it is and decode it."""
        source = self.lease.source
        if source is None:
            raise StageError("invalid_request", "This song has no audio.")
        if source.type == "youtube":
            if not ytdlp_enabled:
                raise StageError(
                    "ytdlp_disabled",
                    "YouTube downloads are turned off. Add the audio file instead.",
                )
            folder = self.folder / "youtube"
            folder.mkdir()
            raw = youtube.download(
                source.videoId,
                folder,
                max_ms=self.lease.maxDurationMs,
                check=self.check,
                browser=browser,
            )
        else:
            raw = self.folder / "upload"
            self._download_upload(raw, part_of(report, 0.0, 0.7))
        report(0.7)
        audio = self.media.normalize(
            raw,
            self.folder / "original.wav",
            max_ms=self.lease.maxDurationMs,
            check=self.check,
        )
        # Only to save space. Virus scanners on Windows may still hold the file.
        with contextlib.suppress(OSError):
            raw.unlink()
        report(1.0)
        return audio

    def _download_upload(self, target: Path, report: Report) -> None:
        try:
            self.client.download_source(self.lease, target, report)
        except ApiRejected as error:
            if error.status == httpx.codes.NOT_FOUND:
                raise StageError("no_audio", "The audio file is gone. Add it again.") from error
            raise

    def publish(self, tracks: Mapping[str, Path], report: Report) -> None:
        """Encode and upload every track, all cut to the length of `original`."""
        with self.encoding(tracks) as publish:
            publish(report)

    @contextlib.contextmanager
    def encoding(self, tracks: Mapping[str, Path]) -> Generator[Callable[[Report], None]]:
        """Encode the tracks while the block does other work. Call the result to upload them."""
        frames = wav_frames(tracks["original"])
        encoded = {kind: self.folder / f"{kind}.m4a" for kind in tracks}
        abandoned = threading.Event()

        def check() -> None:
            self.check()
            if abandoned.is_set():
                raise JobCancelled("the song failed")

        # The AAC encoder uses one core per file, so encoding side by side saves real time.
        with ThreadPoolExecutor(max_workers=min(len(tracks), os.cpu_count() or 1)) as pool:
            running = [
                pool.submit(self.media.encode, wav, encoded[kind], frames=frames, check=check)
                for kind, wav in tracks.items()
            ]

            def publish(report: Report) -> None:
                for done, encoding in enumerate(running, start=1):
                    encoding.result()
                    report(0.7 * done / len(running))
                self._upload(encoded, report)

            try:
                yield publish
            except BaseException:
                abandoned.set()  # Leaving the pool waits for ffmpeg, so stop it.
                raise

    def _upload(self, encoded: Mapping[str, Path], report: Report) -> None:
        for index, (kind, path) in enumerate(encoded.items()):
            share = 0.3 / len(encoded)
            upload = part_of(report, 0.7 + index * share, 0.7 + (index + 1) * share)
            self.client.upload_track(self.lease, kind, path, upload)
        report(1.0)


class Pipeline(Protocol):
    def run(self, job: Job) -> SongAnalysis | None:
        """Do the work and upload the tracks. The analysis is None for `separate`."""
        ...


def part_of(report: Report, start: float, end: float) -> Report:
    """Report 0..1 as a slice of a larger report."""
    return lambda fraction: report(start + (end - start) * fraction)
