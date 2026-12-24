import time

import pytest
from music.music_checks import demo_song, song_problems

from fretsight_worker.contracts import Request, SongAnalysis, Tuning
from fretsight_worker.music.rearrange import rearrange
from fretsight_worker.music.tunings import PRESETS, STANDARD

DROP_D = next(t for t in PRESETS if t.id == "drop-d")


def request(tuning: Tuning = STANDARD, capo: int = 2, transpose: int = 0) -> Request:
    return Request(tuning=tuning, capo=capo, transpose=transpose)


def original_notes(song: SongAnalysis) -> list:
    return [n for bar in song.arrangements[0].bars for beat in bar.beats for n in beat.notes]


@pytest.mark.parametrize("tuning", PRESETS, ids=lambda t: t.id)
@pytest.mark.parametrize(("capo", "transpose"), [(0, 0), (3, -5), (7, 12), (11, -12)])
def test_every_setup_gives_a_valid_song(tuning: Tuning, capo: int, transpose: int) -> None:
    result = rearrange(demo_song(), request(tuning, capo, transpose))
    SongAnalysis.model_validate(result.model_dump())
    assert song_problems(result) == []
    assert (result.tuning, result.capo, result.transpose) == (tuning, capo, transpose)


def test_rhythm_ids_and_edits_are_kept() -> None:
    song = demo_song()
    bar = song.arrangements[0].bars[1]
    edited = bar.beats[0].notes[0].model_copy(update={"edited": True, "technique": "slide"})
    bar.beats[0].notes[0] = edited
    result = rearrange(song, request(DROP_D, 0))

    before = [
        (b.id, b.tick, b.durationTicks) for bar in song.arrangements[0].bars for b in bar.beats
    ]
    after = [
        (b.id, b.tick, b.durationTicks) for bar in result.arrangements[0].bars for b in bar.beats
    ]
    assert after == before
    assert {n.id: n.midi for n in original_notes(result)} == {
        n.id: n.midi for n in original_notes(song)
    }
    (kept,) = [n for n in original_notes(result) if n.edited]
    assert (kept.id, kept.technique) == (edited.id, "slide")


def test_the_same_setup_keeps_the_players_own_positions() -> None:
    song = demo_song()
    note = song.arrangements[0].bars[1].beats[1].notes[0]
    # The open G on string 3 moved to string 4 by hand.
    song.arrangements[0].bars[1].beats[1].notes[0] = note.model_copy(
        update={"string": 4, "fret": 5, "edited": True}
    )
    result = rearrange(song, request())
    assert result.arrangements[0] == song.arrangements[0]


def test_transposing_moves_notes_chords_and_key_once() -> None:
    song = demo_song()
    down = rearrange(song, request(capo=0, transpose=-2))
    assert [c.symbol for c in down.chords[:4]] == ["G", "D", "Em", "C"]
    assert down.key is not None
    assert down.key.tonic == "G"
    assert [n.midi for n in original_notes(down)] == [n.midi - 2 for n in original_notes(song)]
    # The value is absolute, so asking again changes nothing and 0 goes back.
    assert rearrange(down, request(capo=0, transpose=-2)).chords == down.chords
    back = rearrange(down, request())
    assert [n.midi for n in original_notes(back)] == [n.midi for n in original_notes(song)]
    assert back.suggestions != down.suggestions


def test_suggestions_after_transposing_know_the_notes_that_did_not_fit() -> None:
    song = demo_song()
    lowest = min(n.midi for n in original_notes(song))
    down = rearrange(song, request(capo=0, transpose=-(lowest - 38)))
    # The low D had to move up an octave in standard tuning. Drop D has it.
    standard = next(s for s in down.suggestions if (s.tuning.id, s.capo) == ("standard", 0))
    assert standard.playable < 1


def test_a_unison_on_two_strings_survives() -> None:
    song = demo_song()
    beat = song.arrangements[0].bars[1].beats[0]
    # Fret 5 of the B string next to the open high E, both under the capo at 2.
    unison = [
        beat.notes[0].model_copy(update={"id": f"mine-{string}", "string": string, "fret": fret})
        for string, fret in ((1, 0), (2, 5))
    ]
    beat.notes = [n.model_copy(update={"midi": 66, "edited": True}) for n in unison]
    result = rearrange(song, request(DROP_D, 0))
    kept = result.arrangements[0].bars[1].beats[0].notes
    assert sorted(n.id for n in kept) == ["mine-1", "mine-2"]
    assert [n.midi for n in kept] == [66, 66]
    assert len({n.string for n in kept}) == 2


def test_range_warnings_describe_the_latest_setup_only() -> None:
    song = demo_song()
    song.provenance.warnings.append("Something else")
    high = rearrange(song, request(capo=11))
    assert sum("were moved by an octave" in w for w in high.provenance.warnings) == 1
    again = rearrange(high, request(capo=10))
    assert sum("notes are outside" in w for w in again.provenance.warnings) <= 1
    assert "Something else" in again.provenance.warnings


def test_the_input_is_not_changed() -> None:
    song = demo_song()
    rearrange(song, request(DROP_D, 5, 3))
    assert song == demo_song()


def test_it_is_quick_enough_to_wait_for() -> None:
    start = time.perf_counter()
    rearrange(demo_song(), request(DROP_D, 0, 1))
    assert time.perf_counter() - start < 3


def test_the_same_setup_brings_the_simplified_versions_up_to_date_with_the_chords() -> None:
    song = demo_song()
    changed = next(c for c in song.chords if c.symbol == "G" or c.symbol.startswith("A"))
    chords = [
        c.model_copy(update={"symbol": "Bm7", "shape": None, "edited": True})
        if c.id == changed.id
        else c
        for c in song.chords
    ]
    same = Request(tuning=song.tuning, capo=song.capo, transpose=song.transpose)
    result = rearrange(song.model_copy(update={"chords": chords}), same)

    before, after = ({a.id: a for a in s.arrangements} for s in (song, result))
    assert after["original"].bars == before["original"].bars
    assert next(c for c in result.chords if c.id == changed.id).shape is not None
    strummed = [
        n.midi % 12 for b in after["simple-strumming"].bars[changed.bar].beats for n in b.notes
    ]
    assert set(strummed) <= {11, 2, 6, 9}
