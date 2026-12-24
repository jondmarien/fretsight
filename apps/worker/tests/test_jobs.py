import threading
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from support.fake_api import TOKEN, FakeApi, JobState, running_api
from support.jobs import demo_song, make_lease

from fretsight_worker.client import ApiClient
from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.job import Job
from fretsight_worker.jobs import JobRunner
from fretsight_worker.media import Media
from fretsight_worker.types import StageError
from fretsight_worker.workspace import Workspace

Work = Callable[[Job], SongAnalysis | None]


@pytest.fixture
def api() -> Iterator[tuple[FakeApi, str]]:
    with running_api() as running:
        yield running


@pytest.fixture
def run(api: tuple[FakeApi, str], tmp_path: Path) -> Callable[..., JobState]:
    """Run one job whose work is the given function, and return what the API saw."""

    def run_job(
        work: Work, *, stop: threading.Event | None = None, refuse_result: bool = False
    ) -> JobState:
        class OneOff:
            def run(self, job: Job) -> SongAnalysis | None:
                return work(job)

        state = api[0].add(make_lease())
        state.refuse_result = refuse_result
        client = ApiClient(api[1], TOKEN, "tester", sleep=lambda _: None)
        media = Media(Path("ffmpeg"), Path("ffprobe"))
        workspace = Workspace(tmp_path)
        JobRunner(client, OneOff(), media, workspace, stop or threading.Event()).run(state.lease)
        client.close()
        workspace.close()
        assert list(tmp_path.iterdir()) == [], "temporary files were left behind"
        return state

    return run_job


def raising(error: Exception) -> Work:
    def work(job: Job) -> None:
        (job.folder / "half-done").write_bytes(b"x")
        raise error

    return work


def test_a_result_is_delivered(run) -> None:
    song = demo_song()
    state = run(lambda _: song)
    assert state.completed.analysis == song
    assert state.failed is None


def test_a_stage_error_reaches_the_user(run) -> None:
    state = run(raising(StageError("no_audio", "This file has no sound in it.")))
    failed = state.failed
    assert (failed.code, failed.message) == ("no_audio", "This file has no sound in it.")
    assert not failed.retryable


def test_a_crash_is_retryable_and_keeps_its_details_private(run) -> None:
    failed = run(raising(OSError("/home/someone/secret.wav"))).failed
    assert (failed.code, failed.retryable) == ("analysis_failed", True)
    assert "secret" not in failed.message


def test_an_unknown_error_code_and_a_long_message_still_reach_the_api(run) -> None:
    assert run(raising(StageError("made_up", "Oh no"))).failed.code == "analysis_failed"
    assert len(run(raising(StageError("no_audio", "x" * 1000))).failed.message) == 300


def test_a_lost_lease_ends_in_silence(run, api: tuple[FakeApi, str]) -> None:
    def work(job: Job) -> None:
        api[0].jobs[job.lease.jobId].gone = True
        job.stage("separate")
        raise AssertionError("the job should have been cancelled")

    state = run(work)
    assert state.completed is None
    assert state.failed is None


def test_shutdown_hands_the_job_back(run) -> None:
    stop = threading.Event()

    def work(job: Job) -> None:
        stop.set()
        job.check()

    failed = run(work, stop=stop).failed
    assert (failed.code, failed.retryable) == ("worker_lost", True)


def test_refused_tracks_are_not_tried_again(run, api: tuple[FakeApi, str]) -> None:
    """Minutes of work would end in the same refusal, three times."""

    def work(job: Job) -> None:
        api[0].jobs[job.lease.jobId].refuse_tracks = True
        track = job.folder / "guitar.m4a"
        track.write_bytes(b"audio")
        job.client.upload_track(job.lease, "guitar", track, lambda _: None)

    failed = run(work).failed
    assert (failed.code, failed.retryable) == ("analysis_failed", False)


def test_a_refused_result_is_not_tried_again(run) -> None:
    failed = run(lambda _: demo_song(), refuse_result=True).failed
    assert (failed.code, failed.retryable) == ("analysis_failed", False)
