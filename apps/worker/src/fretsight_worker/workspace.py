"""Temporary folders: one per worker process, one per job inside it."""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import psutil

log = logging.getLogger(__name__)

_PREFIX = "worker-"
# Virus scanners and indexers on Windows hold new files open for a moment.
_DELETE_ATTEMPTS = 10
_DELETE_PAUSE = 0.2
_START_TIME_TOLERANCE = 5


class Workspace:
    def __init__(self, root: Path) -> None:
        """Create this process's folder and remove what crashed workers left behind."""
        root.mkdir(parents=True, exist_ok=True)
        for folder in root.glob(f"{_PREFIX}*"):
            if not _is_in_use(folder.name):
                remove_tree(folder)
        self._folder = root / f"{_PREFIX}{os.getpid()}-{int(psutil.Process().create_time())}"
        self._folder.mkdir(exist_ok=True)

    @contextmanager
    def job_folder(self) -> Generator[Path]:
        folder = Path(tempfile.mkdtemp(prefix="job-", dir=self._folder))
        try:
            yield folder
        finally:
            remove_tree(folder)

    def close(self) -> None:
        remove_tree(self._folder)


def remove_tree(folder: Path) -> None:
    for _ in range(_DELETE_ATTEMPTS):
        shutil.rmtree(folder, ignore_errors=True)
        if not folder.exists():
            return
        time.sleep(_DELETE_PAUSE)
    log.warning("could not delete a temporary folder; the next start will try again")


def _is_in_use(name: str) -> bool:
    """Process ids are reused, so the start time has to match as well."""
    try:
        pid, started = map(int, name.removeprefix(_PREFIX).split("-"))
        return abs(psutil.Process(pid).create_time() - started) < _START_TIME_TOLERANCE
    except (ValueError, psutil.NoSuchProcess):
        return False
    except psutil.AccessDenied:
        return True
