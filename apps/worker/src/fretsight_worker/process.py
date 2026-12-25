"""Run external tools with a time limit, bounded output and no survivors."""

from __future__ import annotations

import contextlib
import os
import re
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import IO

from fretsight_worker import guard

DEFAULT_OUTPUT_LIMIT = 256 * 1024
_POLL_SECONDS = 0.1
_CHUNK = 64 * 1024
_GUARD_SECONDS = 6
"""How long the guard may take to kill a command. It gives up on stragglers after 5 s."""
_SECRET_NAME = re.compile(r"TOKEN|SECRET|PASSWORD|API_?KEY|CREDENTIAL", re.IGNORECASE)


class ProcessTimeout(Exception):
    """The command ran past its time limit and was killed."""


@dataclass(frozen=True)
class Completed:
    returncode: int
    stdout: str
    """The first part of the output, up to the limit."""
    stderr: str
    """The last part of the error output, where tools put the reason they failed."""


def run(
    command: Sequence[str | Path],
    *,
    timeout: float,
    cwd: Path | None = None,
    check: Callable[[], None] | None = None,
    output_limit: int = DEFAULT_OUTPUT_LIMIT,
) -> Completed:
    """Run a command without a shell. `check` is called often and may raise to stop it."""
    process = _start([sys.executable, "-I", guard.__file__, *map(str, command)], cwd)
    assert process.stdin and process.stdout and process.stderr
    stdout = _Collector(process.stdout, output_limit, keep="head")
    stderr = _Collector(process.stderr, output_limit, keep="tail")
    deadline = time.monotonic() + timeout
    try:
        while True:
            if check:
                check()
            try:
                process.wait(_POLL_SECONDS)
                break
            except subprocess.TimeoutExpired:
                pass
            if time.monotonic() > deadline:
                raise ProcessTimeout(f"{Path(command[0]).name} took more than {timeout:.0f} s")
    finally:
        if process.poll() is None:
            _stop(process)
        process.stdin.close()
        output, errors = stdout.finish(), stderr.finish()
    return Completed(process.returncode, output, errors)


def _stop(process: subprocess.Popen[bytes]) -> None:
    """Have the guard kill the command.

    Killing the guard just as it starts the command would leave the command running unwatched.
    """
    assert process.stdin
    with contextlib.suppress(OSError):
        process.stdin.close()
    try:
        process.wait(_GUARD_SECONDS)
    except subprocess.TimeoutExpired:
        guard.kill_tree(process.pid)
        process.wait()


class _Collector:
    """Drains a pipe on a thread, so a chatty child never blocks, but keeps a bounded part of it."""

    def __init__(self, pipe: IO[bytes], limit: int, *, keep: str) -> None:
        self._pipe = pipe
        self._limit = limit
        self._keep = keep
        self._data = bytearray()
        self._thread = threading.Thread(target=self._drain, daemon=True)
        self._thread.start()

    def _drain(self) -> None:
        while chunk := os.read(self._pipe.fileno(), _CHUNK):
            if self._keep == "tail":
                self._data += chunk
                del self._data[: -self._limit]
            else:
                self._data += chunk[: self._limit - len(self._data)]

    def finish(self) -> str:
        # A grandchild that outlived a normal exit could hold the pipe open; do not wait for it.
        self._thread.join(timeout=5)
        if not self._thread.is_alive():
            self._pipe.close()
        return bytes(self._data).decode("utf-8", errors="replace")


def _child_env(cwd: Path | None) -> dict[str, str]:
    """Our own credentials are of no use to ffmpeg or yt-dlp, so they never see them.

    Temporary files go into the folder of the job, which is always deleted. A killed yt-dlp cannot
    clean up itself, and one of its files is a copy of the browser's cookies.
    """
    env = {name: value for name, value in os.environ.items() if not _SECRET_NAME.search(name)}
    if cwd:
        env |= dict.fromkeys(("TMPDIR", "TEMP", "TMP"), str(cwd))
    return env | {"PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}


def _start(command: list[str], cwd: Path | None) -> subprocess.Popen[bytes]:
    """Out of reach of Ctrl+C in our terminal: the worker decides when children stop."""
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    return subprocess.Popen(  # noqa: S603
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=cwd,
        env=_child_env(cwd),
        creationflags=creationflags,
        start_new_session=sys.platform != "win32",
    )
