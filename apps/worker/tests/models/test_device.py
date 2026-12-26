from __future__ import annotations

import sys
from types import SimpleNamespace

import pytest

from fretsight_worker.models.device import (
    half_precision,
    pick_device,
    placed_on,
    run_model,
    run_on_device,
)
from fretsight_worker.models.loading import Lazy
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


def fake_torch(monkeypatch: pytest.MonkeyPatch, *, cuda: bool, mps: bool) -> None:
    torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: cuda),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: mps)),
    )
    monkeypatch.setitem(sys.modules, "torch", torch)


@pytest.mark.parametrize(
    ("cuda", "mps", "best"),
    [(True, True, "cuda"), (True, False, "cuda"), (False, True, "mps"), (False, False, "cpu")],
)
def test_the_best_device_is_picked(monkeypatch, cuda: bool, mps: bool, best: str) -> None:
    fake_torch(monkeypatch, cuda=cuda, mps=mps)
    assert pick_device() == best
    assert pick_device("cpu") == "cpu"


def test_a_device_that_is_not_there_is_refused(monkeypatch) -> None:
    fake_torch(monkeypatch, cuda=False, mps=True)
    assert pick_device("mps") == "mps"
    with pytest.raises(ValueError, match="'cuda' was requested"):
        pick_device("cuda")


class BrokenTorch:
    """An import hook: PyTorch is installed but one of its libraries is not."""

    def __init__(self, error: Exception) -> None:
        self._error = error

    def find_spec(self, name: str, *_: object) -> None:
        if name == "torch":
            raise self._error


@pytest.mark.parametrize("error", [OSError("c10.dll not found"), ImportError("libgomp.so.1")])
def test_a_broken_pytorch_is_explained_at_the_start(monkeypatch, error: Exception) -> None:
    monkeypatch.delitem(sys.modules, "torch", raising=False)
    monkeypatch.setattr(sys, "meta_path", [BrokenTorch(error), *sys.meta_path])
    with pytest.raises(ValueError, match="installed but does not start"):
        pick_device()


def test_a_missing_pytorch_stays_a_missing_package(monkeypatch) -> None:
    monkeypatch.setitem(sys.modules, "torch", None)
    with pytest.raises(ModuleNotFoundError):
        pick_device()


class StuckOnGpu:
    """After a hard CUDA error every later CUDA call fails, also the one that copies weights back"""

    def __init__(self) -> None:
        self.device = "cpu"

    def move_to(self, device: str) -> None:
        if self.device == "cuda":
            raise RuntimeError("CUDA error: device-side assert triggered")
        self.device = device

    def run(self) -> str:
        if self.device == "cuda":
            raise RuntimeError("CUDA error: device-side assert triggered")
        return "done"


def test_a_model_stuck_on_a_broken_gpu_does_not_spoil_the_cpu() -> None:
    model = Lazy(StuckOnGpu, "the model")
    for _ in range(2):
        assert run_model(model, "cuda", StuckOnGpu.run, task="T") == ("done", "cpu")


def test_a_model_is_kept_between_songs() -> None:
    loads: list[StuckOnGpu] = []
    model = Lazy(lambda: loads.append(StuckOnGpu()) or loads[-1], "the model")
    for _ in range(2):
        run_model(model, "cpu", StuckOnGpu.run, task="T")
    assert len(loads) == 1


@pytest.mark.parametrize(
    ("device", "abilities", "expected"),
    [
        ("cpu", {"amx_bf16": True}, True),
        ("cpu", {"amx_bf16": False, "avx512_bf16": True}, False),
        ("cpu", {}, False),  # ARM names other abilities
        ("cuda", {"amx_bf16": True}, False),
    ],
)
def test_half_precision_is_only_for_processors_made_for_it(
    monkeypatch, device: str, abilities: dict[str, bool], expected: bool
) -> None:
    torch = SimpleNamespace(
        bfloat16="bfloat16",
        cpu=SimpleNamespace(get_capabilities=lambda: abilities),
        autocast=lambda *place, enabled: (*place, enabled),
    )
    monkeypatch.setitem(sys.modules, "torch", torch)
    assert half_precision(device) == ("cpu", "bfloat16", expected)
