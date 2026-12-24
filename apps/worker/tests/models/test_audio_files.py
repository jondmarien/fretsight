from __future__ import annotations

import wave
from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.models.no_separation import NoSeparation
from fretsight_worker.models.pcm import read_stereo, write_stereo
from fretsight_worker.models.progress import forward_only, part
from fretsight_worker.models.stems import write_stems
from fretsight_worker.types import StageError, Stems


def test_samples_survive_a_round_trip(tmp_path: Path) -> None:
    samples = np.random.default_rng(1).integers(-32768, 32768, (2, 5000)) / np.float32(32768)
    path = tmp_path / "räksmörgås.wav"
    write_stereo(path, samples.astype(np.float32))
    assert np.array_equal(read_stereo(path), samples)


def test_loud_samples_are_clipped_instead_of_wrapping(tmp_path: Path) -> None:
    write_stereo(tmp_path / "a.wav", np.array([[1.5, -1.5], [1.0, -1.0]], dtype=np.float32))
    assert np.allclose(read_stereo(tmp_path / "a.wav"), [[1, -1], [1, -1]], atol=1e-4)


@pytest.mark.parametrize(("channels", "rate"), [(1, 44_100), (2, 48_000)])
def test_other_formats_are_refused(tmp_path: Path, channels: int, rate: int) -> None:
    path = tmp_path / "a.wav"
    with wave.open(str(path), "wb") as file:
        file.setnchannels(channels)
        file.setsampwidth(2)
        file.setframerate(rate)
        file.writeframes(b"\0" * 400)
    with pytest.raises(StageError):
        read_stereo(path)


def test_an_empty_recording_is_reported(tmp_path: Path) -> None:
    write_stereo(tmp_path / "a.wav", np.zeros((2, 0), dtype=np.float32))
    with pytest.raises(StageError) as caught:
        read_stereo(tmp_path / "a.wav")
    assert caught.value.code == "no_audio"


def test_backing_tracks_are_the_mix_minus_a_stem(tmp_path: Path) -> None:
    rng = np.random.default_rng(2)
    guitar, vocals, rest = rng.normal(0, 0.1, (3, 2, 4000)).astype(np.float32)
    stems = write_stems(
        guitar + vocals + rest, guitar=guitar, vocals=vocals, out_dir=tmp_path / "new" / "folder"
    )
    expected = {
        stems.guitar: guitar,
        stems.guitarless: vocals + rest,
        stems.instrumental: guitar + rest,
    }
    for path, samples in expected.items():
        assert path is not None
        assert np.allclose(read_stereo(path), samples, atol=1e-4)


def test_an_empty_guitar_stem_counts_as_no_guitar(tmp_path: Path) -> None:
    mix, vocals = np.random.default_rng(2).normal(0, 0.1, (2, 2, 4000)).astype(np.float32)
    stems = write_stems(mix, guitar=mix * 0.03, vocals=vocals, out_dir=tmp_path)
    assert stems.instrumental is not None
    assert (stems.guitar, stems.guitarless) == (None, None)
    assert [path.name for path in tmp_path.iterdir()] == ["instrumental.wav"]
    quiet = write_stems(mix, guitar=mix * 0.1, vocals=vocals, out_dir=tmp_path)
    assert quiet.guitar is not None


def test_stems_of_another_length_are_refused(tmp_path: Path) -> None:
    mix, short = np.zeros((2, 10), np.float32), np.zeros((2, 9), np.float32)
    with pytest.raises(ValueError, match="same length"):
        write_stems(mix, guitar=short, vocals=mix, out_dir=tmp_path)


def test_no_separation(make_audio, tmp_path: Path, recorder) -> None:
    report = recorder()
    stems = NoSeparation().separate(make_audio(), tmp_path, report)
    assert stems == Stems(None, None, None)
    assert report.values == [1.0]


def test_progress_never_goes_back(recorder) -> None:
    report = recorder()
    forward = forward_only(report)
    for value in (0.2, 0.6, 0.0, 0.3, 0.7, 1.4):
        forward(value)
    assert report.values == [0.2, 0.6, 0.6, 0.6, 0.7, 1.0]


def test_part_of_a_stage(recorder) -> None:
    report = recorder()
    part(report, 0.5, 0.7)(0.5)
    assert report.values == [pytest.approx(0.6)]
