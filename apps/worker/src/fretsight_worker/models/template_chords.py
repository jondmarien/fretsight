"""Chord detection by matching chroma against chord templates. Small, simple and less accurate."""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

from fretsight_worker.models.chord_labels import NO_CHORD, frames_to_chords
from fretsight_worker.models.device import run_on_device
from fretsight_worker.models.loading import loading, package_version
from fretsight_worker.types import Audio, RawChord, Report, Stems

SAMPLE_RATE = 22_050
HOP = 2048
FRAME_MS = HOP / SAMPLE_RATE * 1000

ROOTS = ("C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
SHAPES = {"": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10), "m7": (0, 3, 7, 10)}
SHARPNESS = 12.0
"""How strongly a better match is preferred."""
CHANGE_PENALTY = 4.0
"""Cost of changing chord between two frames, in the same units as the sharpened match."""
SILENCE = 0.02
"""Frames below this share of the loudest one have no chord."""


class TemplateChordDetector:
    name = "chroma-templates"
    device_used = "cpu"

    def __init__(self) -> None:
        self.version = package_version("librosa")

    def detect(self, audio: Audio, stems: Stems, report: Report) -> list[RawChord]:
        report(0.0)
        # Drums and vocals blur the chroma, so prefer the isolated guitar when there is one.
        source = stems.guitar or audio.path
        with loading("the chord detector"):
            import librosa

        def work(_: str) -> tuple[NDArray[np.floating], NDArray[np.floating]]:
            samples, _rate = librosa.load(str(source), sr=SAMPLE_RATE, mono=True)
            report(0.2)
            chroma = librosa.feature.chroma_cqt(
                y=samples, sr=SAMPLE_RATE, hop_length=HOP, norm=None
            )
            level = librosa.feature.rms(y=samples, frame_length=2 * HOP, hop_length=HOP)[0]
            return chroma, level

        (chroma, level), _device = run_on_device("cpu", work, task="Finding the chords")
        report(0.9)
        labels, confidence = match_templates(chroma, level)
        report(1.0)
        return frames_to_chords(labels, confidence, FRAME_MS, audio.duration_ms)


def match_templates(
    chroma: NDArray[np.floating], level: NDArray[np.floating]
) -> tuple[list[str], list[float]]:
    """`chroma` is (12, frames), C first; `level` is the loudness of the same frames."""
    frames = min(chroma.shape[1], len(level))
    names = [root + shape for shape in SHAPES for root in ROOTS]
    templates = np.zeros((len(names), 12))
    for row, (steps, root) in enumerate((s, r) for s in SHAPES.values() for r in range(12)):
        templates[row, [(root + step) % 12 for step in steps]] = 1 / np.sqrt(len(steps))

    unit = chroma[:, :frames] / (np.linalg.norm(chroma[:, :frames], axis=0) + 1e-9)
    score = SHARPNESS * (templates @ unit)
    path = _best_path(score)
    probability = np.exp(score - score.max(axis=0))
    probability /= probability.sum(axis=0)

    audible = level[:frames] > SILENCE * max(float(level.max(initial=0)), 1e-6)
    labels = [names[row] if ok else NO_CHORD for row, ok in zip(path, audible, strict=True)]
    chosen = probability[path, np.arange(frames)]
    return labels, np.where(audible, chosen, 1.0).tolist()


def _best_path(score: NDArray[np.floating]) -> NDArray[np.intp]:
    """Viterbi with one fixed cost for any change."""
    states, frames = score.shape
    path = np.zeros(frames, dtype=np.intp)
    if frames == 0:
        return path
    came_from = np.zeros((states, frames), dtype=np.intp)
    total = score[:, 0].copy()
    for frame in range(1, frames):
        best = int(total.argmax())
        stay = total >= total[best] - CHANGE_PENALTY
        came_from[:, frame] = np.where(stay, np.arange(states), best)
        total = np.where(stay, total, total[best] - CHANGE_PENALTY) + score[:, frame]
    path[-1] = total.argmax()
    for frame in range(frames - 1, 0, -1):
        path[frame - 1] = came_from[path[frame], frame]
    return path
