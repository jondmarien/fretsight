"""The real models on a synthesized clip. Run with `uv run pytest -m ml tests/models`.

Synthetic audio shows that the models load, run and line up in time. It says nothing about accuracy
on real songs: that is what the evaluation harness measures.
"""

# ruff: noqa: PLC0415 - these packages are missing unless the models extra is installed

from __future__ import annotations

import pickle
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.models.basic_pitch import BasicPitchTranscriber
from fretsight_worker.models.beat_this import BeatThisTracker
from fretsight_worker.models.demucs import DemucsSeparator, load_htdemucs, separate_mix
from fretsight_worker.models.device import pick_device
from fretsight_worker.models.librosa_beats import LibrosaBeatTracker
from fretsight_worker.models.lv_chordia import LvChordiaDetector
from fretsight_worker.models.pcm import read_stereo, write_stereo
from fretsight_worker.models.safe_load import load_checkpoint
from fretsight_worker.models.template_chords import TemplateChordDetector
from fretsight_worker.types import SAMPLE_RATE, Audio, BeatGrid, JobCancelled, RawChord, Stems

pytestmark = pytest.mark.ml

BEAT = 0.625
LEAD_IN = 0.5
BARS = 8
CHORDS = {
    "C": [48, 52, 55, 60, 64],
    "Am": [45, 52, 57, 60, 64],
    "F": [41, 48, 53, 57, 60, 65],
    "G7": [43, 47, 50, 55, 59, 65],
}
NO_STEMS = Stems(None, None, None)


@dataclass(frozen=True)
class Clip:
    audio: Audio
    guitar: Audio
    beats_ms: list[float]
    chords: list[tuple[float, float, str]]
    notes: list[tuple[float, int]]


def pluck(midi: int, seconds: float, rng: np.random.Generator) -> np.ndarray:
    """Karplus-Strong string, one period at a time."""
    period = round(SAMPLE_RATE / (440 * 2 ** ((midi - 69) / 12)) - 0.5)
    ring = rng.uniform(-1, 1, period)
    out = np.empty(int(seconds * SAMPLE_RATE))
    for start in range(0, len(out), period):
        out[start : start + period] = ring[: len(out) - start]
        ring = 0.498 * (ring + np.roll(ring, 1))
    out[-800:] *= np.linspace(1, 0, 800)
    return out


