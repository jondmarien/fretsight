# ruff: noqa: S311 - random test data, not secrets

import random
import time

import pytest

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


def test_a_scale_stays_in_open_position() -> None:
    placed = place(line(48, 50, 52, 53, 55, 57, 59, 60), STANDARD, 0)
    assert positions(placed) == [(5, 3), (4, 0), (4, 2), (4, 3), (3, 0), (3, 2), (2, 0), (2, 1)]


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
    pitches = frozenset(o + f for o, f in zip(STANDARD.strings, shape, strict=True))
    guided = place(line(59, 62, 59, 62), STANDARD, 0, lambda _: Guide(shape, pitches, 1.0))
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
