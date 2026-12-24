"""Choosing a device, and surviving one that turns out not to work."""

# ruff: noqa: PLC0415 - torch takes seconds to import and is absent in fixture mode

from __future__ import annotations

import gc
import logging
from collections.abc import Callable, Generator
from contextlib import contextmanager
from typing import Protocol

from fretsight_worker.types import StageError

logger = logging.getLogger(__name__)

DEVICES = ("cuda", "mps", "cpu")
_CPU_MEMORY_MESSAGES = ("not enough memory", "can't allocate memory", "bad allocation")


class Movable(Protocol):
    def move_to(self, device: str) -> None: ...


@contextmanager
def placed_on(model: Movable, device: str) -> Generator[None]:
    """Keep the model on the device only while it runs, so GPU memory is free for the next stage."""
    try:
        model.move_to(device)
        yield
    finally:
        model.move_to("cpu")


def pick_device(preference: str = "auto") -> str:
    """The best available device, or the preferred one. Raises ValueError if that one is missing."""
    if preference not in ("auto", *DEVICES):
        raise ValueError(f"Unknown device {preference!r}. Use auto, cuda, mps or cpu.")
    if preference == "cpu":
        return "cpu"
    import torch

    available = {"cuda": torch.cuda.is_available(), "mps": torch.backends.mps.is_available()}
    if preference != "auto":
        if not available[preference]:
            raise ValueError(f"Device {preference!r} was requested but PyTorch cannot use it.")
        return preference
    return next((device for device, usable in available.items() if usable), "cpu")


def run_on_device[T](device: str, work: Callable[[str], T], *, task: str) -> tuple[T, str]:
    """Run `work(device)`, once more on the CPU if the accelerator fails.

    Returns the result and the device that produced it. Out of memory, a missing Metal operation and
    a GPU that is too old for the installed CUDA build all surface as RuntimeError, and the CPU is
    the answer to each, so they are not told apart.
    """
    if device != "cpu":
        try:
            return work(device), device
        except (RuntimeError, MemoryError) as error:
            logger.warning(
                "%s failed on %s (%s). Retrying on the CPU.", task, device, type(error).__name__
            )
        # Outside the except block: the traceback would keep the failed tensors alive.
        _release_memory(device)
    try:
        return work("cpu"), "cpu"
    except (RuntimeError, MemoryError) as error:
        logger.exception("%s failed on the CPU", task)
        if _is_out_of_memory(error):
            message = f"{task} ran out of memory. Try a shorter song or close other programs."
        else:
            message = f"{task} failed for this recording."
        raise StageError("analysis_failed", message) from error


def _is_out_of_memory(error: Exception) -> bool:
    text = str(error).lower()
    return isinstance(error, MemoryError) or any(part in text for part in _CPU_MEMORY_MESSAGES)


def _release_memory(device: str) -> None:
    gc.collect()
    try:
        import torch

        (torch.cuda if device == "cuda" else torch.mps).empty_cache()
    except (ImportError, RuntimeError) as error:
        logger.debug("Could not empty the %s cache (%s)", device, type(error).__name__)
