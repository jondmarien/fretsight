# ruff: noqa: S311 - random test data, not secrets

import random

import pytest
from music.music_checks import grid_problems

from fretsight_worker.music.grid import build_bars
from fretsight_worker.types import BeatGrid, RawNote, StageError


def beats(count: int, start: float = 1250, step: float = 500) -> list[float]:
    return [start + i * step for i in range(count)]


def meters(bars) -> list[str]:
    return [f"{bar.numerator}/{bar.denominator}" for bar in bars]


def test_silence_before_the_music_becomes_a_filler_bar() -> None:
    times = beats(33)
    bars, points, tempo = build_bars(BeatGrid(times, times[::4]), 19_000)
    assert tempo == 120
    assert bars[0].filler
    assert (bars[0].startMs, bars[0].endMs) == (0, 1250)
    assert [bar.startMs for bar in bars[1:4]] == [1250, 3250, 5250]
    assert not any(bar.filler for bar in bars[1:])
    assert grid_problems(bars, points) == []


def test_bars_follow_a_drifting_tempo() -> None:
    times, at = [], 500.0
    for i in range(200):
        times.append(at)
        at += 500 + i
    bars, points, _ = build_bars(BeatGrid(times, times[::4]), at + 100)
    music = [bar for bar in bars if not bar.filler]
    assert [bar.startMs for bar in music] == pytest.approx(times[::4], abs=0.01)
    assert grid_problems(bars, points) == []


def test_one_stray_downbeat_does_not_break_the_bars() -> None:
    times = beats(33)
    bars, _, _ = build_bars(BeatGrid(times, sorted([*times[::4], times[14]])), 19_000)
    assert set(meters(bars)) == {"4/4"}


def test_an_inserted_two_four_bar_is_found() -> None:
    times = beats(33)
    bars, _, _ = build_bars(BeatGrid(times, times[:9:4] + times[10::4]), 19_000)
    assert meters(bars).count("2/4") == 1
    assert meters(bars)[3] == "2/4"


def test_waltz_and_six_eight() -> None:
    waltz = beats(36)
    assert set(meters(build_bars(BeatGrid(waltz, waltz[::3]), 20_000)[0])) == {"3/4"}
    fast = beats(60, step=250)
    bars, _, tempo = build_bars(BeatGrid(fast, fast[::6]), 16_250)
    assert set(meters(bars)) == {"6/8"}
    assert tempo == 120  # Quarter notes: two eighths of 250 ms.


def test_notes_on_thirds_of_a_beat_make_it_a_compound_meter() -> None:
    pulse = beats(33, step=600)
    notes = [RawNote(b + k * 200, b + k * 200 + 150, 60, 0.9) for b in pulse[:-1] for k in range(3)]
    assert set(meters(build_bars(BeatGrid(pulse, pulse[::2]), 21_000, notes)[0])) == {"6/8"}
    straight = [RawNote(b + k * 300, b + k * 300 + 150, 60, 0.9) for b in pulse for k in range(2)]
    assert set(meters(build_bars(BeatGrid(pulse, pulse[::2]), 21_000, straight)[0])) == {"2/4"}


def test_missed_beats_are_filled_in() -> None:
    times = beats(33)
    bars, _, _ = build_bars(BeatGrid(times[:10] + times[14:], times[::4]), 19_000)
    assert [bar.startMs for bar in bars[1:]] == times[::4]


def test_a_pickup_shares_its_bar_with_the_count_in() -> None:
    times = beats(33, start=5000)
    bars, _, _ = build_bars(BeatGrid(times, times[2::4]), 23_000)
    first_music = next(bar for bar in bars if not bar.filler)
    assert first_music.beatsMs == [4000, 4500, 5000, 5500]


def test_music_before_the_first_beat_is_not_marked_as_silence() -> None:
    times = beats(32, start=3000)
    notes = [RawNote(1000, 1500, 60, 0.9)]
    bars, _, _ = build_bars(BeatGrid(times, times[::4]), 19_000, notes)
    assert not bars[0].filler


@pytest.mark.parametrize(("found", "duration"), [([], 10_000), ([], 0), ([700.0], 5000)])
def test_without_beats_there_is_an_even_grid(found: list[float], duration: float) -> None:
    bars, points, tempo = build_bars(BeatGrid(found, found), duration)
    assert tempo == 120
    assert bars[-1].endMs >= duration
    assert grid_problems(bars, points) == []


@pytest.mark.parametrize("seed", range(100))
def test_random_beats_never_break_the_grid(seed: int) -> None:
    rng = random.Random(seed)
    duration = rng.uniform(1, 40_000)
    times = [rng.uniform(-100, duration + 100) for _ in range(rng.randint(0, 80))]
    downbeats = [t + rng.uniform(-80, 80) for t in times if rng.random() < 0.3]
    bars, points, tempo = build_bars(BeatGrid(times, downbeats), duration)
    assert grid_problems(bars, points) == []
    assert 20 <= tempo <= 400


def test_an_endless_recording_is_refused_politely() -> None:
    times = beats(9000)
    with pytest.raises(StageError) as error:
        build_bars(BeatGrid(times, times[::4]), 9000 * 500)
    assert error.value.code == "too_long"


def test_the_cursor_follows_a_beat_that_comes_late_inside_a_bar() -> None:
    times = beats(33)
    times[6] += 120  # Beat 3 of the second bar of music.
    _, points, _ = build_bars(BeatGrid(times, times[::4]), 19_000)
    late = [(p.barIndex, p.position, p.ms) for p in points if p.position not in (0, 1)]
    assert late == [(2, 0.5, times[6])]
