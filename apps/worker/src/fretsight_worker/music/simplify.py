"""Two easier versions that keep the harmony: a picking pattern and a strumming pattern.

Both hold one easy shape per chord and only use eighth notes, or quarter notes when the song is
too fast for that.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import groupby
from typing import Literal

from fretsight_worker.contracts import (
    Arrangement,
    Bar,
    ChordEvent,
    TabBar,
    TabBeat,
    TabNote,
    Tuning,
)
from fretsight_worker.music.hand import COMFORTABLE_REACH, grip
from fretsight_worker.music.tab import Finger
from fretsight_worker.music.timeline import ChordTrack, bar_starts, bar_ticks
from fretsight_worker.music.voicings import Voicing, easy_voicing
from fretsight_worker.types import TICKS_PER_QUARTER

type Stroke = Literal["down", "up"]

_EIGHTH = TICKS_PER_QUARTER // 2
_FASTEST_STEP_MS = 190.0
"""Faster eighths than this (about 158 BPM) become quarters."""
_UP_STROKE_STRINGS = 4
"""An up stroke only brushes the thin strings."""
_CLEAR_MELODY = 0.5
"""Confidence a melody note needs to be kept."""

_SYNCOPATED: tuple[tuple[int, Stroke], ...] = (
    (0, "down"), (2, "down"), (3, "up"), (5, "up"), (6, "down"), (7, "up"),
)  # fmt: skip
"""Down, down-up, up-down-up: the folk strum, for a 4/4 bar on one chord."""
_STRAIGHT: dict[int, tuple[tuple[int, Stroke], ...]] = {
    1: ((0, "down"),),
    2: ((0, "down"),),
    3: ((0, "down"), (2, "down")),
    4: ((0, "down"), (2, "down"), (3, "up")),
    6: ((0, "down"), (2, "down"), (3, "up"), (4, "down"), (5, "up")),
}
_COMPOUND: dict[int, tuple[tuple[int, Stroke], ...]] = {
    1: ((0, "down"),),
    2: ((0, "down"),),
    3: ((0, "down"), (2, "up")),
    6: ((0, "down"), (3, "down"), (5, "up")),
}
_PICKING: dict[int, tuple[Finger, ...]] = {
    1: ("p",),
    2: ("p", "i"),
    3: ("p", "i", "m"),
    4: ("p", "i", "m", "a"),
    6: ("p", "i", "m", "a", "m", "i"),
}


@dataclass(frozen=True)
class _Guitar:
    tuning: Tuning
    capo: int

    def open_pitch(self, string: int) -> int:
        return self.tuning.strings[string - 1] + self.capo

    def note(self, beat_id: str, string: int, fret: int, finger: Finger | None) -> TabNote:
        return TabNote(
            id=f"{beat_id}-{string}",
            string=string,
            fret=fret,
            midi=self.open_pitch(string) + fret,
            confidence=1,
            finger=finger,
            technique=None,
            letRing=True,
            edited=False,
        )


@dataclass(frozen=True)
class _Pulse:
    step: int
    """Ticks between two notes of a pattern."""
    compound: bool
    """6/8 and friends, felt in threes."""

    def groups(self, steps: int) -> list[int]:
        """Split a stretch into lengths that have a pattern."""
        if self.compound:
            sixes, rest = divmod(steps, 6)
            tail = [3, rest - 3] if rest > 3 else [rest]
            sizes = [6] * sixes + tail
        else:
            # Six straight eighths are a 3/4 bar, not four and a stray two.
            head = [6] if steps % 4 == 2 and steps > 2 else []
            fours, rest = divmod(steps - sum(head), 4)
            sizes = head + [4] * fours + [rest]
        return [size for size in sizes if size]


@dataclass(frozen=True)
class _Stretch:
    """Part of a bar on one chord."""

    tick: int
    steps: int
    shape: Voicing


def simple_picking(
    original: Sequence[TabBar],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    tuning: Tuning,
    capo: int,
) -> Arrangement:
    """Thumb on the bass, then i-m-a over the held chord, with the melody on top where it is clear.

    Bars without a chord keep the bass and top notes of the original.
    """
    guitar = _Guitar(tuning, capo)
    result = []
    for bar, pulse, stretches in _by_bar(chords, bars, tuning, capo):
        prefix = f"p-{bar.index}"
        if not stretches:
            result.append(
                TabBar(index=bar.index, beats=_thinned(original[bar.index], pulse, bar, prefix))
            )
            continue
        melody = _melody(original[bar.index], pulse)
        plan: list[tuple[int, list[tuple[int, int, Finger]]]] = []
        for stretch in stretches:
            plan += _pick(stretch, pulse, melody, guitar)
        beats = [
            TabBeat(
                id=f"{prefix}-{tick}",
                tick=tick,
                durationTicks=end - tick,
                strum=None,
                notes=[
                    guitar.note(f"{prefix}-{tick}", string, fret, finger)
                    for string, fret, finger in notes
                ],
            )
            for (tick, notes), end in zip(plan, _ends(plan, stretches, pulse), strict=True)
        ]
        result.append(TabBar(index=bar.index, beats=beats))
    return Arrangement(id="simple-picking", name="Simple picking", bars=result)


def simple_strumming(
    chords: Sequence[ChordEvent], bars: Sequence[Bar], tuning: Tuning, capo: int
) -> Arrangement:
    """One strumming pattern for the whole song, with a down stroke on every chord change."""
    guitar = _Guitar(tuning, capo)
    result = []
    for bar, pulse, stretches in _by_bar(chords, bars, tuning, capo):
        plan: list[tuple[int, tuple[Stroke, Voicing]]] = []
        for stretch in stretches:
            at = stretch.tick
            whole_bar = stretch.steps == 8 and not pulse.compound and pulse.step == _EIGHTH
            sizes = [8] if whole_bar and stretch.tick == 0 else pulse.groups(stretch.steps)
            for size in sizes:
                patterns = _COMPOUND if pulse.compound else _STRAIGHT
                strokes = _SYNCOPATED if size == 8 else patterns[size]
                if pulse.step > _EIGHTH:
                    strokes = tuple((i, "down") for i in range(size))
                plan += [(at + i * pulse.step, (stroke, stretch.shape)) for i, stroke in strokes]
                at += size * pulse.step
        beats = []
        for (tick, (stroke, shape)), end in zip(plan, _ends(plan, stretches, pulse), strict=True):
            beat_id = f"s-{bar.index}-{tick}"
            strings = shape.sounding if stroke == "down" else shape.sounding[:_UP_STROKE_STRINGS]
            notes = [guitar.note(beat_id, s, shape.frets[s - 1] or 0, None) for s in strings]
            beats.append(
                TabBeat(id=beat_id, tick=tick, durationTicks=end - tick, strum=stroke, notes=notes)
            )
        result.append(TabBar(index=bar.index, beats=beats))
    return Arrangement(id="simple-strumming", name="Simple strumming", bars=result)


def _by_bar(
    chords: Sequence[ChordEvent], bars: Sequence[Bar], tuning: Tuning, capo: int
) -> list[tuple[Bar, _Pulse, list[_Stretch]]]:
    starts = bar_starts(bars)
    track = ChordTrack(chords, starts)
    shapes = {c.symbol: easy_voicing(c.symbol, tuning, capo) for c in track.chords}
    result = []
    for bar in bars:
        pulse = _pulse(bar)
        ticks = [] if bar.filler else range(0, bar_ticks(bar), pulse.step)
        held = []
        for tick in ticks:
            chord = track.at(starts[bar.index] + tick)
            held.append((tick, shapes[chord.symbol] if chord else None))
        stretches = []
        for shape, group in groupby(held, key=lambda item: item[1]):
            at = [tick for tick, _ in group]
            if shape:
                stretches.append(_Stretch(at[0], len(at), shape))
        result.append((bar, pulse, stretches))
    return result


def _pulse(bar: Bar) -> _Pulse:
    ticks = bar_ticks(bar)
    compound = bar.denominator == 8 and bar.numerator % 3 == 0
    step = _EIGHTH if ticks % _EIGHTH == 0 else _EIGHTH // 2
    slower = 3 * _EIGHTH if compound else 2 * _EIGHTH
    step_ms = (bar.endMs - bar.startMs) * step / ticks
    if step_ms < _FASTEST_STEP_MS and ticks % slower == 0:
        step = slower
    return _Pulse(step, compound and step == _EIGHTH)


def _ends(
    plan: Sequence[tuple[int, object]], stretches: Sequence[_Stretch], pulse: _Pulse
) -> list[int]:
    """Each beat lasts until the next one, but not into a part without a chord."""
    stops = [s.tick + s.steps * pulse.step for s in stretches]
    ticks = [tick for tick, _ in plan]
    return [min(edge for edge in [*stops, *ticks] if edge > tick) for tick in ticks]


def _pick(
    stretch: _Stretch, pulse: _Pulse, melody: dict[int, int], guitar: _Guitar
) -> list[tuple[int, list[tuple[int, int, Finger]]]]:
    shape = stretch.shape
    bass = shape.sounding[-1]
    second = 4 if 4 in shape.sounding and bass > 4 else bass
    upper = [s for s in shape.sounding if s < min(bass, 4)][:3] or list(shape.sounding[:3])
    # Thinnest string last, repeated when the shape has fewer than three.
    strings = dict(zip(("i", "m", "a"), [upper[-1], upper[len(upper) // 2], upper[0]], strict=True))
    held = {midi % 12 for midi in shape.pitches(guitar.tuning, guitar.capo).values()}
    here = {t: m for t, m in melody.items() if 0 <= t - stretch.tick < stretch.steps * pulse.step}
    # Chord tones alone are what the pattern already plays. A tune also uses other notes.
    tune = here if any(midi % 12 not in held for midi in here.values()) else {}
    result = []
    at = stretch.tick
    for number, size in enumerate(pulse.groups(stretch.steps)):
        for finger in _PICKING[size]:
            string = (second if number % 2 else bass) if finger == "p" else strings[finger]
            notes: list[tuple[int, int, Finger]] = [(string, shape.frets[string - 1] or 0, finger)]
            top = _reachable(tune.get(at), shape, guitar)
            if top:
                notes = [n for n in notes if n[2] == "p" and n[0] != top[0]]
                notes.append((*top, "a" if top[0] == 1 else "m"))
            result.append((at, sorted(notes)))
            at += pulse.step
    return result


def _melody(bar: TabBar, pulse: _Pulse) -> dict[int, int]:
    """Step to pitch of the notes that stand out on top of the bar."""
    tops: dict[int, TabNote] = {}
    for beat in bar.beats:
        if beat.notes and beat.tick % pulse.step == 0:
            tops[beat.tick] = max(beat.notes, key=lambda n: n.midi)
    if len(tops) < 2:
        return {}
    highest = max(note.midi for note in tops.values())
    return {
        tick: note.midi
        for tick, note in tops.items()
        # A tune moves within an octave below its peak. Lower notes are accompaniment.
        if note.midi >= highest - 7 and note.confidence >= _CLEAR_MELODY
    }


def _reachable(midi: int | None, shape: Voicing, guitar: _Guitar) -> tuple[int, int] | None:
    """A melody note on one of the two thin strings, without letting go of the chord."""
    if midi is None:
        return None
    for string in (1, 2):
        fret = midi - guitar.open_pitch(string)
        if not 0 <= fret <= 12:
            continue
        held = grip((*shape.frets[: string - 1], fret, *shape.frets[string:]))
        if held and held.reach <= COMFORTABLE_REACH:
            return string, fret
    return None


def _thinned(bar: TabBar, pulse: _Pulse, song_bar: Bar, prefix: str) -> list[TabBeat]:
    """Bass and top note on the main steps, for bars where no chord was found."""
    kept = [beat for beat in bar.beats if beat.notes and beat.tick % pulse.step == 0]
    if not kept:
        return []
    ends = [beat.tick for beat in kept[1:]] + [bar_ticks(song_bar)]
    result = []
    for beat, end in zip(kept, ends, strict=True):
        beat_id = f"{prefix}-{beat.tick}"
        outer = {n.string: n for n in (max(beat.notes, key=_pitch), min(beat.notes, key=_pitch))}
        notes = [
            note.model_copy(update={"id": f"{beat_id}-{note.string}", "edited": False})
            for _, note in sorted(outer.items())
        ]
        result.append(
            TabBeat(
                id=beat_id, tick=beat.tick, durationTicks=end - beat.tick, notes=notes, strum=None
            )
        )
    return result


def _pitch(note: TabNote) -> int:
    return note.midi
