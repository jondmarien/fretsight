"""Small synthesized instruments for fixture mode. Mono float32 at `SAMPLE_RATE`, numpy only."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from numpy.typing import NDArray

from fretsight_worker.types import SAMPLE_RATE

Samples = NDArray[np.float32]

STRING_SECONDS = 3.0
_PICK_POSITION = 0.18
"""Where along the string it is plucked. Thins the harmonics the way a real pick does."""


def frequency(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


@lru_cache(maxsize=128)
def plucked_string(midi: int) -> Samples:
    """Karplus-Strong. Computed one period at a time, which is what makes it fast in numpy."""
    period = round(SAMPLE_RATE / frequency(midi) - 0.5)
    noise = np.random.default_rng(midi).uniform(-1, 1, period + 1)
    for _ in range(24):  # a soft fingertip instead of a hard pick
        noise = (noise + np.roll(noise, 1)) / 2
    noise -= np.roll(noise, max(1, round(period * _PICK_POSITION)))
    noise -= noise.mean()

    length = round(STRING_SECONDS * SAMPLE_RATE)
    string = np.zeros(period + 1 + length + period)
    string[: period + 1] = noise
    # Lose the same share per second at every pitch; the averaging already damps high notes more.
    decay = 0.35 ** (1 / frequency(midi))
    for start in range(period + 1, length + period + 1, period):
        previous = string[start - period - 1 : start]
        string[start : start + period] = decay * 0.5 * (previous[1:] + previous[:-1])

    # The loop can only be a whole number of samples long, so resample to the exact pitch.
    actual = SAMPLE_RATE / (period + 0.5)
    positions = np.arange(length) * (frequency(midi) / actual)
    tone = np.interp(positions, np.arange(string.size), string)
    tone *= np.linspace(1, 0, length) ** 0.5
    attack = round(0.002 * SAMPLE_RATE)
    tone[:attack] *= np.linspace(0, 1, attack)
    return _frozen(tone / np.abs(tone).max())


def bass(midi: int, seconds: float) -> Samples:
    time = _time(seconds)
    phase = 2 * np.pi * frequency(midi) * time
    tone = np.sin(phase) + 0.35 * np.sin(2 * phase) * np.exp(-5 * time) + 0.1 * np.sin(3 * phase)
    return (tone * np.exp(-1.2 * time) * _edges(time.size, 0.008, 0.06) / 1.4).astype(np.float32)


def hum(midi: int, seconds: float) -> Samples:
    """A soft sung "ooh": few harmonics, a slow start and a little vibrato."""
    time = _time(seconds)
    vibrato = 0.004 * np.minimum(time / 0.6, 1) * np.sin(2 * np.pi * 5.2 * time)
    phase = 2 * np.pi * np.cumsum(frequency(midi) * (1 + vibrato)) / SAMPLE_RATE
    tone = np.sin(phase) + 0.22 * np.sin(2 * phase) + 0.06 * np.sin(3 * phase)
    return (tone * _edges(time.size, 0.12, 0.25) / 1.3).astype(np.float32)


@lru_cache(maxsize=1)
def kick() -> Samples:
    time = _time(0.3)
    phase = 2 * np.pi * np.cumsum(48 + 70 * np.exp(-32 * time)) / SAMPLE_RATE
    return _frozen(np.sin(phase) * np.exp(-13 * time) * _edges(time.size, 0.002, 0.05))


@lru_cache(maxsize=1)
def brush() -> Samples:
    """A brushed snare."""
    time = _time(0.25)
    noise = np.random.default_rng(1).normal(0, 1, time.size)
    noise = np.convolve(noise, np.ones(4) / 4, mode="same")
    tone = 0.3 * noise + 0.35 * np.sin(2 * np.pi * 185 * time) * np.exp(-28 * time)
    return _frozen(tone * np.exp(-17 * time) * _edges(time.size, 0.004, 0.05))


@lru_cache(maxsize=1)
def shaker() -> Samples:
    time = _time(0.08)
    noise = np.diff(np.random.default_rng(2).normal(0, 1, time.size + 1))
    return _frozen(0.25 * noise * np.exp(-55 * time) * _edges(time.size, 0.008, 0.02))


def _time(seconds: float) -> NDArray[np.float64]:
    return np.arange(max(1, round(seconds * SAMPLE_RATE))) / SAMPLE_RATE


def _edges(size: int, attack: float, release: float) -> NDArray[np.float64]:
    """Fade in and out, so that no note starts or ends with a click."""
    index = np.arange(size)
    rise = (index + 1) / (attack * SAMPLE_RATE)
    fall = (size - index) / (release * SAMPLE_RATE)
    return np.minimum(1, np.minimum(rise, fall))


def _frozen(samples: NDArray[np.float64]) -> Samples:
    """Cached arrays are shared between songs, so nobody may write to them."""
    result = samples.astype(np.float32)
    result.flags.writeable = False
    return result
