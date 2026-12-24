import threading
import time

import pytest
from support.jobs import make_lease

from fretsight_worker.client import ApiUnavailable, LeaseLost
from fretsight_worker.progress import PLANS, JobProgress, ShuttingDown
from fretsight_worker.types import JobCancelled


class Sink:
    def __init__(self, error: Exception | None = None) -> None:
        self.sent: list[tuple[str, float]] = []
        self.error = error

    def progress(self, _lease: object, stage: str, progress: float) -> None:
        self.sent.append((stage, progress))
        if self.error:
            raise self.error


def test_every_stage_is_announced_and_progress_never_goes_back() -> None:
    sink = Sink()
    with JobProgress(sink, make_lease(), threading.Event()) as progress:
        for stage in PLANS["analyze"]:
            report = progress.stage(stage)
            for step in (0.5, 0.2, 1.0, 7.0):
                report(step)

    stages = [stage for stage, _ in sink.sent]
    values = [value for _, value in sink.sent]
    assert list(dict.fromkeys(stages)) == list(PLANS["analyze"])
    assert values == sorted(values)
    assert values[0] >= 0
    assert values[-1] <= 1


@pytest.mark.parametrize("kind", PLANS)
def test_plans_add_up_to_the_whole_job(kind: str) -> None:
    assert sum(PLANS[kind].values()) == pytest.approx(1)


def test_fast_reports_are_throttled() -> None:
    sink = Sink()
    now = [0.0]
    progress = JobProgress(sink, make_lease(), threading.Event(), clock=lambda: now[0])
    report = progress.stage("separate")
    for step in range(1000):
        now[0] += 0.001
        report(step / 1000)
    assert len(sink.sent) < 5


def test_a_silent_stage_keeps_its_lease() -> None:
    sink = Sink()
    with JobProgress(sink, make_lease(), threading.Event(), heartbeat_seconds=0.02) as progress:
        progress.stage("separate")
        deadline = time.monotonic() + 5
        while len(sink.sent) < 4 and time.monotonic() < deadline:
            time.sleep(0.01)
    count = len(sink.sent)
    assert count >= 4
    time.sleep(0.1)
    assert len(sink.sent) == count, "heartbeats must stop with the job"


def test_a_lost_lease_found_by_the_heartbeat_stops_the_work() -> None:
    sink = Sink()
    with JobProgress(sink, make_lease(), threading.Event(), heartbeat_seconds=0.02) as progress:
        report = progress.stage("separate")
        sink.error = LeaseLost("409")
        with pytest.raises(LeaseLost):
            for _ in range(500):
                time.sleep(0.01)
                report(0.1)


def test_an_unreachable_api_does_not_stop_the_work() -> None:
    progress = JobProgress(Sink(ApiUnavailable("down")), make_lease(), threading.Event())
    progress.stage("separate")(0.5)


def test_shutdown_stops_the_work() -> None:
    stop = threading.Event()
    progress = JobProgress(Sink(), make_lease(), stop)
    report = progress.stage("separate")
    stop.set()
    with pytest.raises(ShuttingDown):
        report(0.5)
    assert issubclass(ShuttingDown, JobCancelled)
