import pytest
from music.music_checks import written

from fretsight_worker.music.hand import FINGERS, grip
from fretsight_worker.music.theory import parse_chord
from fretsight_worker.music.tunings import PRESETS, STANDARD
from fretsight_worker.music.voicings import easy_voicing, voicings

TUNINGS = {tuning.id: tuning for tuning in PRESETS}


@pytest.mark.parametrize(
    ("symbol", "shape"),
    [
        ("G", "320003"),
        ("C", "x32010"),
        ("D", "xx0232"),
        ("A", "x02220"),
        ("E", "022100"),
        ("Am", "x02210"),
        ("Em", "022000"),
        ("Dm", "xx0231"),
        ("F", "133211"),
        ("F#m", "244222"),
        ("Bb", "x13331"),
        ("B7", "x21202"),
        ("Cadd9", "x32030"),
        ("D/F#", "200232"),
        ("G/B", "x20003"),
        ("Fmaj7", "xx3210"),
        ("Bm", "x24432"),
        ("B", "x24442"),
        ("Cm", "x35543"),
        ("Gm", "355333"),
        ("C#m", "x46654"),
        ("Ab", "466544"),
        ("Db", "x46664"),
        ("Eb", "xx1343"),
        ("A5", "x022xx"),
        ("G5", "355xxx"),
        ("D5", "xx023x"),
    ],
)
def test_the_first_choice_is_the_shape_everyone_learns(symbol: str, shape: str) -> None:
    assert written(voicings(symbol, STANDARD, 0)[0].frets) == shape


def test_a_capo_turns_a_barre_into_an_open_shape() -> None:
    assert written(voicings("F#m", STANDARD, 2)[0].frets) == "022000"


def test_half_step_down_keeps_the_standard_shapes() -> None:
    assert written(voicings("Eb", TUNINGS["half-step-down"], 0)[0].frets) == "022100"


def test_a_retuned_string_only_changes_the_shapes_that_use_it() -> None:
    drop_d = TUNINGS["drop-d"]
    assert written(voicings("C", drop_d, 0)[0].frets) == "x32010"
    assert written(voicings("Bm", drop_d, 0)[0].frets) == "x24432"
    assert written(voicings("E", drop_d, 0)[0].frets) != "022100"


def test_open_tunings_use_their_open_strings() -> None:
    assert written(voicings("G", TUNINGS["open-g"], 0)[0].frets) == "x00000"
    assert written(voicings("Dsus4", TUNINGS["dadgad"], 0)[0].frets) == "000000"


@pytest.mark.parametrize("tuning", PRESETS, ids=lambda t: t.id)
def test_every_shape_states_the_chord_and_fits_a_hand(tuning) -> None:
    for symbol in ("C", "F#m7", "Bb7", "Ebmaj7", "G#dim7", "A7sus4", "D/F#", "B13", "Gm9"):
        chord = parse_chord(symbol)
        assert chord is not None
        for voicing in voicings(symbol, tuning, 3):
            sounding = {midi % 12 for midi in voicing.pitches(tuning, 3).values()}
            assert chord.essential <= sounding <= chord.tones
            held = grip(voicing.frets)
            assert held is not None
            assert held.fingers <= FINGERS
            assert held.reach <= 4


def test_the_easy_version_avoids_the_full_barre() -> None:
    for symbol in ("F", "F#m", "Bm", "Bb"):
        voicing = easy_voicing(symbol, STANDARD, 0)
        assert voicing is not None
        assert not voicing.barre, symbol


@pytest.mark.parametrize(
    ("symbol", "shape"),
    [
        ("Bm", "xx4432"),
        ("Bb", "xx3331"),
        ("Gm", "xx5333"),
        ("F#m", "xx4222"),
        ("F7", "xx3211"),
        ("C", "x32010"),
        ("G", "320003"),
        ("A7", "x02020"),
    ],
)
def test_the_easy_version_is_one_that_teachers_use(symbol: str, shape: str) -> None:
    voicing = easy_voicing(symbol, STANDARD, 0)
    assert voicing is not None
    assert written(voicing.frets) == shape


def test_no_chord_has_no_shape() -> None:
    assert voicings("N.C.", STANDARD, 0) == ()
    assert easy_voicing("N.C.", STANDARD, 0) is None
