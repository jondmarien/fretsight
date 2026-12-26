from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

from fretsight_worker.settings import Settings

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "benchmark.py"


@pytest.mark.parametrize(
    ("chosen", "timed"), [("modal", "demucs"), ("demucs", "demucs"), ("none", "none")]
)
def test_a_benchmark_never_sends_the_song_away(monkeypatch, chosen: str, timed: str) -> None:
    monkeypatch.setenv("SEPARATOR", chosen)
    spec = importlib.util.spec_from_file_location("benchmark", SCRIPT)
    assert spec
    assert spec.loader
    benchmark = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(benchmark)
    settings = benchmark.local_settings("cpu")
    assert isinstance(settings, Settings)
    assert settings.separator == timed
