"""Backing tracks are the mix minus a stem: model outputs do not add back up to the mix."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from fretsight_worker.models.pcm import Samples, write_stereo
from fretsight_worker.types import Stems

MIN_GUITAR_SHARE = 0.003
"""Energy compared with the mix, about -25 dB. A stem below this holds leakage, not a guitar."""


def write_stems(mix: Samples, *, guitar: Samples, vocals: Samples, out_dir: Path) -> Stems:
    """Without a guitar the guitar tracks are None, so that notes are taken from the mix instead.

    The model sometimes files a guitar under piano or "other", which leaves its guitar stem empty.
    """
    if not mix.shape == guitar.shape == vocals.shape:
        raise ValueError("Stems must have the same length as the mix")
    out_dir.mkdir(parents=True, exist_ok=True)

    def write(name: str, samples: Samples) -> Path:
        path = out_dir / name
        write_stereo(path, samples)
        return path

    has_guitar = _energy(guitar) >= MIN_GUITAR_SHARE * _energy(mix)
    return Stems(
        instrumental=write("instrumental.wav", mix - vocals),
        guitarless=write("guitarless.wav", mix - guitar) if has_guitar else None,
        guitar=write("guitar.wav", guitar) if has_guitar else None,
    )


def _energy(samples: Samples) -> float:
    return float(np.square(samples).mean())
