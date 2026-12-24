from music.music_checks import chord, demo_song, even_bars, grid_note

from fretsight_worker.contracts import Tuning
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


def test_with_nothing_to_go_by_it_is_a_plain_guitar() -> None:
    (only,) = suggest([], [chord("N.C.")], BARS)
    assert (only.tuning.id, only.capo) == ("standard", 0)
