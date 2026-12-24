# ruff: noqa: S311 - random test data, not secrets

import random
import time

import pytest
from music.music_checks import written

from fretsight_worker.contracts import Tuning
from fretsight_worker.music.fretting import Placed, Pluck, place
from fretsight_worker.music.hand import MAX_REACH
from fretsight_worker.music.positions import Guide
from fretsight_worker.music.tunings import PRESETS, STANDARD

EIGHTH = 480


def line(*midis: int | tuple[int, ...], length: int = EIGHTH, ring: int = 0) -> list[Pluck]:
    """One note or chord per eighth."""
    groups = [m if isinstance(m, tuple) else (m,) for m in midis]
    placed = [(i * EIGHTH, midi) for i, group in enumerate(groups) for midi in group]
    return [Pluck(k, at, at + length + ring, midi) for k, (at, midi) in enumerate(placed)]


def positions(placed: Placed) -> list[tuple[int, int]]:
    """(string, fret) in the order the notes were given."""
    return [(p.string, p.fret) for _, p in sorted(placed.by_key.items())]


def test_an_open_chord_is_played_in_open_position() -> None:
    c_major = place(line((64, 60, 55, 52, 48)), STANDARD, 0)
    assert positions(c_major) == [(1, 0), (2, 1), (3, 0), (4, 2), (5, 3)]


@pytest.mark.parametrize(
    ("scale", "strings"),
    [
        ((48, 50, 52, 53, 55, 57, 59, 60), (5, 4, 4, 4, 3, 3, 2, 2)),
        ((43, 45, 47, 48, 50, 52, 54, 55, 57, 59, 60, 62), (6, 5, 5, 5, 4, 4, 4, 3, 3, 2, 2, 2)),
        ((40, 43, 45, 47, 50, 52, 55, 57, 59, 62, 64, 67), (6, 6, 5, 5, 4, 4, 3, 3, 2, 2, 1, 1)),
    ],
    ids=["C major", "G major", "E minor pentatonic"],
)  # fmt: skip
def test_a_scale_stays_in_open_position(scale: tuple[int, ...], strings: tuple[int, ...]) -> None:
    for up, expected in ((scale, strings), (scale[::-1], strings[::-1])):
        assert tuple(string for string, _ in positions(place(line(*up), STANDARD, 0))) == expected


@pytest.mark.parametrize(
    ("pitches", "strings"),
    [
        ((48, 64), (5, 1)),
        ((43, 67), (6, 1)),
        ((45, 60), (5, 2)),
        ((43, 59), (6, 2)),
        ((50, 66), (4, 1)),
        ((48, 60, 64), (5, 2, 1)),
        ((40, 56, 64), (6, 3, 1)),
        ((50, 62, 66), (4, 2, 1)),
    ],
)
def test_a_pinch_keeps_the_melody_on_a_thin_string(
    pitches: tuple[int, ...], strings: tuple[int, ...]
) -> None:
    """Players of GuitarSet strum compact chords. Fingerstyle must not be bent to fit that."""
    placed = place(line(pitches), STANDARD, 0)
    assert tuple(string for string, _ in positions(placed)) == strings


@pytest.mark.parametrize(
    ("pitches", "frets"),
    [
        ((40, 60, 65), "0xxx11"),
        ((43, 48, 60), "33xx1x"),
        ((53, 59, 62), "xx343x"),
        ((48, 62, 67), "x3xx33"),
        ((48, 55, 64), "x3x0x0"),
        ((50, 57, 66), "xx02x2"),
    ],
)
def test_three_note_chords_are_played_near_the_nut(pitches: tuple[int, ...], frets: str) -> None:
    played = {p.string: p.fret for p in place(line(pitches), STANDARD, 0).by_key.values()}
    assert written([played.get(string) for string in range(1, 7)]) == frets


def test_neighbouring_frets_are_easier_than_a_wide_grip() -> None:
    # E and high C at frets 9 and 8, not at 5 and 8.
    assert positions(place(line(57, (64, 72)), STANDARD, 0)) == [(4, 7), (3, 9), (1, 8)]


