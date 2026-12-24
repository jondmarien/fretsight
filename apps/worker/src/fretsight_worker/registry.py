"""Turns stage names from the settings into objects. The only module that knows every adapter.

Adapters import their heavy packages on first use, so building them is cheap and a missing package
shows up as a clear message on the song instead of stopping the worker.
"""

from __future__ import annotations

from importlib import import_module
from typing import Any

from fretsight_worker.settings import Settings, SettingsError
from fretsight_worker.types import BeatTracker, ChordDetector, Reviewer, Separator, Stages

_NEEDS_TORCH = {"demucs", "beat_this", "lv_chordia"}


def build_stages(settings: Settings) -> Stages:
    device = _pick_device(settings)
    return Stages(
        separator=_separator(settings.separator, device),
        beats=_beats(settings.beat_tracker, device),
        chords=_chords(settings.chord_detector, device),
        notes=_adapter("basic_pitch", "BasicPitchTranscriber")(),
        reviewer=_reviewer(settings),
        device=device,
    )


def _pick_device(settings: Settings) -> str:
    chosen = {settings.separator, settings.beat_tracker, settings.chord_detector}
    if not chosen & _NEEDS_TORCH:
        return "cpu"
    try:
        return _adapter("device", "pick_device")(settings.device)
    except ValueError as error:
        raise SettingsError(f"DEVICE: {error}") from error
    except ImportError as error:
        raise SettingsError(
            "The model packages are not installed. Run `uv sync --extra cpu` (or `--extra cuda`), "
            "or set PIPELINE=fixture to try Fretsight without them"
        ) from error


def _separator(name: str, device: str) -> Separator:
    if name == "none":
        return _adapter("no_separation", "NoSeparation")()
    local = _adapter("demucs", "DemucsSeparator")(device)
    return _adapter("modal_separator", "ModalSeparator")(local) if name == "modal" else local


def _beats(name: str, device: str) -> BeatTracker:
    if name == "librosa":
        return _adapter("librosa_beats", "LibrosaBeatTracker")()
    return _adapter("beat_this", "BeatThisTracker")(device)


def _chords(name: str, device: str) -> ChordDetector:
    if name == "template":
        return _adapter("template_chords", "TemplateChordDetector")()
    return _adapter("lv_chordia", "LvChordiaDetector")(device)


def _reviewer(settings: Settings) -> Reviewer | None:
    if settings.reviewer == "none":
        return None
    if not settings.openai_api_key:
        raise SettingsError("OPENAI_API_KEY: required when REVIEWER=astra")
    return _adapter("astra", "AstraReviewer")(settings.openai_api_key.get_secret_value())


def _adapter(module: str, name: str) -> Any:
    return getattr(import_module(f"fretsight_worker.models.{module}"), name)
