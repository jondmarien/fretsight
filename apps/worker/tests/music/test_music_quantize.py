# ruff: noqa: S311 - random test data, not secrets

import random

from music.music_checks import even_bars

from fretsight_worker.music.quantize import quantize_notes, remove_ghosts, snap_chords
from fretsight_worker.types import RawChord, RawNote


def raw(start: float, midi: int, length: float = 200, confidence: float = 0.8) -> RawNote:
    return RawNote(start, start + length, midi, confidence)


def test_notes_snap_to_the_nearest_sixteenth() -> None:
    notes = quantize_notes([raw(10, 60), raw(240, 62), raw(2130, 64)], even_bars(2))
    assert [(n.bar, n.tick, n.midi) for n in notes] == [(0, 0, 60), (0, 480, 62), (1, 240, 64)]


def test_a_slow_strum_lands_on_one_step() -> None:
    strum = [raw(480 + i * 18, 40 + i * 5) for i in range(5)]
    assert {n.tick for n in quantize_notes(strum, even_bars(1))} == {960}


def test_quick_separate_notes_stay_apart() -> None:
    # Both are nearest to step 4, but they are two attacks.
    notes = quantize_notes([raw(510, 60), raw(560, 62)], even_bars(1))
    assert [n.tick for n in notes] == [960, 1200]


def test_notes_follow_a_changing_tempo() -> None:
    bars = even_bars(2)
    slower = bars[1].model_copy(update={"beatsMs": [2000, 2600, 3300, 4100], "endMs": 5000})
    notes = quantize_notes([raw(2950, 60)], [bars[0], slower])
    assert (notes[0].bar, notes[0].tick) == (1, 1440)


def test_a_note_ends_at_the_bar_line() -> None:
    (note,) = quantize_notes([raw(1500, 60, length=3000)], even_bars(2))
    assert (note.tick, note.duration_ticks) == (2880, 960)


def test_a_note_just_before_the_bar_line_belongs_to_the_next_bar() -> None:
    (note,) = quantize_notes([raw(1980, 60)], even_bars(2))
    assert (note.bar, note.tick) == (1, 0)


def test_the_same_pitch_twice_on_one_step_is_one_note() -> None:
    (note,) = quantize_notes([raw(0, 60, confidence=0.5), raw(20, 60)], even_bars(1))
    assert note.confidence == 0.8


def test_ghost_notes_are_removed() -> None:
    real = [raw(0, 45), raw(0, 52), raw(500, 45, length=900)]
    ghosts = [
        raw(5, 57, confidence=0.4),  # Octave overtone of the low A.
        raw(600, 64, confidence=0.45),  # Overtone while the A rings.
        raw(700, 50, length=20),  # Blip.
        raw(800, 47, confidence=0.1),  # Barely there.
        raw(900, 20),  # No guitar goes this low.
    ]
    assert remove_ghosts([*real, *ghosts]) == real


def test_a_faint_octave_high_up_does_not_drag_the_hand_there() -> None:
    # From a real song: a D#m barre at fret 6, and the octave that moved all of it to fret 11.
    barre = [raw(0, 51, confidence=0.62), raw(0, 66, confidence=0.49)]
    assert remove_ghosts([*barre, raw(0, 78, confidence=0.42)]) == barre
    # The same distance lower down is a normal doubled chord note, and a louder one is a melody.
    for real in (
        [raw(0, 58, confidence=0.55), raw(0, 70, confidence=0.42)],
        [raw(0, 66, confidence=0.49), raw(0, 78, confidence=0.6)],
    ):
        assert remove_ghosts(real) == real


def test_a_quiet_recording_keeps_its_notes() -> None:
    quiet = [raw(i * 250, 50 + i, confidence=0.2) for i in range(8)]
    assert len(remove_ghosts(quiet)) == 8


def test_odd_values_are_ignored() -> None:
    nan = float("nan")
    broken = [RawNote(nan, 10, 60, 1), RawNote(0, nan, 60, 1), RawNote(500, 100, 60, 1)]
    assert quantize_notes(broken, even_bars(1)) == []
    assert snap_chords([RawChord(nan, 1, "C", 1)], even_bars(1)) == []


def test_random_notes_stay_inside_their_bars() -> None:
    rng = random.Random(5)
    bars = even_bars(8, numerator=6, denominator=8, beat_ms=230)
    notes = [
        raw(rng.uniform(-500, 13_000), rng.randint(20, 100), rng.uniform(1, 5000))
        for _ in range(800)
    ]
    result = quantize_notes(notes, bars)
    assert result
    for note in result:
        assert note.tick % 240 == 0
        assert note.duration_ticks > 0
        assert note.tick + note.duration_ticks <= 2880
    assert len({(n.bar, n.tick, n.midi) for n in result}) == len(result)


def test_chords_change_on_beats_and_split_at_bar_lines() -> None:
    chords = [RawChord(0, 2540, "G", 0.9), RawChord(2540, 4000, "D/F#", 0.7)]
    events = snap_chords(chords, even_bars(2))
    assert [(e.symbol, e.bar, e.tick, e.durationTicks) for e in events] == [
        ("G", 0, 0, 3840),
        ("G", 1, 0, 960),
        ("D/F#", 1, 960, 2880),
    ]


def test_repeated_detections_of_a_chord_are_joined() -> None:
    chords = [RawChord(0, 1000, "Am", 0.5), RawChord(1000, 2000, "Am", 0.9)]
    (event,) = snap_chords(chords, even_bars(1))
    assert event.confidence == 0.9


def test_a_label_we_cannot_show_becomes_no_chord() -> None:
    (event,) = snap_chords([RawChord(0, 2000, "C major?", 0.9)], even_bars(1))
    assert event.symbol == "N.C."


def test_a_note_halfway_goes_to_the_stronger_place() -> None:
    # 65 ms is a little past the middle between the beat and the first sixteenth.
    assert [n.tick for n in quantize_notes([raw(65, 60)], even_bars(1))] == [0]
    assert [n.tick for n in quantize_notes([raw(80, 60)], even_bars(1))] == [240]
