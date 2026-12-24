from dataclasses import replace

import pytest
from music.music_checks import demo_song, grid_problems, tab_problems

from fretsight_worker.contracts import Arrangement, Interpretation, Request
from fretsight_worker.music.arrange import arrange
from fretsight_worker.music.rearrange import grid_notes, rearrange
from fretsight_worker.music.score import Score, build_score
from fretsight_worker.types import BeatGrid, RawChord, RawNote

BEAT = 500.0
START = 1000.0
"""The first beat, so there is one filler bar in front of the music."""
GRID = BeatGrid([START + i * BEAT for i in range(32)], [START + i * BEAT for i in range(0, 32, 4)])
END = START + 32 * BEAT
MEASURED = [
    RawChord(START + i * 4 * BEAT, START + (i + 1) * 4 * BEAT, symbol, 0.8)
    for i, symbol in enumerate(["G", "D", "Em", "C"] * 2)
]


def note(beat: float, midi: int, confidence: float = 0.8, beats: float = 1) -> RawNote:
    return RawNote(START + beat * BEAT, START + (beat + beats) * BEAT - 20, midi, confidence)


NOTES = [note(i, midi) for i, midi in enumerate([55, 59, 62, 67] * 8)]


def interpretation(**fields) -> Interpretation:
    empty = {"chords": [], "falseNotes": [], "sections": [], "tuningHint": None, "style": None}
    return Interpretation.model_validate(empty | fields)


def score_of(
    read: Interpretation | None, notes: list[RawNote] = NOTES, chords: list[RawChord] = MEASURED
) -> Score:
    score = build_score(GRID, chords, notes, END + 1000, interpretation=read)
    problems = grid_problems(score.bars, score.sync_points)
    for arrangement in score.arrangements:
        problems += tab_problems(arrangement, score.bars, score.tuning, score.capo)
    assert problems == []
    return score


def names(score: Score) -> list[tuple[str, int, int]]:
    return [(s.name, s.startBar, s.endBar) for s in score.sections]


def test_nothing_to_say_changes_nothing() -> None:
    assert score_of(interpretation()) == score_of(None)


def test_its_chords_replace_the_measured_ones() -> None:
    read = interpretation(
        chords=[{"startBeat": 0, "symbol": "G"}, {"startBeat": 6, "symbol": "Cadd9"}]
    )
    chords = score_of(read).chords
    assert [(c.symbol, c.bar, c.tick, c.durationTicks) for c in chords[:3]] == [
        ("G", 1, 0, 3840),
        ("G", 2, 0, 1920),
        ("Cadd9", 2, 1920, 1920),
    ]
    assert {c.symbol for c in chords[3:]} == {"Cadd9"}
    # The last chord holds until the music ends, not into the silence behind it.
    assert (chords[-1].bar, chords[-1].tick + chords[-1].durationTicks) == (8, 3840)


def test_a_chord_that_was_also_measured_is_more_certain() -> None:
    read = interpretation(
        chords=[{"startBeat": 0, "symbol": "G7"}, {"startBeat": 4, "symbol": "F#m"}]
    )
    chords = score_of(read).chords
    assert chords[0].confidence == 0.8  # Measured as G.
    assert chords[1].confidence == 0.5  # Measured as D.


def test_chords_in_any_order_and_on_impossible_beats_are_survived() -> None:
    read = interpretation(
        chords=[
            {"startBeat": 900, "symbol": "Bb"},
            {"startBeat": 4, "symbol": "D"},
            {"startBeat": 0, "symbol": "G"},
        ]
    )
    assert [c.symbol for c in score_of(read).chords[:2]] == ["G", "D"]
    assert "Bb" not in {c.symbol for c in score_of(read).chords}


def test_false_notes_are_dropped_by_their_place_in_the_input() -> None:
    ghost = note(1.5, 79)
    notes = [NOTES[0], ghost, *NOTES[1:]]
    assert 79 in pitches(score_of(None, notes))
    read = score_of(interpretation(falseNotes=[1, 999]), notes)
    assert 79 not in pitches(read)
    assert len(pitches(read)) == len(NOTES)


def test_a_quiet_octave_it_did_not_call_false_stays() -> None:
    # Our own filter takes this for an overtone. The interpretation looked at it and kept it.
    notes = [*NOTES, note(0, 67, confidence=0.4)]
    assert pitches(score_of(None, notes)).count(67) == 8
    read = interpretation(falseNotes=[4])
    assert pitches(score_of(read, notes)).count(67) == 9


def pitches(score: Score) -> list[int]:
    return [n.midi for bar in score.arrangements[0].bars for beat in bar.beats for n in beat.notes]


def test_its_sections_get_their_names() -> None:
    read = interpretation(
        sections=[
            {"startBeat": 0, "name": "Verse"},
            {"startBeat": 16, "name": "  Chorus "},
            {"startBeat": 24, "name": "   "},
        ]
    )
    # The silent bar in front belongs to the verse.
    assert names(score_of(read)) == [("Verse", 0, 5), ("Chorus", 5, 10)]


def test_a_section_that_starts_with_a_pickup_starts_at_the_bar_line() -> None:
    read = interpretation(
        sections=[{"startBeat": 0, "name": "Verse"}, {"startBeat": 15, "name": "Chorus"}]
    )
    assert names(score_of(read)) == [("Verse", 0, 5), ("Chorus", 5, 10)]


