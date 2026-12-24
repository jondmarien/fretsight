import pytest

from fretsight_worker.music.theory import key_uses_flats, parse_chord, transpose_symbol


@pytest.mark.parametrize(
    ("symbol", "degrees"),
    [
        ("C", {0, 4, 7}),
        ("Cm", {0, 3, 7}),
        ("C-7", {0, 3, 7, 10}),
        ("Cmaj7", {0, 4, 7, 11}),
        ("CM7", {0, 4, 7, 11}),
        ("Cm(maj7)", {0, 3, 7, 11}),
        ("Cm7b5", {0, 3, 6, 10}),
        ("Cø7", {0, 3, 6, 10}),
        ("C°7", {0, 3, 6, 9}),
        ("Cdim", {0, 3, 6}),
        ("C+", {0, 4, 8}),
        ("C5", {0, 7}),
        ("Csus", {0, 5, 7}),
        ("C7sus4", {0, 5, 7, 10}),
        ("Cadd9", {0, 2, 4, 7}),
        ("C69", {0, 2, 4, 7, 9}),
        ("C7(b9)", {0, 1, 4, 7, 10}),
        ("C13", {0, 2, 4, 7, 9, 10}),
        ("C7alt", {0, 3, 4, 8, 10}),
        ("Cmaj", {0, 4, 7}),
    ],
)
def test_reads_common_chord_symbols(symbol: str, degrees: set[int]) -> None:
    chord = parse_chord(symbol)
    assert chord is not None
    assert chord.known
    assert chord.tones == degrees


@pytest.mark.parametrize("symbol", ["N.C.", "", "H7", "c", "C major!", "C6/9"])
def test_things_that_are_not_chords(symbol: str) -> None:
    assert parse_chord(symbol) is None


def test_an_unknown_suffix_still_gives_the_triad() -> None:
    chord = parse_chord("Dmwhatever")
    assert chord is not None
    assert not chord.known
    assert chord.tones == {2, 5, 9}


def test_the_slash_bass_belongs_to_the_chord() -> None:
    chord = parse_chord("D/F#")
    assert chord is not None
    assert chord.bass == 6
    assert chord.essential >= {2, 6}


@pytest.mark.parametrize(
    ("symbol", "semitones", "flats", "expected"),
    [
        ("G", 2, None, "A"),
        ("Bm7", -2, None, "Am7"),
        ("A#", 0, True, "Bb"),
        ("D/F#", 1, None, "Eb/G"),
        ("E/G#", 0, True, "E/G#"),
        ("G#dim7", 0, True, "G#dim7"),
        ("C/Bb", 0, None, "C/Bb"),
        ("N.C.", 5, None, "N.C."),
        ("Gbm7b5", 0, True, "F#m7b5"),
        ("C#m7b5", 0, True, "C#m7b5"),
        ("A#m7b5", 0, True, "Bbm7b5"),
        ("Dmaj7", -14, None, "Cmaj7"),
        ("Gm7b5add9add11add13b9/D", 1, None, "G#m"),
    ],
)
def test_transposes_and_spells(
    symbol: str, semitones: int, flats: bool | None, expected: str
) -> None:
    assert transpose_symbol(symbol, semitones, flats=flats) == expected


@pytest.mark.parametrize(
    ("tonic", "mode", "symbol", "expected"),
    [
        ("C", "major", "Gbm", "F#m"),
        ("A", "minor", "A#", "Bb"),
        ("F", "major", "A#", "Bb"),
        ("D", "major", "Gbm", "F#m"),
        ("E", "minor", "Gb7", "F#7"),
        ("Db", "major", "F#", "Gb"),
    ],
)
def test_the_key_decides_the_spelling(tonic: str, mode: str, symbol: str, expected: str) -> None:
    assert transpose_symbol(symbol, 0, flats=key_uses_flats(tonic, mode)) == expected