def test_a_note_struck_again_stays_on_its_string() -> None:
    placed = positions(place(line(57, (43, 57, 71)), STANDARD, 0))
    assert placed[0] == placed[2] == (4, 7)


def test_the_hand_shifts_where_there_is_time() -> None:
    # Fifth position, one note that both positions have, then open position.
    def middle(first_gap: int, second_gap: int) -> int:
        notes = [Pluck(i, 0, 240, m) for i, m in enumerate((45, 52, 57, 61, 64, 69))]
        between, last = first_gap, first_gap + second_gap
        notes.append(Pluck(6, between, between + 240, 62))
        notes += [Pluck(7 + i, last, last + 240, m) for i, m in enumerate((41, 48, 53, 57, 60, 65))]
        return place(notes, STANDARD, 0).by_key[6].fret

    assert middle(240, 3840) > middle(3840, 240)


def test_a_repeated_chord_keeps_its_fingering() -> None:
    # An A7 at the fifth fret, then the same D twice. There is more time to move after the first.
    a7, d, unknown = (45, 52, 55, 61), (50, 57, 62, 66), (None,) * 4
    notes = [
        Pluck(len(group) * 10 + i + at, at, at + 240, midi, string=string)
        for at, group, strings in ((0, a7, (6, 5, 4, 3)), (240, d, unknown), (1920, d, unknown))
        for i, (midi, string) in enumerate(zip(group, strings, strict=True))
    ]  # fmt: skip
    placed = place(notes, STANDARD, 0).by_key
    first, again = ([placed[n.key] for n in notes if n.start == at] for at in (240, 1920))
    assert first == again


def test_open_strings_ring_under_a_melody_on_the_fifth_fret() -> None:
    # From a folk picking take in G: the open G and B sound on under the melody.
    picked = line((40, 59, 66), 59, (55, 69), 59, (43, 59, 66))
    placed = place(picked, STANDARD, 0).by_key
    played = {n.midi: (placed[n.key].string, placed[n.key].fret) for n in picked}
    assert played == {40: (6, 0), 59: (2, 0), 66: (1, 2), 55: (3, 0), 69: (1, 5), 43: (6, 3)}


def test_the_hand_stays_put_for_a_passage_up_the_neck() -> None:
    # A minor pentatonic at the fifth fret, with the high notes that force the position.
    placed = place(line(72, 69, 67, 64, 62, 60, 72, 69, 67), STANDARD, 0)
    frets = [fret for _, fret in positions(placed) if fret]
    assert max(frets) - min(frets) < MAX_REACH


def test_ringing_notes_get_their_own_strings() -> None:
    arpeggio = place(line(45, 52, 57, 60, 64, 60, 57, 52, ring=8 * EIGHTH), STANDARD, 0)
    strings = {}
    for note, placement in zip(
        line(45, 52, 57, 60, 64, 60, 57, 52), positions(arpeggio), strict=True
    ):
        strings.setdefault(placement[0], set()).add(note.midi)
    assert all(len(pitches) == 1 for pitches in strings.values())


def test_a_held_chord_shape_decides_between_equal_positions() -> None:
    shape = (3, 3, 4, 5, 5, 3)  # G barre at the third fret.
    guided = place(line(59, 62, 59, 62), STANDARD, 0, lambda _: Guide(shape, 1.0))
    assert positions(guided) == [(3, 4), (2, 3), (3, 4), (2, 3)]


def test_a_string_hint_is_followed_when_it_is_playable() -> None:
    hinted = [Pluck(0, 0, EIGHTH, 64, string=2), Pluck(1, EIGHTH, 960, 62, string=2)]
    assert positions(place(hinted, STANDARD, 0)) == [(2, 5), (2, 3)]


def test_a_hint_never_makes_a_note_unplayable() -> None:
    impossible = [Pluck(0, 0, EIGHTH, 40, string=1)]
    assert positions(place(impossible, STANDARD, 0)) == [(6, 0)]


