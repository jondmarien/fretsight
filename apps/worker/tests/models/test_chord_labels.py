from __future__ import annotations

import re

import pytest

from fretsight_worker.models.chord_labels import frames_to_chords, merge_repeats, to_symbol
from fretsight_worker.types import RawChord

# lv_chordia/data/submission_chord_list.txt, for the root C, and the roots the package writes.
VOCABULARY = [
    *("C:min/b7", "C:min/2", "C:maj/b7", "C:maj/2", "C:sus4(b7)", "C:sus2", "C:sus4", "C:13"),
    *("C:11", "C:min9", "C:9", "C:maj9", "C:dim7", "C:hdim7", "C:min7", "C:7", "C:maj7"),
    *("C:min/5", "C:min/b3", "C:maj/5", "C:maj/3", "C:dim", "C:aug", "C:min", "C:maj"),
]
ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
SCHEMA_SYMBOL = re.compile(r"(N\.C\.|[A-G](#|b)?[A-Za-z0-9#+()\-,°ø]*(\/[A-G](#|b)?)?)")
PITCH = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def pitch_class(note: str) -> int:
    return (PITCH[note[0]] + note.count("#") - note.count("b")) % 12


@pytest.mark.parametrize(
    ("label", "symbol"),
    [
        ("N", "N.C."),
        ("X", "N.C."),
        ("C:maj", "C"),
        ("C", "C"),
        ("A:min", "Am"),
        ("A:min7/b3", "Am7/C"),
        ("D:maj/3", "D/F#"),
        ("C:maj/5", "C/G"),
        ("C:maj/2", "C/D"),
        ("A:min/b7", "Am/G"),
        ("F:min/b7", "Fm/Eb"),
        ("F#:hdim7", "F#m7b5"),
        ("B:dim7", "Bdim7"),
        ("E:7", "E7"),
        ("Bb:maj7", "Bbmaj7"),
        ("G:sus4(b7)", "G7sus4"),
        ("G:sus4(b7,9)", "G9sus4"),
        ("C:minmaj7", "CmMaj7"),
        ("C:maj(9)", "Cadd9"),
        ("A:maj/1", "A"),
        ("G:maj/9", "G/A"),
    ],
)
def test_known_labels(label: str, symbol: str) -> None:
    assert to_symbol(label) == symbol


@pytest.mark.parametrize(
    ("label", "symbol"),
    [
        ("C#:maj/3", "C#/E#"),
        ("F#:min/b7", "F#m/E"),
        ("Ab:min/b3", "Abm/Cb"),
        ("Eb:min/b7", "Ebm/Db"),
        ("G#:maj/3", "G#/B#"),
        # D#/F## and Gbm/Bbb are correct but nobody writes them.
        ("D#:maj/3", "D#/G"),
        ("Gb:min/b3", "Gbm/A"),
    ],
)
def test_bass_notes_are_spelled_from_the_root(label: str, symbol: str) -> None:
    assert to_symbol(label) == symbol


@pytest.mark.parametrize("root", ROOTS)
def test_the_whole_vocabulary_is_valid_and_distinct(root: str) -> None:
    symbols = [to_symbol(label.replace("C", root, 1)) for label in VOCABULARY]
    assert len(set(symbols)) == len(VOCABULARY)
    for symbol in symbols:
        assert SCHEMA_SYMBOL.fullmatch(symbol)
        assert len(symbol) <= 24
        assert symbol.startswith(root)


@pytest.mark.parametrize("root", ROOTS)
@pytest.mark.parametrize(
    ("degree", "semitones"), [("2", 2), ("b3", 3), ("3", 4), ("5", 7), ("b7", 10)]
)
def test_the_bass_has_the_right_pitch(root: str, degree: str, semitones: int) -> None:
    bass = to_symbol(f"{root}:maj/{degree}").split("/")[1]
    assert pitch_class(bass) == (pitch_class(root) + semitones) % 12


@pytest.mark.parametrize(
    "label", ["", "H:maj", "C:mystery", "C:maj/", "C:maj/0", "C:maj/99", "c:maj", "N:maj"]
)
def test_unknown_labels_are_refused(label: str) -> None:
    with pytest.raises(ValueError, match="Unknown"):
        to_symbol(label)


def test_repeats_are_joined_and_confidence_is_weighted_by_length() -> None:
    chords = [
        RawChord(0, 100, "C", 1.0),
        RawChord(100, 400, "C", 0.6),
        RawChord(400, 400, "G", 0.9),
        RawChord(400, 500, "Am", 0.5),
        RawChord(700, 800, "Am", 0.5),
    ]
    assert merge_repeats(chords) == [
        RawChord(0, 400, "C", pytest.approx(0.7)),
        RawChord(400, 500, "Am", 0.5),
        RawChord(700, 800, "Am", 0.5),
    ]


def test_frames_become_chords_that_end_with_the_audio() -> None:
    chords = frames_to_chords(["C", "C", "G", "G"], [0.5, 1.5, 1, 1], frame_ms=100, duration_ms=250)
    assert chords == [RawChord(0, 200, "C", 0.75), RawChord(200, 250, "G", 1)]


def test_no_frames_give_no_chords() -> None:
    assert frames_to_chords([], [], 100, 1000) == []
