"""Turns stage names from the settings into objects. The only module that knows every adapter.

Adapters import their heavy packages on first use, so building them is cheap and a missing package
shows up as a clear message on the song instead of stopping the worker.
"""

from __future__ import annotations

import logging
from importlib import import_module
from typing import Any

from fretsight_worker.settings import Settings, SettingsError
from fretsight_worker.types import (
    BeatTracker,
    ChordDetector,
    NoteTranscriber,
    Separator,
    Stages,
)

log = logging.getLogger(__name__)

_NEEDS_TORCH = {"demucs", "beat_this", "lv_chordia", "guitar_gaps"}


def build_stages(settings: Settings) -> Stages:
    device = _pick_device(settings)
    return Stages(
        separator=_separator(settings.separator, device),
        beats=_beats(settings.beat_tracker, device),
        chords=_chords(settings.chord_detector, device),
        notes=_notes(settings.note_transcriber, device),
        device=device,
    )


def _pick_device(settings: Settings) -> str:
    chosen = {
        settings.separator,
        settings.beat_tracker,
        settings.chord_detector,
        settings.note_transcriber,
    }
    if not chosen & _NEEDS_TORCH:
        return "cpu"
    try:
        device = _adapter("device", "pick_device")(settings.device)
    except ValueError as error:
        raise SettingsError(str(error)) from error
    except ModuleNotFoundError as error:
        raise SettingsError(
            "The model packages are not installed. Run `uv sync --extra cpu` (or `--extra cuda`), "
            "or set PIPELINE=fixture to try Plucksight without them"
        ) from error
    log.info("models run on %s", _adapter("device", "describe_device")(device))
    return device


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


def _notes(name: str, device: str) -> NoteTranscriber:
    if name == "basic_pitch":
        return _adapter("basic_pitch", "BasicPitchTranscriber")()
    return _adapter("guitar_gaps", "GuitarGapsTranscriber")(device)


def _adapter(module: str, name: str) -> Any:
    return getattr(import_module(f"fretsight_worker.models.{module}"), name)
