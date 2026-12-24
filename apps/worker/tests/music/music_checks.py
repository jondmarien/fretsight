"""Shared builders and the musical invariants from packages/schema `findSongProblems`."""

from __future__ import annotations

import itertools
import json
from collections.abc import Sequence
from pathlib import Path

from fretsight_worker.contracts import (
    Arrangement,
    Bar,
    ChordEvent,
    SongAnalysis,
    SyncPoint,
    TabBar,
    Tuning,
)
from fretsight_worker.music.hand import MAX_REACH
from fretsight_worker.music.timeline import bar_ticks
from fretsight_worker.types import GridNote

DEMO = Path(__file__).resolve().parents[4] / "fixtures/demo-song.json"


def demo_song() -> SongAnalysis:
    return SongAnalysis.model_validate(json.loads(DEMO.read_text(encoding="utf-8")))


def even_bars(
    count: int, numerator: int = 4, denominator: int = 4, beat_ms: float = 500
) -> list[Bar]:
    length = numerator * beat_ms
    return [
        Bar.model_validate(
            {
                "index": i,
                "startMs": i * length,
                "endMs": (i + 1) * length,
                "beatsMs": [i * length + b * beat_ms for b in range(numerator)],
                "numerator": numerator,
                "denominator": denominator,
                "filler": False,
            }
        )
        for i in range(count)
    ]


def chord(symbol: str, bar: int = 0, tick: int = 0, ticks: int = 3840) -> ChordEvent:
    return ChordEvent(
        id=f"c-{bar}-{tick}",
        bar=bar,
        tick=tick,
        durationTicks=ticks,
        symbol=symbol,
        confidence=0.9,
        shape=None,
        edited=False,
    )


def grid_note(midi: int, bar: int = 0, tick: int = 0, ticks: int = 480) -> GridNote:
    return GridNote(bar=bar, tick=tick, duration_ticks=ticks, midi=midi, confidence=0.8)


def written(frets: Sequence[int | None]) -> str:
    """A shape as players write it, string 6 first: x32010."""
    return "".join("x" if fret is None else str(fret) for fret in reversed(frets))


def grid_problems(bars: Sequence[Bar], points: Sequence[SyncPoint]) -> list[str]:
    problems = []
    for i, bar in enumerate(bars):
        beats = [*bar.beatsMs, bar.endMs]
        if bar.index != i or beats[0] != bar.startMs or len(bar.beatsMs) != bar.numerator:
            problems.append(f"bar {i} is malformed")
        if any(b <= a for a, b in itertools.pairwise(beats)):
            problems.append(f"bar {i} does not move forward")
        if i and abs(bars[i - 1].endMs - bar.startMs) > 1:
            problems.append(f"bar {i} does not meet the previous one")
    places = [p.barIndex + p.position for p in points]
    times = [p.ms for p in points]
    for name, values in (("score", places), ("time", times)):
        if any(b <= a for a, b in itertools.pairwise(values)):
            problems.append(f"sync points do not move forward in {name}")
    if places[-1] != len(bars):
        problems.append("the last sync point is not the end")
    return problems


def tab_problems(
    arrangement: Arrangement, bars: Sequence[Bar], tuning: Tuning, capo: int
) -> list[str]:
    problems = []
    if len(arrangement.bars) != len(bars):
        problems.append(f"{arrangement.id} has {len(arrangement.bars)} bars")
    ids: list[str] = []
    for bar, tab in zip(bars, arrangement.bars, strict=False):
        at = f"{arrangement.id} bar {bar.index}"
        problems += [f"{at}: {p}" for p in _bar_problems(tab, bar, tuning, capo)]
        ids += [beat.id for beat in tab.beats]
        ids += [note.id for beat in tab.beats for note in beat.notes]
    if len(ids) != len(set(ids)):
        problems.append(f"{arrangement.id} repeats an id")
    return problems


def _bar_problems(tab: TabBar, bar: Bar, tuning: Tuning, capo: int) -> list[str]:
    problems = []
    end = 0
    for beat in tab.beats:
        if beat.tick < end:
            problems.append("overlapping beats")
        end = beat.tick + beat.durationTicks
        if end > bar_ticks(bar):
            problems.append("overflows")
        if len({n.string for n in beat.notes}) != len(beat.notes):
            problems.append("two notes on one string")
        for note in beat.notes:
            if note.midi != tuning.strings[note.string - 1] + capo + note.fret:
                problems.append(f"{note.id} has the wrong pitch")
        fretted = [n.fret for n in beat.notes if n.fret]
        if fretted and max(fretted) - min(fretted) >= MAX_REACH:
            problems.append(f"a stretch over {MAX_REACH} frets")
    return problems


def song_problems(song: SongAnalysis) -> list[str]:
    problems = grid_problems(song.bars, song.syncPoints)
    for event in song.chords:
        if event.tick + event.durationTicks > bar_ticks(song.bars[event.bar]):
            problems.append(f"chord {event.id} overflows its bar")
    for section in song.sections:
        if not section.startBar < section.endBar <= len(song.bars):
            problems.append(f"section {section.id} has an invalid range")
    for arrangement in song.arrangements:
        problems += tab_problems(arrangement, song.bars, song.tuning, song.capo)
    return problems
