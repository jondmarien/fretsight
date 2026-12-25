"""Entry point: two lanes that lease jobs until the process is asked to stop."""

from __future__ import annotations

import logging
import os
import signal
import sys
import threading
import time
import warnings

from fretsight_worker import __version__, youtube
from fretsight_worker.client import ApiClient, ApiRejected, ApiUnavailable
from fretsight_worker.fixture import FixturePipeline
from fretsight_worker.job import Pipeline
from fretsight_worker.jobs import JobRunner
from fretsight_worker.media import Media, MediaToolMissing
from fretsight_worker.pipeline import AnalysisPipeline
from fretsight_worker.registry import build_stages
from fretsight_worker.settings import Settings, SettingsError, load_settings
from fretsight_worker.workspace import Workspace

log = logging.getLogger("fretsight_worker")

LANES = {"heavy": ["analyze", "separate"], "light": ["rearrange"]}

_FIRST_RETRY = 1.0
_LAST_RETRY = 30.0
_MIN_IDLE = 0.5
"""If the API answers "nothing to do" at once instead of holding the request, do not spin."""
_SHUTDOWN_GRACE = 8.0
"""Docker kills a container 10 s after asking it to stop."""
_IMPATIENT_AFTER = 1.0


class Lane(threading.Thread):
    """Takes one kind of work at a time. A daemon thread, so an open long poll cannot delay exit."""

    def __init__(
        self,
        name: str,
        kinds: list[str],
        client: ApiClient,
        runner: JobRunner,
        stop: threading.Event,
    ) -> None:
        super().__init__(name=name, daemon=True)
        self.busy = False
        self._kinds = kinds
        self._client = client
        self._runner = runner
        self._stop_event = stop

    def run(self) -> None:
        retry = _FIRST_RETRY
        while not self._stop_event.is_set():
            asked_at = time.monotonic()
            try:
                lease = self._client.lease(self._kinds)
            except Exception as error:
                # Whatever it was, a lane that ends here would leave its songs waiting forever.
                if isinstance(error, (ApiUnavailable, ApiRejected)):
                    log.warning("%s; trying again in %.0f s%s", error, retry, _hint(error))
                else:
                    log.exception("asking for work failed; trying again in %.0f s", retry)
                self._stop_event.wait(retry)
                retry = min(_LAST_RETRY, retry * 2)
                continue
            retry = _FIRST_RETRY
            if lease is None:
                self._stop_event.wait(max(0.0, _MIN_IDLE - (time.monotonic() - asked_at)))
                continue
            self.busy = True
            try:
                self._runner.run(lease)
            finally:
                self.busy = False


def build_pipeline(settings: Settings) -> Pipeline:
    if settings.pipeline == "fixture":
        return FixturePipeline(settings.fixture_song, settings.fixture_stage_seconds)
    if settings.ytdlp_enabled and not youtube.is_installed():
        log.warning("yt-dlp is not installed, so YouTube songs will ask for an audio file")
    browser = settings.ytdlp_cookies_from_browser
    if settings.ytdlp_enabled and browser:
        log.info("the %s sign-in is used when YouTube refuses a song of the admin", browser)
    return AnalysisPipeline(
        build_stages(settings), ytdlp_enabled=settings.ytdlp_enabled, browser=browser
    )


def serve(settings: Settings, stop: threading.Event) -> bool:
    """Work until `stop` is set. False if a job did not stop in time."""
    media = Media.from_settings(settings)
    pipeline = build_pipeline(settings)
    try:
        workspace = Workspace(settings.work_dir)
    except OSError as error:
        raise SettingsError(f"WORK_DIR: cannot be used ({error.strerror})") from error
    client = ApiClient(
        str(settings.api_url),
        settings.worker_token.get_secret_value(),
        settings.worker_name,
        sleep=stop.wait,  # a pause between retries must not delay the exit
    )
    runner = JobRunner(client, pipeline, media, workspace, stop)
    lanes = [Lane(name, kinds, client, runner, stop) for name, kinds in LANES.items()]
    log.info("worker %s ready, %s pipeline", __version__, settings.pipeline)
    for lane in lanes:
        lane.start()
    # A wait without a timeout cannot be interrupted by Ctrl+C on Windows.
    while not stop.wait(0.5):
        pass
    log.info("stopping")
    deadline = time.monotonic() + _SHUTDOWN_GRACE
    for lane in lanes:
        while lane.busy and time.monotonic() < deadline:
            lane.join(0.1)
    finished = not any(lane.busy for lane in lanes)
    if finished:
        workspace.close()
    return finished


def main() -> int:
    try:
        settings = load_settings()
        _configure_logging(settings.log_level)
        stop = threading.Event()
        _stop_on_signals(stop)
        finished = serve(settings, stop)
    except (SettingsError, MediaToolMissing) as error:
        sys.stderr.write(f"The worker cannot start. {error}\n")
        return 2
    if not finished:
        log.warning("a job did not stop in time; leaving anyway")
    # Lanes may still be inside a long poll or native model code, and normal interpreter shutdown
    # can hang or crash on such threads. Child processes end by themselves, see guard.py.
    logging.shutdown()
    os._exit(0)


def _stop_on_signals(stop: threading.Event) -> None:
    asked_at = float("inf")

    def handle(*_: object) -> None:
        nonlocal asked_at
        # Ctrl+C reaches us from the terminal and again from a launcher, so only a later signal
        # means "do not wait for the current job".
        if time.monotonic() - asked_at > _IMPATIENT_AFTER:
            os._exit(130)
        if not stop.is_set():
            asked_at = time.monotonic()
            stop.set()

    names = ("SIGINT", "SIGTERM", "SIGBREAK")  # SIGBREAK is Ctrl+Break, only on Windows
    for number in (getattr(signal, name, None) for name in names):
        if number is not None:
            signal.signal(number, handle)


def _configure_logging(level: str) -> None:
    logging.basicConfig(level=level, format="%(asctime)s %(levelname)s %(threadName)s %(message)s")
    # One line per HTTP request is noise at this rate.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    # Neither is a problem, but both look like one: basic-pitch lists the runtimes we do without,
    # and pydub has old escape sequences that Python mentions when it first compiles them.
    logging.getLogger().addFilter(
        lambda record: "is not installed. If you plan to use" not in record.getMessage()
    )
    warnings.filterwarnings("ignore", category=SyntaxWarning, module=r".*pydub")


def _hint(error: Exception) -> str:
    if isinstance(error, ApiRejected) and error.status in {401, 403}:
        return ". Check that WORKER_TOKEN is the same for the API and the worker"
    return ""


if __name__ == "__main__":
    sys.exit(main())