def test_music_before_the_first_section_is_an_intro() -> None:
    read = interpretation(sections=[{"startBeat": 8, "name": "Verse"}])
    assert names(score_of(read)) == [("Intro", 0, 3), ("Verse", 3, 10)]


def test_a_tuning_hint_is_a_small_bonus_with_its_reason() -> None:
    reason = "The ringing G and B sound like open strings"
    hint = {"tuningId": "standard", "capo": 2, "reason": reason}
    plain, hinted = score_of(None), score_of(interpretation(tuningHint=hint))

    def capo_two(score: Score) -> float:
        return next(s.score for s in score.suggestions if (s.tuning.id, s.capo) == ("standard", 2))

    shown = next(s for s in hinted.suggestions if s.capo == 2 and s.tuning.id == "standard")
    assert shown.reasons[0] == reason
    assert all(reason not in s.reasons for s in hinted.suggestions if s is not shown)
    # Open G, D, Em and C stay far easier than what the hint says, so it does not decide.
    assert (hinted.tuning.id, hinted.capo) == (plain.tuning.id, plain.capo) == ("standard", 0)
    assert capo_two(hinted) < hinted.suggestions[0].score


def test_a_tuning_hint_decides_between_equals() -> None:
    chords = [
        replace(c, symbol=s) for c, s in zip(MEASURED, ["F", "C", "Bb", "F"] * 2, strict=True)
    ]
    first, second, *_ = score_of(None, [], chords).suggestions
    assert first.score - second.score < 5
    hint = {"tuningId": second.tuning.id, "capo": second.capo, "reason": "It sounds like it"}
    chosen = score_of(interpretation(tuningHint=hint), [], chords)
    assert (chosen.tuning.id, chosen.capo) == (second.tuning.id, second.capo)


@pytest.mark.parametrize(("tuning", "capo"), [("nashville", 0), ("standard", 11)])
def test_a_hint_we_cannot_use_is_ignored(tuning: str, capo: int) -> None:
    hint = {"tuningId": tuning, "capo": capo, "reason": "Because"}
    assert score_of(interpretation(tuningHint=hint)).suggestions == score_of(None).suggestions


def strums(at: list[float]) -> list[RawNote]:
    return [
        note(bar * 4 + beat, midi, beats=0.4)
        for bar in range(8)
        for beat in at
        for midi in (55, 59, 62, 67)
    ]


def test_a_strummed_song_keeps_its_rhythm_in_the_strumming_version() -> None:
    rhythm = [0, 1.5, 2, 3.5]
    bass = [note(bar * 4 + 3, 43) for bar in range(8)]  # One note is not a strum.
    score = score_of(interpretation(style="strumming"), [*strums(rhythm), *bass])
    picking, strumming = score.arrangements[1:]
    for bar in strumming.bars[1:9]:
        assert [(b.tick / 960, b.strum) for b in bar.beats] == [
            (0, "down"), (1.5, "up"), (2, "down"), (3.5, "up"),
        ]  # fmt: skip
    # Picking is the side dish here: one note per beat.
    assert all(len(bar.beats) == 4 for bar in picking.bars[1:9])
    assert all(len(beat.notes) == 1 for bar in picking.bars for beat in bar.beats)


def test_a_fingerpicked_song_keeps_its_melody_in_the_picking_version() -> None:
    # Chord tones only, so the plain version cannot tell the tune from the accompaniment.
    tune = [62, 67, 62, 67]
    notes = [note(bar * 4 + i, midi) for bar in range(8) for i, midi in enumerate(tune)]
    chords = [replace(c, symbol="G") for c in MEASURED]

    def tops(score: Score) -> list[int]:
        beats = score.arrangements[1].bars[1].beats
        return [max(n.midi for n in b.notes) for b in beats if b.tick % 960 == 0]

    assert tops(score_of(None, notes, chords)) != tune
    score = score_of(interpretation(style="fingerpicking"), notes, chords)
    assert tops(score) == tune
    strokes = [(b.tick // 960, b.strum) for b in score.arrangements[2].bars[1].beats]
    assert strokes == [(i, "down") for i in range(4)]


def test_the_richer_picking_version_has_more_to_play() -> None:
    # Five attacks in a bar: not enough for a pattern in eighths, unless picking is the point.
    notes = [note(bar * 4 + at, 55) for bar in range(8) for at in (0, 1, 1.5, 2, 3)]

    def attacks(style: str | None) -> int:
        return len(score_of(interpretation(style=style), notes).arrangements[1].bars[1].beats)

    assert (attacks("strumming"), attacks(None), attacks("fingerpicking")) == (4, 4, 8)


@pytest.mark.parametrize("style", ["strumming", "fingerpicking", None])
def test_another_capo_keeps_the_style(style: str | None) -> None:
    song = demo_song()
    arranged = arrange(
        grid_notes(song.arrangements[0].bars), song.chords, song.bars, song.tuning, 2, style=style
    )
    song.arrangements = arranged.arrangements
    moved = rearrange(song, Request(tuning=song.tuning, capo=0, transpose=0))

    def rhythm(version: Arrangement) -> list:
        return [
            version.name,
            *((b.id, b.durationTicks, b.strum) for bar in version.bars for b in bar.beats),
        ]

    for before, after in zip(song.arrangements, moved.arrangements, strict=True):
        assert rhythm(after) == rhythm(before)


def test_a_mixed_style_is_like_no_style() -> None:
    assert score_of(interpretation(style="mixed")) == score_of(None)
