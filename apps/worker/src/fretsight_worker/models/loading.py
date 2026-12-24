"""Shared handling for installing, downloading and opening model weights."""

from __future__ import annotations

import logging
from collections.abc import Callable, Generator
from contextlib import contextmanager
from importlib import metadata

from fretsight_worker.types import JobCancelled, StageError

logger = logging.getLogger(__name__)


def package_version(package: str) -> str:
    try:
        return metadata.version(package)
    except metadata.PackageNotFoundError:
        return "not installed"


@contextmanager
def loading(model: str) -> Generator[None]:
    """Turn anything that goes wrong while loading `model` into a message for the user."""
    try:
        yield
    except (StageError, JobCancelled):
        raise
    except ImportError as error:
        logger.exception("Could not import %s", model)
        raise StageError(
            "analysis_failed", f"The worker cannot load {model}. Install its model packages."
        ) from error
    except Exception as error:
        # Download libraries raise their own unrelated types, so there is no narrower base class.
        logger.exception("Could not load %s", model)
        raise StageError(
            "analysis_failed",
            f"The worker could not download or open {model}. Check its internet connection.",
            retryable=True,
        ) from error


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
