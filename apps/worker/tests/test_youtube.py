from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from support.jobs import make_lease

from fretsight_worker import youtube
from fretsight_worker.job import Job
from fretsight_worker.process import Completed, ProcessTimeout, run
from fretsight_worker.types import StageError

VIDEO = "dQw4w9WgXcQ"


@pytest.fixture(autouse=True)
def installed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(youtube, "is_installed", lambda: True)


def fetch(folder: Path, execute) -> Path:
    return youtube.download(VIDEO, folder, max_ms=900_000, check=lambda: None, execute=execute)


def fake(returncode: int = 0, stdout: str = "", stderr: str = "", files: dict | None = None):
    def execute(command: list[str], *, cwd: Path, **_: object) -> Completed:
        for name, data in (files or {}).items():
            (cwd / name).write_bytes(data)
        return Completed(returncode, stdout, stderr)

    return execute


def test_command_is_locked_down() -> None:
    command = youtube.build_command(VIDEO, 900_000)
    assert command[-2:] == ["--", f"https://www.youtube.com/watch?v={VIDEO}"]
    assert "!is_live & !is_upcoming & duration<=900" in command
    for flag in ("--ignore-config", "--no-exec", "--no-plugin-dirs", "--no-cookies-from-browser"):
        assert flag in command
    assert command.index("--no-js-runtimes") < command.index("--js-runtimes")


def test_messages_arrive_unharmed() -> None:
    command = youtube.build_command(VIDEO, 900_000)
    python = command[: command.index("-m")]
    script = "import sys; sys.stderr.write('you\\u2019re')"
    assert run([*python, "-c", script], timeout=30).stderr == "you\u2019re"


@pytest.mark.parametrize("video_id", ["", "--exec=calc", "a" * 12, "abc/../defg", VIDEO + "\n"])
def test_only_a_video_id_is_accepted(video_id: str) -> None:
    with pytest.raises(StageError) as caught:
        youtube.build_command(video_id, 900_000)
    assert caught.value.code == "invalid_request"


def test_returns_the_downloaded_file(tmp_path: Path) -> None:
    assert fetch(tmp_path, fake(files={"source.webm": b"audio"})) == tmp_path / "source.webm"


# The messages below are real yt-dlp output, shortened.
@pytest.mark.parametrize(
    ("result", "code"),
    [
        ({"stderr": "ERROR: [youtube] x: Sign in to confirm you're not a bot."}, "youtube_blocked"),
        ({"stderr": "ERROR: unable to download video data: HTTP Error 403"}, "youtube_blocked"),
        (
            {"stderr": "ERROR: Video unavailable. Your session has been rate-limited by YouTube"},
            "youtube_blocked",
        ),
        ({"stderr": "ERROR: something nobody has seen before"}, "youtube_blocked"),
        (
            {
                "stderr": "WARNING: Unable to download webpage: HTTP Error 429: Too Many Requests\n"
                "ERROR: [youtube] aaaaaaaaaaa: This video is unavailable"
            },
            "youtube_unavailable",
        ),
        ({"stderr": "ERROR: [youtube] x: Private video. Sign in if..."}, "youtube_unavailable"),
        (
            {"returncode": 0, "stdout": "[download] T does not pass filter (duration<=900)"},
            "too_long",
        ),
        ({"returncode": 0, "stdout": "File is larger than max-filesize (2 > 1)"}, "too_large"),
        ({"returncode": 0, "files": {"source.webm.part": b"half"}}, "youtube_blocked"),
    ],
)
def test_failures_are_explained_and_final(tmp_path: Path, result: dict, code: str) -> None:
    with pytest.raises(StageError) as caught:
        fetch(tmp_path, fake(**{"returncode": 1} | result))
    assert caught.value.code == code
    assert not caught.value.retryable
    assert "ERROR" not in caught.value.message


def test_a_stuck_download_counts_as_blocked(tmp_path: Path) -> None:
    def execute(*_: object, **__: object) -> Completed:
        raise ProcessTimeout("slow")

    with pytest.raises(StageError) as caught:
        fetch(tmp_path, execute)
    assert caught.value.code == "youtube_blocked"