def test_notes_outside_the_guitar_move_by_octaves() -> None:
    placed = place(line(28, 100), STANDARD, 0)
    assert [p.midi for _, p in sorted(placed.by_key.items())] == [40, 88]
    assert placed.moved == {0, 1}
    assert not placed.dropped


def test_a_folded_note_that_doubles_another_is_dropped() -> None:
    placed = place(line((40, 28)), STANDARD, 0)
    assert placed.dropped == {1}
    assert positions(placed) == [(6, 0)]


def test_impossible_clusters_lose_inner_notes_first() -> None:
    placed = place(line((40, 41, 42, 43, 44, 45, 46, 47, 76)), STANDARD, 0)
    kept = {p.midi for p in placed.by_key.values()}
    assert {40, 76} <= kept
    assert len(kept) + len(placed.dropped) == 9


def test_edited_notes_survive_a_cluster() -> None:
    cluster = [Pluck(0, 0, 480, 40, 0.9), Pluck(1, 0, 480, 41, 2.5), Pluck(2, 0, 480, 42, 0.9)]
    assert 1 in place(cluster, STANDARD, 0).by_key


def test_nothing_in_nothing_out() -> None:
    placed = place([], STANDARD, 0)
    assert placed.by_key == {}
    assert placed.cost == 0


def random_notes(rng: random.Random, count: int) -> list[Pluck]:
    at = 0
    notes = []
    for key in range(count):
        at += rng.choice([0, 0, 240, 480, 960])
        midi = rng.choice([rng.randint(38, 84), rng.randint(0, 127)])
        hint = rng.choice([None, None, rng.randint(1, 6)])
        notes.append(Pluck(key, at, at + rng.randint(1, 4000), midi, rng.random(), hint))
    return notes


@pytest.mark.parametrize("seed", range(60))
def test_any_input_in_any_setup_is_playable_and_accounted_for(seed: int) -> None:
    rng = random.Random(seed)
    odd = Tuning(id="custom", name="Odd", strings=[rng.randint(24, 84) for _ in range(6)])
    tuning = rng.choice([*PRESETS, odd])
    capo = rng.randint(0, 11)
    notes = random_notes(rng, rng.randint(1, 60))
    placed = place(notes, tuning, capo)

    assert placed == place(list(reversed(notes)), tuning, capo)
    assert set(placed.by_key) | placed.dropped == {n.key for n in notes}
    assert not set(placed.by_key) & placed.dropped
    by_start: dict[int, list] = {}
    for note in notes:
        placement = placed.by_key.get(note.key)
        if placement is None:
            continue
        assert placement.midi == tuning.strings[placement.string - 1] + capo + placement.fret
        assert 0 <= placement.fret <= 24 - capo
        assert (placement.midi - note.midi) % 12 == 0
        assert (placement.midi == note.midi) == (note.key not in placed.moved)
        by_start.setdefault(note.start, []).append(placement)
    for group in by_start.values():
        assert len({p.string for p in group}) == len(group)
        fretted = [p.fret for p in group if p.fret]
        assert not fretted or max(fretted) - min(fretted) < MAX_REACH


def test_a_dense_four_minute_song_is_fast() -> None:
    rng = random.Random(1)
    notes = [
        Pluck(i * 3 + n, i * 240, i * 240 + 700, rng.randint(40, 76))
        for i in range(1900)
        for n in range(3)
    ]
    start = time.perf_counter()
    place(notes, STANDARD, 0)
    assert time.perf_counter() - start < 5


def test_a_ringing_note_is_not_cut_off_by_its_neighbour() -> None:
    # B and C both lie best on the second string, but then the B stops.
    short = positions(place(line(59, 60), STANDARD, 0))
    ringing = positions(place(line(59, 60, ring=4 * EIGHTH), STANDARD, 0))
    assert [string for string, _ in short] == [2, 2]
    assert len({string for string, _ in ringing}) == 2
