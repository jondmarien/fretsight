from __future__ import annotations

import pytest

from fretsight_worker.models.device import pick_device, placed_on, run_on_device
from fretsight_worker.types import JobCancelled, StageError


def test_a_working_device_is_used_once() -> None:
    calls: list[str] = []
    assert run_on_device("cuda", lambda device: calls.append(device) or 7, task="T") == (7, "cuda")
    assert calls == ["cuda"]


@pytest.mark.parametrize(
    "error",
    [
        RuntimeError("CUDA out of memory"),
        RuntimeError("no kernel image is available for execution on the device"),
        NotImplementedError("not implemented for the MPS device"),
        MemoryError(),
    ],
)
def test_any_device_failure_is_retried_on_the_cpu(error: Exception) -> None:
    def work(device: str) -> str:
        if device != "cpu":
            raise error
        return "done"

    assert run_on_device("mps", work, task="T") == ("done", "cpu")


@pytest.mark.parametrize(
    ("error", "text"),
    [
        (MemoryError(), "ran out of memory"),
        (RuntimeError("DefaultCPUAllocator: not enough memory: you tried"), "ran out of memory"),
        (RuntimeError("DefaultCPUAllocator: can't allocate memory"), "ran out of memory"),
        (RuntimeError("shape mismatch at /home/someone/file.py"), "failed for this recording"),
    ],
)
def test_a_cpu_failure_is_safe_to_show(error: Exception, text: str) -> None:
    def work(_: str) -> None:
        raise error

    with pytest.raises(StageError) as caught:
        run_on_device("cuda", work, task="Finding the beat")
    assert caught.value.code == "analysis_failed"
    assert text in caught.value.message
    assert "/home" not in caught.value.message


@pytest.mark.parametrize("error", [JobCancelled(), StageError("no_audio", "Empty"), ValueError()])
def test_other_errors_are_not_retried(error: Exception) -> None:
    calls: list[str] = []

    def work(device: str) -> None:
        calls.append(device)
        raise error

    with pytest.raises(type(error)):
        run_on_device("cuda", work, task="T")
    assert calls == ["cuda"]


def test_a_model_returns_to_the_cpu_even_after_a_failure() -> None:
    class Model:
        def __init__(self) -> None:
            self.places: list[str] = []

        def move_to(self, device: str) -> None:
            self.places.append(device)

    model = Model()
    with pytest.raises(RuntimeError), placed_on(model, "cuda"):
        raise RuntimeError
    assert model.places == ["cuda", "cpu"]


def test_cpu_needs_no_torch_and_nonsense_is_refused() -> None:
    assert pick_device("cpu") == "cpu"
    with pytest.raises(ValueError, match="Unknown device"):
        pick_device("tpu")
