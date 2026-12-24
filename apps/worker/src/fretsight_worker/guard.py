"""Run one command and kill it, with everything it started, if the worker goes away.

The worker keeps the write end of our stdin open and never writes to it. When the worker dies, even
by SIGKILL or Task Manager, the system closes that pipe, the read below ends, and we clean up. That
behaves the same on Windows, Linux and macOS, unlike job objects or PR_SET_PDEATHSIG.

Run as a file with `python -I`, so nothing here may import from `fretsight_worker`.
"""

from __future__ import annotations

import contextlib
import os
import subprocess
import sys
import threading

import psutil

COMMAND_NOT_FOUND = 127


def kill_tree(pid: int) -> None:
    """Kill a process and all its descendants. Fine if some or all are already gone."""
    try:
        root = psutil.Process(pid)
        family = [*root.children(recursive=True), root]
    except psutil.NoSuchProcess:
        return
    for process in family:
        with contextlib.suppress(psutil.Error):
            process.kill()
    psutil.wait_procs(family, timeout=5)


def _kill_when_worker_dies(pid: int) -> None:
    # os.read, not sys.stdin: a thread blocked in a buffered reader can abort interpreter shutdown.
    with contextlib.suppress(OSError):
        while os.read(0, 1024):
            pass
    kill_tree(pid)


def main(command: list[str]) -> int:
    try:
        child = subprocess.Popen(command, stdin=subprocess.DEVNULL)  # noqa: S603
    except OSError as error:
        sys.stderr.write(f"cannot start the command: {error.strerror}\n")
        sys.stderr.flush()
        return COMMAND_NOT_FOUND
    threading.Thread(target=_kill_when_worker_dies, args=(child.pid,), daemon=True).start()
    code = child.wait()
    # POSIX reports death by signal as a negative number, which is not a valid exit status.
    return 128 - code if code < 0 else code


if __name__ == "__main__":
    # The watcher thread is still blocked in a read, so skip normal interpreter shutdown.
    os._exit(main(sys.argv[1:]))
