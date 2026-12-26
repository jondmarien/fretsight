"""Choosing a device, and surviving one that turns out not to work."""

# ruff: noqa: PLC0415 - torch takes seconds to import and is absent in fixture mode

from __future__ import annotations

import gc
import logging
from collections.abc import Callable, Generator
from contextlib import AbstractContextManager, contextmanager
from typing import Any, Protocol

from fretsight_worker.models.loading import Lazy, is_broken_library, is_out_of_memory
from fretsight_worker.types import StageError

logger = logging.getLogger(__name__)

DEVICES = ("cuda", "mps", "cpu")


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
    """The best available device, or the preferred one.

    Raises ValueError, with a text for the person running the worker, if that one is missing or
    PyTorch is installed but broken, and ModuleNotFoundError if it is not installed.
    """
    if preference not in ("auto", *DEVICES):
        raise ValueError(f"Unknown device {preference!r}. Use auto, cuda, mps or cpu.")
    if preference == "cpu":
        return "cpu"
    try:
        import torch
    except (ImportError, OSError) as error:
        if isinstance(error, ModuleNotFoundError) or not is_broken_library(error):
            raise
        # On Windows this is nearly always the missing Visual C++ runtime.
        raise ValueError(
            f"PyTorch is installed but does not start ({error}). On Windows, install the latest "
            "Microsoft Visual C++ Redistributable"
        ) from error

    available = {"cuda": torch.cuda.is_available(), "mps": torch.backends.mps.is_available()}
    if preference != "auto":
        if not available[preference]:
            raise ValueError(f"Device {preference!r} was requested but PyTorch cannot use it.")
        return preference
    return next((device for device, usable in available.items() if usable), "cpu")


def half_precision(device: str) -> AbstractContextManager[Any]:
    """16-bit floats for parts of a model that bear it, on processors with units for them (AMX).

    Those are Intel server processors since 2023. Everywhere else this changes nothing: they can
    calculate with 16 bits too, but not faster.
    """
    import torch

    has_units = device == "cpu" and torch.cpu.get_capabilities().get("amx_bf16", False)
    return torch.autocast("cpu", torch.bfloat16, enabled=bool(has_units))


def describe_device(device: str) -> str:
    """For the log, for example `cuda (NVIDIA GeForce RTX 3080)`."""
    if device != "cuda":
        return device
    import torch

    try:
        return f"cuda ({torch.cuda.get_device_name()})"
    except RuntimeError:  # The driver is there but does not start. `run_on_device` handles that.
        return "cuda"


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
        if is_out_of_memory(error):
            message = f"{task} ran out of memory. Try a shorter song or close other programs."
        else:
            message = f"{task} failed for this recording."
        raise StageError("analysis_failed", message) from error


def run_model[M: Movable, T](
    model: Lazy[M], device: str, work: Callable[[M], T], *, task: str
) -> tuple[T, str]:
    """`run_on_device` for a model that is loaded on first use and moved to the device to run.

    After some GPU errors nothing on the GPU can be read any more, so the model cannot be moved
    back either. The CPU therefore always starts from a fresh copy.
    """

    def attempt(place: str) -> T:
        loaded = model.get()
        try:
            with placed_on(loaded, place):
                return work(loaded)
        except (RuntimeError, MemoryError):
            if place != "cpu":
                model.forget()
            raise

    return run_on_device(device, attempt, task=task)


def _release_memory(device: str) -> None:
    gc.collect()
    try:
        import torch

        (torch.cuda if device == "cuda" else torch.mps).empty_cache()
    except (ImportError, RuntimeError) as error:
        logger.debug("Could not empty the %s cache (%s)", device, type(error).__name__)
