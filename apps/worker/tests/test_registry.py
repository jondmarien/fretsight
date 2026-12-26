import subprocess
import sys
from collections.abc import Callable
from types import SimpleNamespace

import pytest

from fretsight_worker import registry
from fretsight_worker.models import device
from fretsight_worker.settings import Settings, SettingsError


def settings(**changes: object) -> Settings:
    return Settings.model_validate({"worker_token": "t" * 32, "device": "cpu"} | changes)


def test_builds_the_defaults() -> None:
    stages = registry.build_stages(settings())
    names = [stages.separator.name, stages.beats.name, stages.chords.name, stages.notes.name]
    assert names == ["demucs-htdemucs_6s", "beat-this-final0", "lv-chordia", "guitar-gaps"]
    assert stages.device == "cpu"


def test_builds_every_alternative() -> None:
    stages = registry.build_stages(
        settings(
            separator="modal",
            beat_tracker="librosa",
            chord_detector="template",
            note_transcriber="basic_pitch",
        )
    )
    names = [stages.separator.name, stages.beats.name, stages.chords.name, stages.notes.name]
    assert names == [
        "modal-htdemucs_6s",
        "librosa-beats",
        "chroma-templates",
        "basic-pitch-onnx",
    ]
    assert registry.build_stages(settings(separator="none")).separator.name == "none"


def fake_torch(monkeypatch: pytest.MonkeyPatch, get_device_name: Callable[[], str]) -> None:
    """With a graphics card that calculates well."""
    cuda = SimpleNamespace(is_available=lambda: True, get_device_name=get_device_name)
    other = SimpleNamespace(is_available=lambda: False)
    torch = SimpleNamespace(
        cuda=cuda,
        xpu=other,
        backends=SimpleNamespace(mps=other),
        version=SimpleNamespace(hip=None),
    )
    monkeypatch.setitem(sys.modules, "torch", torch)
    monkeypatch.setattr(device, "calculate", lambda _: None)


def test_the_log_names_the_graphics_card(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    fake_torch(monkeypatch, lambda: "Test GPU")
    with caplog.at_level("INFO"):
        registry.build_stages(settings(device="auto"))
    assert "models run on cuda (Test GPU)" in caplog.text


def test_a_graphics_card_without_a_name_does_not_stop_the_worker(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken() -> str:
        raise RuntimeError("CUDA driver initialization failed")

    fake_torch(monkeypatch, broken)
    with caplog.at_level("INFO"):
        # The models themselves fall back to the CPU, see run_on_device.
        assert registry.build_stages(settings(device="auto")).device == "cuda"
    assert "models run on cuda" in caplog.text


def test_a_graphics_card_that_does_not_work_is_left_alone(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken(_: str) -> None:
        raise RuntimeError("no kernel image is available")

    fake_torch(monkeypatch, lambda: "Test GPU")
    monkeypatch.setattr(device, "calculate", broken)
    with caplog.at_level("INFO"):
        assert registry.build_stages(settings(device="auto")).device == "cpu"
    assert "cuda (Test GPU) does not work here" in caplog.text
    assert "models run on cpu" in caplog.text


def test_missing_model_packages_are_explained(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "torch", None)  # makes `import torch` fail
    with pytest.raises(SettingsError, match="PIPELINE=fixture"):
        registry.build_stages(settings(device="auto"))
    light = settings(
        device="auto",
        separator="none",
        beat_tracker="librosa",
        chord_detector="template",
        note_transcriber="basic_pitch",
    )
    assert registry.build_stages(light).device == "cpu"


@pytest.mark.parametrize(
    "error",
    [
        ImportError("DLL load failed while importing _C"),
        OSError("[WinError 126] The specified module could not be found"),
    ],
)
def test_a_broken_pytorch_is_not_called_missing(
    monkeypatch: pytest.MonkeyPatch, error: Exception
) -> None:
    class Broken:
        def find_spec(self, name: str, *_: object) -> None:
            if name == "torch":
                raise error

    monkeypatch.delitem(sys.modules, "torch", raising=False)
    monkeypatch.setattr(sys, "meta_path", [Broken(), *sys.meta_path])
    with pytest.raises(SettingsError, match="installed but does not start") as caught:
        registry.build_stages(settings(device="auto"))
    assert "not installed" not in str(caught.value)


def test_nothing_heavy_is_imported_up_front() -> None:
    code = (
        "import sys; from fretsight_worker.main import main; "
        "from fretsight_worker.registry import build_stages; "
        "from fretsight_worker.settings import Settings; "
        "build_stages(Settings(worker_token='t' * 32, device='cpu')); "
        "heavy = {'torch', 'demucs', 'librosa', 'onnxruntime', 'modal', 'openai'}; "
        "sys.exit(', '.join(heavy & set(sys.modules)) or 0)"
    )
    result = subprocess.run(  # noqa: S603
        [sys.executable, "-c", code], capture_output=True, text=True, check=False
    )
    assert result.returncode == 0, result.stderr
