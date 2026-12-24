from music.music_checks import chord, demo_song, even_bars, grid_note

from fretsight_worker.contracts import Tuning, TuningHint
from fretsight_worker.music.rearrange import grid_notes
from fretsight_worker.music.suggest import suggest

BARS = even_bars(8)


def progression(*symbols: str) -> list:
    return [chord(symbols[bar % len(symbols)], bar) for bar in range(len(BARS))]


def test_the_demo_song_is_a_capo_two_song() -> None:
    song = demo_song()
    best = suggest(grid_notes(song.arrangements[0].bars), song.chords, song.bars)[0]
    assert (best.tuning.id, best.capo) == ("standard", 2)
    assert best.shapes == ["G", "D", "Em", "C"]
    assert best.reasons[0] == "Every chord is an open shape: G, D, Em and C"


def test_open_chords_need_nothing_special() -> None:
    best = suggest([], progression("G", "C", "D", "Em"), BARS)[0]
    assert (best.tuning.id, best.capo) == ("standard", 0)


def test_flat_keys_get_a_low_capo() -> None:
    best = suggest([], progression("Eb", "Ab", "Bb"), BARS)[0]
    assert best.tuning.id == "standard"
    assert 1 <= best.capo <= 3


def test_a_low_d_that_keeps_coming_back_asks_for_drop_d() -> None:
    notes = [
        grid_note(midi, bar, step * 960)
        for bar in range(8)
        for step, midi in enumerate((38, 45, 50, 57))
    ]
    best = suggest(notes, progression("D5"), BARS)[0]
    assert (best.tuning.id, best.capo) == ("drop-d", 0)
    assert "The low D is an open string" in best.reasons
    assert any("string 6 to D" in reason for reason in best.reasons)


def test_a_guitar_tuned_down_is_recognised_by_its_lowest_note() -> None:
    notes = [
        grid_note(midi, bar, step * 960)
        for bar in range(8)
        for step, midi in enumerate((39, 51, 54, 58))
    ]
    best = suggest(notes, progression("Ebm", "Abm", "Bb7"), BARS)[0]
    assert best.tuning.id == "half-step-down"
    assert best.shapes == ["Em", "Am", "B7"]


def test_no_two_suggestions_are_the_same_guitar() -> None:
    for symbols in (("Eb", "Ab"), ("F#m", "B"), ("Bb", "Gm", "Cm"), ("C", "F")):
        found = suggest([], progression(*symbols), BARS)
        guitars = {tuple(pitch + s.capo for pitch in s.tuning.strings) for s in found}
        assert len(guitars) == len(found) == 3


def test_the_plain_guitar_is_always_among_the_options() -> None:
    found = suggest([], progression("Ab", "Db", "Eb"), BARS)
    assert ("standard", 0) in [(s.tuning.id, s.capo) for s in found]


def test_scores_are_sorted_and_reasons_are_short() -> None:
    found = suggest([], progression("Ab7", "Dbmaj7", "Ebsus4", "Fm7", "Bbm7b5"), BARS)
    assert [s.score for s in found] == sorted((s.score for s in found), reverse=True)
    assert all(1 <= len(s.reasons) <= 5 for s in found)


def test_a_custom_tuning_is_always_part_of_the_answer() -> None:
    odd = Tuning(id="custom", name="Mine", strings=[64, 59, 54, 50, 45, 40])
    found = suggest([], progression("G", "C", "D"), BARS, custom=odd)
    assert "custom" in [s.tuning.id for s in found]


def test_a_custom_tuning_that_is_a_preset_is_not_listed_twice() -> None:
    copy = Tuning(id="custom", name="Mine", strings=[64, 59, 55, 50, 45, 40])
    found = suggest([], progression("G", "C", "D"), BARS, custom=copy)
    assert [s.tuning.id for s in found].count("custom") == 0


def test_a_custom_tuning_does_not_push_out_the_plain_guitar() -> None:
    odd = Tuning(id="custom", name="Mine", strings=[61, 58, 52, 49, 42, 35])
    found = suggest([], progression("Ab", "Db", "Eb"), BARS, custom=odd)
    setups = [(s.tuning.id, s.capo) for s in found]
    assert ("standard", 0) in setups
    assert "custom" in [tuning for tuning, _ in setups]


def test_a_setup_that_loses_notes_scores_lower() -> None:
    # Half the time the lowest two strings of drop D sound a fourth apart below the open A.
    # In drop D each pair is one finger. In standard both notes need the sixth string.
    notes = [
        grid_note(midi, bar, step * 960, 960)
        for bar in range(8)
        for step in range(4)
        for midi in (40, 43)
    ]
    found = {(s.tuning.id, s.capo): s for s in suggest(notes, [], BARS)}
    assert found["standard", 0].score < max(s.score for s in found.values()) - 20


def test_with_nothing_to_go_by_it_is_a_plain_guitar() -> None:
    (only,) = suggest([], [chord("N.C.")], BARS)
    assert (only.tuning.id, only.capo) == ("standard", 0)


def test_notes_that_are_awkward_to_finger_cost_points() -> None:
    """The same pitches equally often, once in two calm halves and once jumping about."""
    low, high = 41, 76
    calm = [grid_note(low if bar < 4 else high, bar, i * 480) for bar in range(8) for i in range(8)]
    wild = [grid_note(high if i % 2 else low, bar, i * 480) for bar in range(8) for i in range(8)]

    def plain(notes: list) -> float:
        found = suggest(notes, [], BARS)
        return next(s.score for s in found if (s.tuning.id, s.capo) == ("standard", 0))

    assert plain(wild) < plain(calm) - 5


def test_a_hint_that_loses_many_notes_is_not_shown() -> None:
    notes = [grid_note(40 + i, bar, i * 480) for bar in range(8) for i in range(8)]
    hint = TuningHint(tuningId="standard", capo=7, reason="It sounds high")
    assert all(s.capo != 7 for s in suggest(notes, [], BARS, hint=hint))
