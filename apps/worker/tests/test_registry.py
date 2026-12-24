import subprocess
import sys

import pytest
from pydantic import SecretStr

from fretsight_worker import registry
from fretsight_worker.settings import Settings, SettingsError


def settings(**changes: object) -> Settings:
    return Settings.model_validate({"worker_token": "t" * 32, "device": "cpu"} | changes)


def test_builds_the_defaults() -> None:
    stages = registry.build_stages(settings())
    names = [stages.separator.name, stages.beats.name, stages.chords.name, stages.notes.name]
    assert names == ["demucs-htdemucs_6s", "beat-this-final0", "lv-chordia", "basic-pitch-onnx"]
    assert stages.reviewer is None
    assert stages.device == "cpu"


def test_builds_every_alternative() -> None:
    stages = registry.build_stages(
        settings(
            separator="modal",
            beat_tracker="librosa",
            chord_detector="template",
            reviewer="astra",
            openai_api_key=SecretStr("not-a-real-key"),
        )
    )
    names = [stages.separator.name, stages.beats.name, stages.chords.name]
    assert names == ["modal-htdemucs_6s", "librosa-beats", "chroma-templates"]
    assert stages.reviewer is not None
    assert registry.build_stages(settings(separator="none")).separator.name == "none"


def test_astra_needs_a_key() -> None:
    with pytest.raises(SettingsError, match="OPENAI_API_KEY"):
        registry.build_stages(settings(reviewer="astra", openai_api_key=None))


def test_missing_model_packages_are_explained(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "torch", None)  # makes `import torch` fail
    with pytest.raises(SettingsError, match="PIPELINE=fixture"):
        registry.build_stages(settings(device="auto"))
    light = settings(
        device="auto", separator="none", beat_tracker="librosa", chord_detector="template"
    )
    assert registry.build_stages(light).device == "cpu"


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
