"""Shared handling for installing, downloading and opening model weights."""

from __future__ import annotations

import errno
import logging
from collections.abc import Callable, Generator
from contextlib import contextmanager
from importlib import import_module, metadata
from types import ModuleType

from fretsight_worker.types import JobCancelled, StageError

logger = logging.getLogger(__name__)

_CPU_MEMORY_MESSAGES = ("not enough memory", "can't allocate memory", "bad allocation")


class DownloadFailed(Exception):
    """The weights could not be fetched. The cause is attached."""


def package_version(package: str) -> str:
    try:
        return metadata.version(package)
    except metadata.PackageNotFoundError:
        return "not installed"


def is_out_of_memory(error: BaseException) -> bool:
    text = str(error).lower()
    return isinstance(error, MemoryError) or any(part in text for part in _CPU_MEMORY_MESSAGES)


@contextmanager
def downloading() -> Generator[None]:
    """Put this around the network part of a loader, so `loading` can tell it from the rest."""
    try:
        yield
    except (JobCancelled, ImportError):
        raise
    except Exception as error:
        # Download libraries raise their own unrelated types, so there is no narrower base class.
        raise DownloadFailed(type(error).__name__) from error


@contextmanager
def loading(model: str) -> Generator[None]:
    """Turn anything that goes wrong while loading `model` into a message for the user.

    Only a failed download is worth another try: the same installation fails the same way again.
    """
    try:
        yield
    except (StageError, JobCancelled):
        raise
    except Exception as error:
        logger.exception("Could not load %s", model)
        retryable = isinstance(error, DownloadFailed) and not _is_disk_full(error.__cause__)
        raise StageError("analysis_failed", _explain(error, model), retryable=retryable) from error


def _explain(error: Exception, model: str) -> str:
    if isinstance(error, DownloadFailed):
        if _is_disk_full(error.__cause__):
            return f"There is not enough disk space on the worker to download {model}."
        return f"The worker could not download {model}. Check its internet connection."
    if isinstance(error, ModuleNotFoundError):
        return f"The worker cannot load {model}. Install its model packages."
    if is_out_of_memory(error):
        return f"The worker ran out of memory while loading {model}. Close other programs."
    if is_broken_library(error):
        return (
            f"The packages for {model} are installed but do not start, often because a system "
            "library is missing. The worker's log names it."
        )
    return f"The worker could not open {model}. The worker's log says why."


def _is_disk_full(error: BaseException | None) -> bool:
    return isinstance(error, OSError) and error.errno == errno.ENOSPC


def is_broken_library(error: BaseException) -> bool:
    """Python reports these as ImportError, and packages that use ctypes or cffi as OSError."""
    if isinstance(error, ImportError):
        return True
    # A failed dlopen has no errno. Windows sets one, but always with a WinError about modules:
    # not found, procedure missing, wrong architecture, DLL start-up failed.
    return isinstance(error, OSError) and (
        error.errno is None or getattr(error, "winerror", None) in {126, 127, 193, 1114}
    )


def import_librosa() -> ModuleType:
    """librosa loads its parts on first use. Load them now, so a broken one is a loading error."""
    librosa = import_module("librosa")
    for part in ("beat", "core", "feature", "onset"):
        import_module(f"librosa.{part}")
    return librosa


class Lazy[T]:
    """Loads on first use and keeps the result for the next song."""

    def __init__(self, load: Callable[[], T], description: str) -> None:
        self._load = load
        self._description = description
        self._value: T | None = None

    def get(self) -> T:
        if self._value is None:
            with loading(self._description):
                self._value = self._load()
        return self._value

    def forget(self) -> None:
        """Load a fresh copy next time."""
        self._value = None
