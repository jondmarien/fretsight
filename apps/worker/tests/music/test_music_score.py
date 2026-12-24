# ruff: noqa: S311 - random test data, not secrets
import random
import time

import pytest
from music.music_checks import chord, even_bars, grid_problems, tab_problems

from fretsight_worker.music.key import find_key
from fretsight_worker.music.score import Score, build_score
from fretsight_worker.music.sections import find_sections
from fretsight_worker.types import BeatGrid, RawChord, RawNote

BEAT = 500


def problems(score: Score) -> list[str]:
    found = grid_problems(score.bars, score.sync_points)
    for arrangement in score.arrangements:
        found += tab_problems(arrangement, score.bars, score.tuning, score.capo)
    return found


def grid(count: int, meter: int = 4, step: float = BEAT) -> BeatGrid:
    beats = [1000 + i * step for i in range(count)]
    return BeatGrid(beats, beats[::meter])


@pytest.mark.parametrize(
    ("beats", "chords", "notes", "warnings"),
    [
        (BeatGrid([], []), [], [], 3),
        (BeatGrid([], []), [RawChord(0, 5000, "Am", 0.5)], [RawNote(0, 400, 57, 0.7)], 1),
        (grid(16), [], [RawNote(1000, 1400, 57, 0.7)], 1),
        (grid(16), [RawChord(0, 9000, "N.C.", 0.9)], [], 2),
        (grid(16), [RawChord(1000, 9000, "Am", 0.9)], [RawNote(1000, 1400, 2, 0.7)], 1),
    ],
)
def test_missing_input_gives_a_smaller_score_and_a_reason(
    beats: BeatGrid, chords: list[RawChord], notes: list[RawNote], warnings: int
) -> None:
    score = build_score(beats, chords, notes, 10_000)
    assert problems(score) == []
    assert len(score.warnings) == warnings
    assert len(score.arrangements) == 3
    assert score.suggestions


@pytest.mark.parametrize("seed", range(25))
def test_random_songs_are_valid_and_repeatable(seed: int) -> None:
    rng = random.Random(seed)
    meter = rng.choice([3, 4, 6])
    beats = grid(rng.randint(2, 60), meter, rng.uniform(180, 1100))
    end = beats.beats_ms[-1] + rng.uniform(0, 5000)
    symbols = ["C", "F#m7", "Bb/D", "N.C.", "E7#9", "Absus4", "G13", "Ddim7"]
    chords = [
        RawChord(at, at + rng.uniform(100, 4000), rng.choice(symbols), rng.random())
        for at in sorted(rng.uniform(0, end) for _ in range(12))
    ]
    notes = [
        RawNote(at, at + rng.uniform(20, 3000), rng.randint(20, 100), rng.random())
        for at in (rng.uniform(0, end) for _ in range(rng.randint(0, 150)))
    ]
    score = build_score(beats, chords, notes, end)
    assert problems(score) == []
    assert score == build_score(beats, chords, notes, end)


def test_flat_keys_are_spelled_with_flats() -> None:
    chords = [
        RawChord(1000 + i * 2000, 3000 + i * 2000, s, 0.9)
        for i, s in enumerate(["A#", "D#", "F", "A#"])
    ]
    score = build_score(grid(16), chords, [], 9000)
    assert score.key is not None
    assert score.key.tonic == "Bb"
    assert [c.symbol for c in score.chords] == ["Bb", "Eb", "F", "Bb"]


def test_a_dense_four_minute_song_is_fast() -> None:
    rng = random.Random(2)
    notes = [
        RawNote(1000 + i * 125, 1700 + i * 125, rng.randint(40, 76), 0.7)
        for i in range(1900)
        for _ in range(3)
    ]
    symbols = ["G", "D/F#", "Em7", "Cadd9", "Am7", "B7"]
    chords = [RawChord(1000 + i * 1000, 2000 + i * 1000, symbols[i % 6], 0.8) for i in range(238)]
    start = time.perf_counter()
    score = build_score(grid(478), chords, notes, 240_000)
    assert time.perf_counter() - start < 8
    assert problems(score) == []


@pytest.mark.parametrize(
    ("symbols", "tonic", "mode"),
    [
        (["G", "D", "Em", "C"], "G", "major"),
        (["Am", "F", "C", "G", "Am"], "A", "minor"),
        (["C", "G", "Am", "F", "C"], "C", "major"),
        (["Em", "Am", "B7", "Em"], "E", "minor"),
        (["Eb", "Ab", "Bb7", "Eb"], "Eb", "major"),
    ],
)
def test_the_key_follows_the_chords(symbols: list[str], tonic: str, mode: str) -> None:
    key = find_key([chord(symbol, bar) for bar, symbol in enumerate(symbols)], [])
    assert key is not None
    assert (key.tonic, key.mode) == (tonic, mode)


def test_no_music_has_no_key() -> None:
    assert find_key([chord("N.C.")], []) is None


def test_repeated_chord_sequences_become_parts() -> None:
    verse, chorus = ["G", "D", "Em", "C"], ["C", "D", "G", "G"]
    form = [None, *verse, *verse, *chorus, *verse, None]
    chords = [chord(symbol, bar) for bar, symbol in enumerate(form) if symbol]
    sections = find_sections(chords, even_bars(len(form)))
    assert [(s.name, s.startBar, s.endBar) for s in sections] == [
        ("Intro", 0, 1),
        ("Part A", 1, 9),
        ("Part B", 9, 13),
        ("Part A", 13, 17),
        ("Outro", 17, 18),
    ]


def test_without_chords_there_are_no_sections() -> None:
    assert find_sections([], even_bars(8)) == []


def test_a_part_that_ends_differently_is_still_the_same_part() -> None:
    form = ["G", "D", "Em", "C", "C", "C", "D", "D", "G", "D", "Em", "D"]
    sections = find_sections([chord(s, bar) for bar, s in enumerate(form)], even_bars(len(form)))
    assert [s.name for s in sections] == ["Part A", "Part B", "Part A"]
