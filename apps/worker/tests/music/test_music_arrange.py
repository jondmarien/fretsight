from music.music_checks import chord, demo_song, even_bars, grid_note, tab_problems, written

from fretsight_worker.contracts import Arrangement, Request, SongAnalysis
from fretsight_worker.music.arrange import arrange
from fretsight_worker.music.guide import fit_shapes, guide_for
from fretsight_worker.music.rearrange import rearrange
from fretsight_worker.music.tab import plucks
from fretsight_worker.music.timeline import bar_starts
from fretsight_worker.music.tunings import STANDARD


def by_id(arranged, name: str) -> Arrangement:
    return next(a for a in arranged.arrangements if a.id == name)


def strokes(arrangement: Arrangement, bar: int = 0) -> list[tuple[int, str | None]]:
    return [(beat.tick // 480, beat.strum) for beat in arrangement.bars[bar].beats]


def test_all_three_versions_cover_every_bar() -> None:
    bars = even_bars(4)
    chords = [chord(symbol, bar) for bar, symbol in enumerate(["G", "D", "Em", "C"])]
    notes = [
        grid_note(midi, bar, step * 480)
        for bar in range(4)
        for step, midi in enumerate((55, 59, 62))
    ]
    arranged = arrange(notes, chords, bars, STANDARD, 0)
    assert [a.id for a in arranged.arrangements] == [
        "original",
        "simple-picking",
        "simple-strumming",
    ]
    for arrangement in arranged.arrangements:
        assert tab_problems(arrangement, bars, STANDARD, 0) == []
    assert [written(c.shape) for c in arranged.chords] == ["320003", "xx0232", "022000", "x32010"]


def test_picking_is_thumb_index_middle_ring_over_the_held_shape() -> None:
    arranged = arrange([], [chord("C")], even_bars(1), STANDARD, 0)
    beats = by_id(arranged, "simple-picking").bars[0].beats
    played = [(n.finger, n.string, n.fret) for beat in beats for n in beat.notes]
    assert played == [
        ("p", 5, 3), ("i", 3, 0), ("m", 2, 1), ("a", 1, 0),
        ("p", 4, 2), ("i", 3, 0), ("m", 2, 1), ("a", 1, 0),
    ]  # fmt: skip


def test_the_thumb_plays_the_new_bass_when_the_chord_changes() -> None:
    chords = [chord("G", ticks=1920), chord("C", tick=1920, ticks=1920)]
    beats = by_id(arrange([], chords, even_bars(1), STANDARD, 0), "simple-picking").bars[0].beats
    (first, *_), (middle, *_) = beats[0].notes, beats[4].notes
    assert (first.finger, first.midi % 12) == ("p", 7)
    assert (middle.finger, middle.midi % 12) == ("p", 0)


def test_a_clear_melody_stays_on_top() -> None:
    tune = [60, 62, 64, 65]
    notes = [grid_note(midi, 0, i * 960, 960) for i, midi in enumerate(tune)]
    beats = (
        by_id(arrange(notes, [chord("C")], even_bars(1), STANDARD, 0), "simple-picking")
        .bars[0]
        .beats
    )
    on_the_beat = [beat for beat in beats if beat.tick % 960 == 0]
    assert [max(n.midi for n in beat.notes) for beat in on_the_beat] == tune


def test_the_strum_fits_the_meter() -> None:
    four = arrange([], [chord("G")], even_bars(1), STANDARD, 0)
    assert strokes(by_id(four, "simple-strumming")) == [
        (0, "down"), (2, "down"), (3, "up"), (5, "up"), (6, "down"), (7, "up"),
    ]  # fmt: skip
    waltz = arrange([], [chord("G", ticks=2880)], even_bars(1, 3), STANDARD, 0)
    assert strokes(by_id(waltz, "simple-strumming")) == [
        (0, "down"), (2, "down"), (3, "up"), (4, "down"), (5, "up"),
    ]  # fmt: skip
    six_eight = arrange([], [chord("G", ticks=2880)], even_bars(1, 6, 8, 250), STANDARD, 0)
    assert strokes(by_id(six_eight, "simple-strumming")) == [(0, "down"), (3, "down"), (5, "up")]


def test_every_chord_change_gets_a_down_stroke() -> None:
    chords = [chord("G", ticks=1920), chord("C", tick=1920, ticks=1920)]
    strum = by_id(arrange([], chords, even_bars(1), STANDARD, 0), "simple-strumming")
    assert (4, "down") in strokes(strum)


def test_fast_songs_are_strummed_in_quarters() -> None:
    fast = arrange([], [chord("G")], even_bars(1, beat_ms=300), STANDARD, 0)
    assert strokes(by_id(fast, "simple-strumming")) == [(i, "down") for i in (0, 2, 4, 6)]


def test_the_strumming_pattern_survives_a_tempo_near_the_limit() -> None:
    # Eighths of 185 and 195 ms, on both sides of the limit.
    bars = even_bars(8, beat_ms=380)
    at = 0.0
    for i, bar in enumerate(bars):
        beat = 370 if i % 2 else 390
        beats = [at + k * beat for k in range(4)]
        bars[i] = bar.model_copy(update={"startMs": at, "beatsMs": beats, "endMs": at + 4 * beat})
        at += 4 * beat
    chords = [chord("G", bar) for bar in range(8)]
    strum = by_id(arrange([], chords, bars, STANDARD, 0), "simple-strumming")
    assert len({tuple(strokes(strum, bar)) for bar in range(8)}) == 1


def test_picking_is_never_much_busier_than_the_song() -> None:
    # Four notes in a bar: a pattern in eighths would be twice the work.
    notes = [grid_note(midi, 0, i * 960, 960) for i, midi in enumerate((48, 55, 60, 55))]
    calm = by_id(arrange(notes, [chord("C")], even_bars(1), STANDARD, 0), "simple-picking")
    assert [(b.tick // 960, b.notes[0].finger) for b in calm.bars[0].beats] == [
        (0, "p"), (1, "i"), (2, "m"), (3, "a"),
    ]  # fmt: skip


def test_fast_songs_are_picked_in_quarters() -> None:
    fast = arrange([], [chord("C")], even_bars(1, beat_ms=430), STANDARD, 0)
    assert len(by_id(fast, "simple-picking").bars[0].beats) == 4


def test_bars_without_a_chord_keep_bass_and_melody_in_the_picking_version() -> None:
    notes = [grid_note(midi) for midi in (40, 47, 52, 64)]
    arranged = arrange(notes, [chord("N.C.")], even_bars(1), STANDARD, 0)
    (beat,) = by_id(arranged, "simple-picking").bars[0].beats
    assert sorted(n.midi for n in beat.notes) == [40, 64]
    assert by_id(arranged, "simple-strumming").bars[0].beats == []
    assert arranged.chords[0].shape is None


def test_silent_bars_stay_empty() -> None:
    bars = [bar.model_copy(update={"filler": True}) for bar in even_bars(1)]
    arranged = arrange([], [chord("G")], bars, STANDARD, 0)
    assert all(a.bars[0].beats == [] for a in arranged.arrangements)


def test_a_note_that_outlasts_its_beat_rings() -> None:
    notes = [grid_note(48, ticks=3840), grid_note(55, tick=480, ticks=480)]
    bar = by_id(arrange(notes, [], even_bars(1), STANDARD, 0), "original").bars[0]
    assert [beat.notes[0].letRing for beat in bar.beats] == [True, False]
    assert [beat.durationTicks for beat in bar.beats] == [480, 480]


def test_what_was_changed_is_reported() -> None:
    arranged = arrange(
        [grid_note(28), *map(grid_note, range(60, 68))], [], even_bars(1), STANDARD, 0
    )
    moved, dropped = arranged.warnings
    assert moved.startswith("1 of 9 notes are outside the range")
    assert "were left out" in dropped


def test_the_demo_song_gets_its_own_fingering_back() -> None:
    """The demo was written by hand, so it is the fingering a player expects."""
    song = demo_song()
    lower = rearrange(song, Request(tuning=song.tuning, capo=0, transpose=-2))
    assert fingering(lower) == fingering(song)


def fingering(song: SongAnalysis) -> list[tuple[int, int]]:
    beats = [beat for bar in song.arrangements[0].bars for beat in bar.beats]
    return [(note.string, note.fret) for beat in beats for note in beat.notes]


def test_a_fingerstyle_bar_gets_right_hand_fingers() -> None:
    notes = [grid_note(midi, 0, i * 480) for i, midi in enumerate((48, 55, 60, 64))]
    bar = by_id(arrange(notes, [chord("C")], even_bars(1), STANDARD, 0), "original").bars[0]
    assert [beat.notes[0].finger for beat in bar.beats] == ["p", "i", "m", "a"]


def test_the_diagram_is_the_shape_that_was_played() -> None:
    barre = [grid_note(midi) for midi in (43, 50, 55, 59, 62, 67)]
    high = [grid_note(midi) for midi in (55, 62, 67, 71)]
    for notes, shape in ((barre, "355433"), (high, "xx5787"), ([], "320003")):
        assert written(arrange(notes, [chord("G")], even_bars(1), STANDARD, 0).chords[0].shape) in {
            shape, "x" + shape[1:],
        }  # fmt: skip


def test_only_notes_of_the_chord_are_pulled_towards_its_shape() -> None:
    bars = even_bars(2)
    chords = [chord("G", 0), chord("G", 1)]
    inside = [grid_note(midi, 0, i * 960) for i, midi in enumerate((43, 55, 59, 67))]
    riff = [grid_note(midi, 1, i * 960) for i, midi in enumerate((56, 58, 61, 63))]
    starts = bar_starts(bars)
    notes = plucks([*inside, *riff], starts)
    guide_at = guide_for(fit_shapes(chords, starts, notes, STANDARD, 0), starts, notes, STANDARD, 0)
    held = guide_at(0)
    assert held is not None
    assert held.weight >= 0.9
    assert guide_at(starts[1]) is None
