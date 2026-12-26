from __future__ import annotations

import subprocess
import sys
from types import SimpleNamespace

import pytest

from fretsight_worker.models import device as device_module
from fretsight_worker.models.device import (
    describe_device,
    device_label,
    half_precision,
    pick_device,
    placed_on,
    run_model,
    run_on_device,
    working_device,
)
from fretsight_worker.models.loading import Lazy
from fretsight_worker.process import Completed, ProcessTimeout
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


def fake_torch(
    monkeypatch: pytest.MonkeyPatch,
    *found: str,
    build: str = "cuda",
    name: str = "Test card",
) -> list[str]:
    """PyTorch built for `build`, which finds the devices in `found`. Returns the caches emptied."""
    emptied: list[str] = []

    def part(device: str) -> SimpleNamespace:
        return SimpleNamespace(
            is_available=lambda: device in found,
            get_device_name=lambda: name,
            empty_cache=lambda: emptied.append(device),
        )

    torch = SimpleNamespace(
        **{device: part(device) for device in ("cuda", "xpu", "mps")},
        backends=SimpleNamespace(mps=part("mps")),
        version=SimpleNamespace(**{kind: kind == build or None for kind in ("cuda", "hip", "xpu")}),
    )
    monkeypatch.setitem(sys.modules, "torch", torch)
    return emptied


@pytest.mark.parametrize(
    ("found", "best"),
    [
        (("cuda", "xpu", "mps"), "cuda"),
        (("cuda",), "cuda"),
        (("xpu",), "xpu"),
        (("mps",), "mps"),
        ((), "cpu"),
    ],
)
def test_the_best_device_is_picked(monkeypatch, found: tuple[str, ...], best: str) -> None:
    fake_torch(monkeypatch, *found)
    assert pick_device() == best
    assert pick_device("cpu") == "cpu"


@pytest.mark.parametrize("device", ["cuda", "rocm", "xpu"])
def test_a_device_that_is_not_there_is_refused(monkeypatch, device: str) -> None:
    fake_torch(monkeypatch, "mps")
    assert pick_device("mps") == "mps"
    with pytest.raises(ValueError, match=f"'{device}' was requested"):
        pick_device(device)


def test_a_card_from_amd_is_cuda_to_pytorch_and_rocm_to_people(monkeypatch) -> None:
    fake_torch(monkeypatch, "cuda", build="hip", name="AMD Radeon RX 7900 XTX")
    assert pick_device() == pick_device("rocm") == pick_device("cuda") == "cuda"
    assert device_label("cuda") == "rocm"
    assert describe_device("cuda") == "rocm (AMD Radeon RX 7900 XTX)"


def test_a_card_from_nvidia_is_not_taken_for_one_from_amd(monkeypatch) -> None:
    fake_torch(monkeypatch, "cuda", name="NVIDIA GeForce RTX 3080")
    assert describe_device("cuda") == "cuda (NVIDIA GeForce RTX 3080)"
    with pytest.raises(ValueError, match="'rocm' was requested"):
        pick_device("rocm")


def test_a_card_from_intel_is_named(monkeypatch) -> None:
    fake_torch(monkeypatch, "xpu", build="xpu", name="Intel(R) Arc(TM) B580 Graphics")
    assert describe_device("xpu") == "xpu (Intel(R) Arc(TM) B580 Graphics)"


@pytest.mark.parametrize(("build", "maker"), [("cuda", "NVIDIA"), ("hip", "AMD"), ("xpu", "Intel")])
def test_a_build_without_its_card_says_so(monkeypatch, caplog, build: str, maker: str) -> None:
    fake_torch(monkeypatch, build=build)
    assert pick_device() == "cpu"
    assert f"for cards from {maker}, but finds none" in caplog.text


def test_the_processor_build_has_nothing_to_say(monkeypatch, caplog) -> None:
    fake_torch(monkeypatch, build="none")
    assert pick_device() == "cpu"
    assert not caplog.text


@pytest.mark.parametrize("device", ["cuda", "xpu", "mps"])
def test_a_failure_gives_its_memory_back(monkeypatch, caplog, device: str) -> None:
    emptied = fake_torch(monkeypatch, device, build="hip" if device == "cuda" else device)

    def work(place: str) -> str:
        if place != "cpu":
            raise RuntimeError
        return "done"

    assert run_on_device(device, work, task="T") == ("done", "cpu")
    assert emptied == [device]
    assert f"T failed on {'rocm' if device == 'cuda' else device}" in caplog.text


def test_a_device_that_calculates_well_is_kept(monkeypatch) -> None:
    asked: list[str] = []
    monkeypatch.setattr(device_module, "calculate", asked.append)
    monkeypatch.setattr(device_module, "run", lambda *_, **__: Completed(0, "", ""))
    fake_torch(monkeypatch, "cuda", "xpu", "mps")
    for device in ("cuda", "xpu", "mps", "cpu"):
        assert working_device(device) == device
    assert asked == ["cuda", "mps"]


def test_a_device_that_calculates_badly_is_replaced_by_the_processor(monkeypatch, caplog) -> None:
    def broken(_: str) -> None:
        raise RuntimeError("no kernel image is available")

    monkeypatch.setattr(device_module, "calculate", broken)
    fake_torch(monkeypatch, "cuda")
    assert working_device("cuda") == "cpu"
    assert "cuda (Test card) does not work here (no kernel image is available)" in caplog.text
    assert "run on the processor" in caplog.text


@pytest.mark.parametrize(("device", "build"), [("xpu", "xpu"), ("cuda", "hip")])
@pytest.mark.parametrize(
    ("end", "reason"),
    [
        (Completed(1, "", "Traceback\nRuntimeError: HIP error: invalid device function\n"), "HIP"),
        (Completed(-6, "", ""), "it stopped with code -6"),
        (ProcessTimeout("python took more than 90 s"), "took more than 90 s"),
        (OSError("no more processes"), "no more processes"),
    ],
)
def test_a_card_that_takes_its_process_down_does_not_take_the_worker(  # noqa: PLR0917
    monkeypatch, caplog, device: str, build: str, end: Completed | Exception, reason: str
) -> None:
    def run(command: list[str], **_: object) -> Completed:
        assert command[-1] == device
        if isinstance(end, Exception):
            raise end
        return end

    monkeypatch.setattr(device_module, "run", run)
    fake_torch(monkeypatch, device, build=build)
    assert working_device(device) == "cpu"
    assert reason in caplog.text


def test_the_calculation_runs_as_a_program_of_its_own() -> None:
    pytest.importorskip("torch")
    command = [sys.executable, "-m", "fretsight_worker.models.device"]
    good, bad = (
        subprocess.run([*command, device], capture_output=True, text=True, check=False)  # noqa: S603
        for device in ("cpu", "xpu")
    )
    assert (good.returncode, good.stderr) == (0, "")
    assert bad.returncode == 1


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
