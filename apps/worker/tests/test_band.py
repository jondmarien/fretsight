import time

import numpy as np
import pytest
from support.jobs import demo_song

from fretsight_worker import instruments
from fretsight_worker.band import render, time_at
from fretsight_worker.types import SAMPLE_RATE

SONG = demo_song()


@pytest.fixture(scope="module")
def tracks() -> dict[str, np.ndarray]:
    return render(SONG, lambda _: None)


def loudness(samples: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(samples))))


def spectrum_peak(samples: np.ndarray, low: float, high: float) -> float:
    size = SAMPLE_RATE * 8
    spectrum = np.abs(np.fft.rfft(samples * np.hanning(samples.size), size))
    freqs = np.fft.rfftfreq(size, 1 / SAMPLE_RATE)
    band = (freqs > low) & (freqs < high)
    return float(freqs[band][np.argmax(spectrum[band])])


def test_tracks_share_length_and_do_not_clip(tracks: dict[str, np.ndarray]) -> None:
    assert set(tracks) == {"original", "instrumental", "guitarless", "guitar"}
    frames = round(SONG.durationMs * SAMPLE_RATE / 1000)
    assert {track.shape for track in tracks.values()} == {(frames, 2)}
    loudest = max(np.abs(track).max() for track in tracks.values())
    assert 0.8 < loudest <= 0.86


def test_tracks_relate_like_real_stems(tracks: dict[str, np.ndarray]) -> None:
    np.testing.assert_allclose(
        tracks["guitar"] + tracks["guitarless"], tracks["original"], atol=1e-5
    )
    pairs = [("original", "instrumental"), ("instrumental", "guitar"), ("original", "guitarless")]
    for a, b in pairs:
        assert loudness(tracks[a] - tracks[b]) > 0.01, f"{a} and {b} sound the same"


def test_the_lead_in_is_silent(tracks: dict[str, np.ndarray]) -> None:
    lead_in = round(SONG.bars[1].startMs * SAMPLE_RATE / 1000)
    assert loudness(tracks["original"][: lead_in - 100]) < 1e-6
    assert loudness(tracks["original"][lead_in : lead_in + SAMPLE_RATE]) > 0.02


@pytest.mark.parametrize("midi", [40, 52, 64, 76, 88])
def test_strings_are_in_tune(midi: int) -> None:
    expected = instruments.frequency(midi)
    measured = spectrum_peak(instruments.plucked_string(midi), expected * 0.9, expected * 1.1)
    assert abs(1200 * np.log2(measured / expected)) < 5


def test_guitar_plays_the_first_note_of_the_tab(tracks: dict[str, np.ndarray]) -> None:
    original = SONG.arrangements[0]
    bar = SONG.bars[1]
    beat = original.bars[1].beats[0]
    start = round(time_at(bar, beat.tick) * SAMPLE_RATE / 1000)
    clip = tracks["guitar"][start : start + SAMPLE_RATE // 4].mean(axis=1)
    expected = instruments.frequency(beat.notes[0].midi)
    assert spectrum_peak(clip, expected * 0.94, expected * 1.06) == pytest.approx(
        expected, rel=0.02
    )


def test_is_deterministic_and_fast(tracks: dict[str, np.ndarray]) -> None:
    instruments.plucked_string.cache_clear()
    started = time.perf_counter()
    again = render(SONG, lambda _: None)
    assert time.perf_counter() - started < 10
    np.testing.assert_array_equal(again["original"], tracks["original"])


def test_time_follows_uneven_beats() -> None:
    bar = SONG.bars[1].model_copy(update={"beatsMs": [1000, 1400, 2000, 2400], "endMs": 3000})
    assert [time_at(bar, tick) for tick in (0, 480, 960, 3840)] == [1000, 1200, 1400, 3000]
