"""An easier version for the fingers: a p-i-m-a pattern over held chords."""

from __future__ import annotations

from collections.abc import Sequence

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
from fretsight_worker.music.patterns import (
    EIGHTH,
    Guitar,
    Pulse,
    Stretch,
    Style,
    ends,
    held_shapes,
    pulses,
)
from fretsight_worker.music.tab import Finger
from fretsight_worker.music.timeline import bar_ticks
from fretsight_worker.music.voicings import Voicing

PLAIN_PICKING = "Simple picking"
RICH_PICKING = "Picking with melody"

_FASTEST_EIGHTH_MS = 240.0
"""A beginner loses an i-m-a pattern in eighths above about 125 BPM."""
_BUSIER = 1.25
"""How many times the attacks of the original an easier version may have ..."""
_BUSIER_RICH = 1.7
"""... and when the song is fingerpicked, so that the player wants the pattern."""
_CLEAR_MELODY = 0.5
"""Confidence a melody note needs to be kept."""

_PICKING: dict[int, tuple[Finger, ...]] = {
    1: ("p",),
    2: ("p", "i"),
    3: ("p", "i", "m"),
    4: ("p", "i", "m", "a"),
    6: ("p", "i", "m", "a", "m", "i"),
}


def simple_picking(
    original: Sequence[TabBar],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    tuning: Tuning,
    capo: int,
    *,
    style: Style | None = None,
) -> Arrangement:
    """Thumb on the bass, then i-m-a over the held chord, with the melody on top where it is clear.

    Eighths, or quarters when those are too fast or busier than the song itself. Bars without a
    chord keep the bass and top notes of the original. For a fingerpicked song the melody always
    stays and the bass is pinched with it; for a strummed one there is only the pattern.
    """
    guitar = Guitar(tuning, capo)
    rich, bare = style == "fingerpicking", style == "strumming"
    busiest = _BUSIER_RICH if rich else _BUSIER
    slow = bare or _calmer_than_eighths(original, bars, busiest)
    song_pulses = pulses(bars, _FASTEST_EIGHTH_MS, slow=slow)
    result = []
    for bar, pulse, stretches in zip(
        bars, song_pulses, held_shapes(chords, bars, song_pulses, guitar), strict=True
    ):
        prefix = f"p-{bar.index}"
        if not stretches:
            beats = _thinned(original[bar.index], pulse, bar, prefix)
            result.append(TabBar(index=bar.index, beats=beats))
            continue
        melody = {} if bare else _melody(original[bar.index], pulse)
        plan: list[tuple[int, list[tuple[int, int, Finger]]]] = []
        for stretch in stretches:
            plan += _pick(stretch, pulse, melody, guitar, always_melody=rich)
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
            for (tick, notes), end in zip(plan, ends(plan, stretches, pulse), strict=True)
        ]
        result.append(TabBar(index=bar.index, beats=beats))
    name = RICH_PICKING if rich else PLAIN_PICKING
    return Arrangement(id="simple-picking", name=name, bars=result)


def _calmer_than_eighths(original: Sequence[TabBar], bars: Sequence[Bar], busiest: float) -> bool:
    """True when a pattern in eighths would have clearly more attacks than the song has."""
    attacks = steps = 0
    for tab, bar in zip(original, bars, strict=True):
        struck = sum(1 for beat in tab.beats if beat.notes)
        if struck:
            attacks += struck
            steps += bar_ticks(bar) // EIGHTH
    return attacks * busiest < steps


def _pick(
    stretch: Stretch,
    pulse: Pulse,
    melody: dict[int, int],
    guitar: Guitar,
    *,
    always_melody: bool,
) -> list[tuple[int, list[tuple[int, int, Finger]]]]:
    shape = stretch.shape
    bass = shape.sounding[-1]
    second = 4 if 4 in shape.sounding and bass > 4 else bass
    upper = [s for s in shape.sounding if s < min(bass, 4)][:3] or list(shape.sounding[:-1][:3])
    # Thinnest string last, repeated when the shape has fewer than three.
    strings = dict(zip(("i", "m", "a"), [upper[-1], upper[len(upper) // 2], upper[0]], strict=True))
    held = {midi % 12 for midi in shape.pitches(guitar.tuning, guitar.capo).values()}
    here = {t: m for t, m in melody.items() if 0 <= t - stretch.tick < stretch.steps * pulse.step}
    # Chord tones alone are what the pattern already plays. A tune also uses other notes.
    tune = here if always_melody or any(midi % 12 not in held for midi in here.values()) else {}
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


def _melody(bar: TabBar, pulse: Pulse) -> dict[int, int]:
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


def _reachable(midi: int | None, shape: Voicing, guitar: Guitar) -> tuple[int, int] | None:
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


def _thinned(bar: TabBar, pulse: Pulse, song_bar: Bar, prefix: str) -> list[TabBeat]:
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
