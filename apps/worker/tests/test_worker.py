"""The whole worker in fixture mode against a small real HTTP server."""

import json
import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from support.fake_api import TOKEN, FakeApi, JobState, running_api
from support.jobs import demo_song, make_lease, short_song

from fretsight_worker import main as worker
from fretsight_worker.client import ApiClient
from fretsight_worker.contracts import Lease, SongAnalysis
from fretsight_worker.media import Media, write_wav
from fretsight_worker.settings import Settings
from fretsight_worker.types import SAMPLE_RATE

ALL_STAGES = ["ingest", "separate", "beats", "chords", "notes", "review", "arrange", "finish"]
DROP_D = {"id": "drop-d", "name": "Drop D", "strings": [64, 59, 55, 50, 45, 38]}


@pytest.fixture(scope="module")
def upload(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("upload") / "tone.wav"
    time_ = np.arange(2 * SAMPLE_RATE) / SAMPLE_RATE
    tone = 0.3 * np.sin(2 * np.pi * 220 * time_)
    write_wav(path, np.stack([tone, tone], axis=1))
    return path.read_bytes()


@pytest.fixture
def api() -> Iterator[tuple[FakeApi, str]]:
    with running_api() as running:
        yield running


@contextmanager
def running_worker(
    url: str, folder: Path, *, stage_seconds: float = 0, song: SongAnalysis | None = None
) -> Iterator[None]:
    folder.mkdir()
    fixture = folder.parent / "fixture.json"
    fixture.write_text((song or short_song()).model_dump_json(), encoding="utf-8")
    settings = Settings.model_validate(
        {
            "api_url": url,
            "worker_token": TOKEN,
            "pipeline": "fixture",
            "work_dir": folder,
            "fixture_song": fixture,
            "fixture_stage_seconds": stage_seconds,
        }
    )
    stop = threading.Event()
    results: list[bool] = []
    thread = threading.Thread(target=lambda: results.append(worker.serve(settings, stop)))
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join(20)
    assert results == [True], "the worker did not stop cleanly"
    assert list(folder.iterdir()) == [], "temporary files were left behind"


def finished(job: JobState) -> JobState:
    assert job.ended.wait(60), f"still at {job.progress[-1:]}"
    return job


def test_an_upload_becomes_the_demo_song(
    api: tuple[FakeApi, str], upload: bytes, tmp_path: Path
) -> None:
    with running_worker(api[1], tmp_path / "work", song=demo_song()):
        job = finished(api[0].add(make_lease(), upload))

    song = job.completed.analysis
    assert (song.title, song.artist) == ("My Song", "Somebody")
    assert song.provenance.pipeline == "fixture"
    assert song.bars == demo_song().bars

    assert job.stages == ALL_STAGES
    values = [item.progress for item in job.progress]
    assert values == sorted(values)

    assert set(job.tracks) == {"original", "instrumental", "guitarless", "guitar"}
    assert len(set(job.tracks.values())) == 4
    media = Media.from_settings(Settings(worker_token=TOKEN))
    durations = set()
    for kind, data in job.tracks.items():
        path = tmp_path / f"{kind}.m4a"
        path.write_bytes(data)
        probe = subprocess.run(  # noqa: S603
            [media.ffprobe, "-v", "error", "-show_format", "-of", "json", path],
            capture_output=True,
            check=True,
        )
        durations.add(json.loads(probe.stdout)["format"]["duration"])
    assert len(durations) == 1
    assert float(durations.pop()) * 1000 == pytest.approx(song.durationMs, abs=50)


def test_youtube_needs_no_network_in_fixture_mode(api: tuple[FakeApi, str], tmp_path: Path) -> None:
    source = {"type": "youtube", "videoId": "dQw4w9WgXcQ", "fromAdmin": True}
    with running_worker(api[1], tmp_path / "work"):
        job = finished(api[0].add(make_lease(source=source)))
    assert job.completed.analysis.title == "My Song"


def test_separate_sends_tracks_and_no_analysis(
    api: tuple[FakeApi, str], upload: bytes, tmp_path: Path
) -> None:
    with running_worker(api[1], tmp_path / "work"):
        job = finished(api[0].add(make_lease("separate"), upload))
    assert job.completed.analysis is None
    assert len(job.tracks) == 4


def test_a_bad_upload_fails_and_the_lane_goes_on(
    api: tuple[FakeApi, str], upload: bytes, tmp_path: Path
) -> None:
    with running_worker(api[1], tmp_path / "work"):
        bad = finished(api[0].add(make_lease(jobId="bad"), b"This is a text file. " * 500))
        missing = finished(api[0].add(make_lease(jobId="missing")))
        good = finished(api[0].add(make_lease(jobId="good"), upload))
    assert (bad.failed.code, bad.failed.retryable) == ("unsupported_media", False)
    assert missing.failed.code == "no_audio"
    assert good.completed


def test_a_tuning_change_does_not_wait_for_a_song(
    api: tuple[FakeApi, str], upload: bytes, tmp_path: Path
) -> None:
    request = {"tuning": DROP_D, "capo": 2, "transpose": 0}
    song = demo_song().model_dump(mode="json")
    light = make_lease("rearrange", jobId="light", rearrange={"request": request, "analysis": song})
    with running_worker(api[1], tmp_path / "work", stage_seconds=1):
        heavy = api[0].add(make_lease(jobId="heavy"), upload)
        assert heavy.started.wait(20)
        rearranged = finished(api[0].add(light))
        assert not heavy.ended.is_set()
        finished(heavy)
    result = rearranged.completed.analysis
    assert (result.tuning.id, result.capo) == ("drop-d", 2)
    assert not rearranged.tracks


def test_a_deleted_song_is_dropped_and_the_next_one_runs(
    api: tuple[FakeApi, str], upload: bytes, tmp_path: Path
) -> None:
    with running_worker(api[1], tmp_path / "work", stage_seconds=0.5):
        deleted = api[0].add(make_lease(jobId="deleted"), upload)
        assert deleted.started.wait(20)
        deleted.gone = True
        finished(api[0].add(make_lease(jobId="next"), upload))
    assert deleted.completed is None
    assert deleted.failed is None


def test_waits_for_an_api_that_is_down(
    api: tuple[FakeApi, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(worker, "_FIRST_RETRY", 0.05)
    api[0].failing = True
    with running_worker(api[1], tmp_path / "work"):
        deadline = time.monotonic() + 20
        while api[0].requests < 6 and time.monotonic() < deadline:
            time.sleep(0.02)
        api[0].failing = False
        finished(api[0].add(make_lease("rearrange")))


def test_a_lane_survives_an_unexpected_error(
    api: tuple[FakeApi, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lease, broken = ApiClient.lease, threading.Event()

    def flaky(self: ApiClient, kinds: list[str]) -> Lease | None:
        if not broken.is_set():
            broken.set()
            raise RuntimeError("nobody expected this")
        return lease(self, kinds)

    monkeypatch.setattr(worker, "LANES", {"light": ["rearrange"]})
    monkeypatch.setattr(worker, "_FIRST_RETRY", 0.05)
    monkeypatch.setattr(ApiClient, "lease", flaky)
    with running_worker(api[1], tmp_path / "work"):
        finished(api[0].add(make_lease("rearrange")))
    assert broken.is_set()


def start_process(url: str, folder: Path, **env: str) -> subprocess.Popen[bytes]:
    own_group = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
        if sys.platform == "win32"
        else {"start_new_session": True}
    )
    return subprocess.Popen(
        [sys.executable, "-m", "fretsight_worker.main"],
        env=os.environ
        | {
            "API_URL": url,
            "WORKER_TOKEN": TOKEN,
            "PIPELINE": "fixture",
            "WORK_DIR": str(folder),
            "FIXTURE_STAGE_SECONDS": "5",
        }
        | env,
        stderr=subprocess.PIPE,
        **own_group,
    )


def test_ctrl_c_hands_the_job_back_and_exits(
    api: tuple[FakeApi, str], upload: bytes, tmp_path: Path
) -> None:
    folder = tmp_path / "work"
    process = start_process(api[1], folder)
    job = api[0].add(make_lease(), upload)
    assert job.started.wait(30)
    # Windows can only send Ctrl+Break to another process group; the worker treats both the same.
    ctrl_c = signal.CTRL_BREAK_EVENT if sys.platform == "win32" else signal.SIGINT
    # Twice: a launcher such as scripts/start.ts passes on what the terminal already sent to us.
    process.send_signal(ctrl_c)
    time.sleep(0.01)
    process.send_signal(ctrl_c)
    _, errors = process.communicate(timeout=20)
    assert process.returncode == 0, errors
    assert (job.failed.code, job.failed.retryable) == ("worker_lost", True)
    assert list(folder.iterdir()) == []
    assert b"Traceback" not in errors
    assert TOKEN.encode() not in errors
    assert b"My Song" not in errors


def test_only_a_later_second_signal_skips_the_clean_exit(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [0.0]
    exits: list[int] = []
    monkeypatch.setattr(worker, "time", SimpleNamespace(monotonic=lambda: now[0]))
    monkeypatch.setattr(worker.os, "_exit", exits.append)
    original = {number: signal.getsignal(number) for number in (signal.SIGINT, signal.SIGTERM)}
    stop = threading.Event()
    try:
        worker._stop_on_signals(stop)
        signal.raise_signal(signal.SIGINT)
        signal.raise_signal(signal.SIGTERM)
        assert stop.is_set()
        assert exits == []
        now[0] = 3
        signal.raise_signal(signal.SIGINT)
        assert exits == [130]
    finally:
        for number, handler in original.items():
            signal.signal(number, handler)


def test_an_unusable_work_folder_is_a_clear_message(tmp_path: Path) -> None:
    taken = tmp_path / "work"
    taken.write_bytes(b"a file, not a folder")
    process = start_process("http://127.0.0.1:9", taken)
    _, errors = process.communicate(timeout=30)
    assert process.returncode == 2
    assert b"WORK_DIR" in errors
    assert b"Traceback" not in errors


def test_bad_configuration_stops_at_once_with_a_clear_message(tmp_path: Path) -> None:
    process = start_process("http://127.0.0.1:9", tmp_path / "work", WORKER_TOKEN="short")  # noqa: S106
    _, errors = process.communicate(timeout=30)
    assert process.returncode == 2
    assert b"WORKER_TOKEN" in errors
    assert b"Traceback" not in errors


def test_harmless_package_warnings_stay_out_of_the_log() -> None:
    code = r"""
import logging
from fretsight_worker.main import _configure_logging
_configure_logging("INFO")
logging.warning("Tensorflow is not installed. If you plan to use a TF Saved Model, reinstall")
compile(r"'\('", "C:/site-packages/pydub/utils.py", "exec")
compile(r"'\('", "C:/site-packages/other/utils.py", "exec")
logging.warning("a real problem")
"""
    result = subprocess.run(  # noqa: S603
        [sys.executable, "-c", code], capture_output=True, text=True, check=True
    )
    assert "Tensorflow" not in result.stderr
    assert "pydub" not in result.stderr
    assert "other/utils.py" in result.stderr
    assert "a real problem" in result.stderr
