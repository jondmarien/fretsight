"""The tunings we suggest. Ids and pitches match `TUNING_PRESETS` in packages/score."""

from __future__ import annotations

from fretsight_worker.contracts import Tuning

MAX_FRET = 24
"""Highest fret counted from the nut, so the capo uses some of them up."""


def _preset(preset_id: str, name: str, *strings: int) -> Tuning:
    return Tuning(id=preset_id, name=name, strings=list(strings))


STANDARD = _preset("standard", "Standard", 64, 59, 55, 50, 45, 40)
PRESETS: tuple[Tuning, ...] = (
    STANDARD,
    _preset("half-step-down", "Half step down", 63, 58, 54, 49, 44, 39),
    _preset("full-step-down", "Full step down", 62, 57, 53, 48, 43, 38),
    _preset("drop-d", "Drop D", 64, 59, 55, 50, 45, 38),
    _preset("drop-c", "Drop C", 62, 57, 53, 48, 43, 36),
    _preset("dadgad", "DADGAD", 62, 57, 55, 50, 45, 38),
    _preset("open-g", "Open G", 62, 59, 55, 50, 43, 38),
    _preset("open-d", "Open D", 62, 57, 54, 50, 45, 38),
    _preset("open-e", "Open E", 64, 59, 56, 52, 47, 40),
    _preset("open-c", "Open C", 64, 60, 55, 48, 43, 36),
)


def shape_offset(tuning: Tuning) -> int:
    """How far the whole guitar is from a tuning whose chord shapes players already know.

    Half a step down keeps every standard shape, so a sounding Eb is still "the E shape".
    Drop C is drop D a whole step down. Other tunings have no such relation: 0.
    """
    for base in PRESETS:
        if base.id not in ("standard", "drop-d"):
            continue
        offsets = {a - b for a, b in zip(tuning.strings, base.strings, strict=True)}
        if len(offsets) == 1:
            return offsets.pop()
    return 0