@pytest.fixture(scope="module")
def clip(tmp_path_factory: pytest.TempPathFactory) -> Clip:
    rng = np.random.default_rng(0)
    seconds = LEAD_IN + BARS * 4 * BEAT + 1.5
    guitar, drums = np.zeros((2, int(seconds * SAMPLE_RATE)))
    beats, chords, notes = [], [], []

    def add(track: np.ndarray, at: float, sound: np.ndarray, gain: float) -> None:
        start = int(at * SAMPLE_RATE)
        track[start : start + len(sound)] += gain * sound[: len(track) - start]

    ramp = np.arange(SAMPLE_RATE // 5) / SAMPLE_RATE
    kick = np.sin(2 * np.pi * (50 * ramp + 8 * (1 - np.exp(-ramp * 30)))) * np.exp(-ramp * 18)
    for bar in range(BARS):
        symbol = list(CHORDS)[bar % 4]
        voicing = CHORDS[symbol]
        bar_start = LEAD_IN + bar * 4 * BEAT
        chords.append((bar_start * 1000, (bar_start + 4 * BEAT) * 1000, symbol))
        for beat in range(4):
            at = bar_start + beat * BEAT
            beats.append(at * 1000)
            for midi in voicing if beat % 2 == 0 else voicing[-3:]:
                add(guitar, at, pluck(midi, BEAT * 0.95, rng), 0.12)
                notes.append((at * 1000, midi))
            add(drums, at, kick, 0.5 if beat == 0 else 0.3)
            if beat % 2:
                add(drums, at, rng.normal(size=len(ramp)) * np.exp(-ramp * 25), 0.12)

    folder = tmp_path_factory.mktemp("clip")

    def save(name: str, track: np.ndarray) -> Audio:
        write_stereo(folder / name, np.stack([track, track]).astype(np.float32))
        return Audio(folder / name, len(track) * 1000 / SAMPLE_RATE)

    return Clip(save("mix.wav", guitar + drums), save("guitar.wav", guitar), beats, chords, notes)


def share_of_beats_found(grid: BeatGrid, expected: list[float]) -> float:
    found = np.asarray(grid.beats_ms)
    return float(np.mean([np.abs(found - beat).min() <= 70 for beat in expected]))


def share_of_time_correct(
    chords: list[RawChord], expected: list[tuple[float, float, str]]
) -> float:
    correct = sum(
        max(0.0, min(chord.end_ms, end) - max(chord.start_ms, start))
        for chord in chords
        for start, end, symbol in expected
        if chord.symbol == symbol
    )
    return correct / sum(end - start for start, end, _ in expected)


def test_demucs_runs_end_to_end(clip: Clip, tmp_path: Path, recorder) -> None:
    # This model hears synthesized strings as a piano, so only a real recording can show how well
    # it isolates a guitar. What is checked here is that the files line up and progress is steady.
    report = recorder()
    stems = DemucsSeparator(pick_device()).separate(clip.audio, tmp_path, report)
    mix = read_stereo(clip.audio.path)
    instrumental = read_stereo(stems.instrumental)
    assert instrumental.shape == mix.shape
    assert np.square(instrumental - mix).mean() < 0.05 * np.square(mix).mean()
    assert report.values == sorted(report.values)
    assert len(report.values) == 5


def test_our_overlap_add_matches_demucs(clip: Clip) -> None:
    import torch
    from demucs.apply import apply_model

    model = load_htdemucs()
    mix = read_stereo(clip.audio.path)[:, : 12 * SAMPLE_RATE]
    ours = separate_mix(model, mix, lambda _: None)
    reference = torch.from_numpy(mix).mean(0)
    mean, std = reference.mean(), reference.std() + 1e-8
    theirs = apply_model(model._model, ((torch.from_numpy(mix) - mean) / std)[None], shifts=0)[0]
    for name, samples in ours.items():
        expected = (theirs[model.sources.index(name)] * std + mean).numpy()
        assert np.allclose(samples, expected, atol=1e-3)


def test_demucs_can_be_cancelled(clip: Clip, tmp_path: Path, recorder) -> None:
    report = recorder(cancel_at=0.01)
    with pytest.raises(JobCancelled):
        DemucsSeparator().separate(clip.audio, tmp_path / "out", report)
    assert len(report.values) == 2
    assert not (tmp_path / "out").exists()


def test_beat_this(clip: Clip, recorder) -> None:
    report = recorder()
    grid = BeatThisTracker(pick_device()).track(clip.audio, report)
    assert share_of_beats_found(grid, clip.beats_ms) > 0.9
    assert set(grid.downbeats_ms) <= set(grid.beats_ms)
    assert share_of_beats_found(BeatGrid(grid.downbeats_ms, []), clip.beats_ms[::4]) > 0.7
    assert report.values[-1] == 1.0


def test_librosa_beats(clip: Clip) -> None:
    grid = LibrosaBeatTracker().track(clip.audio, lambda _: None)
    assert share_of_beats_found(grid, clip.beats_ms) > 0.8


def test_lv_chordia(clip: Clip, recorder) -> None:
    report = recorder()
    chords = LvChordiaDetector(pick_device()).detect(clip.audio, NO_STEMS, report)
    assert share_of_time_correct(chords, clip.chords) > 0.75
    assert chords[0].start_ms == 0
    assert chords[-1].end_ms == pytest.approx(clip.audio.duration_ms, abs=50)
    assert all(0 <= chord.confidence <= 1 for chord in chords)
    assert len(report.values) > 6


def test_template_chords(clip: Clip) -> None:
    stems = Stems(None, None, clip.guitar.path)
    chords = TemplateChordDetector().detect(clip.audio, stems, lambda _: None)
    assert share_of_time_correct(chords, clip.chords) > 0.6


def test_basic_pitch(clip: Clip, recorder) -> None:
    report = recorder()
    notes = BasicPitchTranscriber().transcribe(clip.guitar, report)
    found = [
        any(note.midi == midi and abs(note.start_ms - at) <= 50 for note in notes)
        for at, midi in clip.notes
    ]
    assert np.mean(found) > 0.7
    assert len(report.values) > 5


def test_real_checkpoints_hold_only_tensors() -> None:
    from lv_chordia.chord_recognition import MODEL_NAMES
    from lv_chordia.mir.common import CACHE_DATA_PATH

    for name in MODEL_NAMES:
        assert load_checkpoint(Path(CACHE_DATA_PATH) / f"{name}.sdict")["net"]


@pytest.mark.parametrize("zipped", [True, False])
def test_unsafe_checkpoints_are_refused(tmp_path: Path, zipped: bool) -> None:
    import torch

    path = tmp_path / "bad.ckpt"
    torch.save({"net": Path("x")}, path, _use_new_zipfile_serialization=zipped)
    with pytest.raises(pickle.UnpicklingError):
        load_checkpoint(path)