def test_a_growing_folder_stops_the_download(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(youtube, "_MAX_FOLDER_BYTES", 10)

    def execute(_: object, *, cwd: Path, check, **__: object) -> Completed:
        (cwd / "source.webm.part").write_bytes(b"x" * 11)
        check()
        raise AssertionError("the size limit was ignored")

    with pytest.raises(StageError) as caught:
        fetch(tmp_path, execute)
    assert caught.value.code == "too_large"


def test_missing_ytdlp_is_reported(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(youtube, "is_installed", lambda: False)
    with pytest.raises(StageError) as caught:
        fetch(tmp_path, fake())
    assert caught.value.code == "ytdlp_disabled"


REFUSED = Completed(1, "", "ERROR: [youtube] x: Sign in to confirm you're not a bot.")


class Tries:
    """Answers the first try and the second one, and remembers which of them were signed in."""

    def __init__(self, *results: Completed) -> None:
        self.results = list(results)
        self.signed_in: list[bool] = []

    def __call__(self, command: list[str], *, cwd: Path, **_: object) -> Completed:
        self.signed_in.append("--cookies-from-browser" in command)
        assert ("--no-cookies-from-browser" in command) != self.signed_in[-1]
        result = self.results.pop(0)
        if result.returncode == 0:
            (cwd / "source.webm").write_bytes(b"audio")
        else:
            (cwd / "source.webm.part").write_bytes(b"half")
        return result

    def download(self, folder: Path, browser: str | None = "firefox") -> Path:
        return youtube.download(
            VIDEO, folder, max_ms=900_000, check=lambda: None, browser=browser, execute=self
        )


def test_the_sign_in_is_used_only_after_a_refusal(tmp_path: Path) -> None:
    tries = Tries(REFUSED, Completed(0, "", ""))
    assert tries.download(tmp_path).read_bytes() == b"audio"
    assert tries.signed_in == [False, True]


def test_no_sign_in_when_the_normal_try_works(tmp_path: Path) -> None:
    tries = Tries(Completed(0, "", ""))
    tries.download(tmp_path)
    assert tries.signed_in == [False]


@pytest.mark.parametrize(
    ("browser", "reason"),
    [
        (None, "Sign in to confirm you're not a bot."),
        ("firefox", "Private video. Sign in if you've been granted access"),
        ("firefox", "something nobody has seen before"),
    ],
)
def test_no_sign_in_without_the_setting_or_for_other_failures(
    tmp_path: Path, browser: str | None, reason: str
) -> None:
    tries = Tries(Completed(1, "", f"ERROR: [youtube] x: {reason}"))
    with pytest.raises(StageError):
        tries.download(tmp_path, browser)
    assert tries.signed_in == [False]


def test_refused_with_the_sign_in_too(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    tries = Tries(REFUSED, REFUSED)
    with pytest.raises(StageError) as caught:
        tries.download(tmp_path)
    assert caught.value.code == "youtube_blocked"
    assert tries.signed_in == [False, True]
    assert "close it" in caplog.text


def test_the_chosen_firefox_profile_is_used() -> None:
    command = youtube.build_command(VIDEO, 900_000, "firefox:spare")
    assert command[command.index("--cookies-from-browser") + 1] == "firefox:spare"


def test_both_tries_together_stay_under_the_size_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(youtube, "_MAX_FOLDER_BYTES", 10)
    monkeypatch.setattr(youtube.time, "monotonic", iter(range(0, 1_000, 5)).__next__)

    def execute(command: list[str], *, cwd: Path, check, **_: object) -> Completed:
        (cwd / "source.webm.part").write_bytes(b"x" * 6)
        check()
        assert "--cookies-from-browser" not in command, "the size limit was ignored"
        return REFUSED

    with pytest.raises(StageError) as caught:
        youtube.download(
            VIDEO,
            tmp_path,
            max_ms=900_000,
            check=lambda: None,
            browser="firefox",
            execute=execute,
        )
    assert caught.value.code == "too_large"


def test_a_job_passes_the_browser_on(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    given = []

    def download(*_: object, browser: str | None, **__: object) -> Path:
        given.append(browser)
        raise StageError("youtube_blocked", "stop here")

    monkeypatch.setattr(youtube, "download", download)
    lease = make_lease(source={"type": "youtube", "videoId": VIDEO})
    job: Any = SimpleNamespace(lease=lease, folder=tmp_path, check=lambda: None)
    with pytest.raises(StageError):
        Job.ingest(job, lambda _: None, ytdlp_enabled=True, browser="firefox")
    assert given == ["firefox"]
