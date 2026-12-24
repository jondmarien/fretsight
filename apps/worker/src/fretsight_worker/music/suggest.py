"""Which tuning and capo make a song easiest to play.

Pitches alone cannot prove how a recording was played, so these are suggestions with reasons.
Every preset is scored with capo 0 to 7: first cheaply, from the chord shapes and the range, then
the best few by really fingering part of the song.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from functools import cached_property

from fretsight_worker.contracts import Bar, ChordEvent, Tuning, TuningHint, TuningSuggestion
from fretsight_worker.music.fretting import Pluck, place
from fretsight_worker.music.guide import fit_shapes, guide_for
from fretsight_worker.music.tab import plucks
from fretsight_worker.music.theory import FLAT_NAMES, parse_chord, transpose_symbol
from fretsight_worker.music.timeline import bar_starts
from fretsight_worker.music.tunings import PRESETS, STANDARD, shape_offset
from fretsight_worker.music.voicings import Voicing, voicings
from fretsight_worker.types import GridNote

SUGGESTIONS = 3
HIGHEST_CAPO = 7
_FINGERED = 8
"""Setups that are fingered for real."""
_SAMPLE_NOTES = 500
_COMFORTABLE_FRET = 15

# Points off for effort before the first note. Retuning is a hurdle, a high capo changes the sound.
_RETUNING = {
    "standard": 0, "half-step-down": 15, "full-step-down": 18, "drop-d": 9, "drop-c": 18,
    "dadgad": 15, "open-g": 16, "open-d": 17, "open-e": 19, "open-c": 20,
}  # fmt: skip
_CUSTOM_TUNING = 6
_CAPO = (0, 6, 6, 7, 9, 11, 14, 15)

_CHORD_EFFORT = 7.0
_OUT_OF_RANGE = 220.0
_OPEN_STRINGS = 10.0
_FINGERING = 9.0
_HINT = 5.0
"""An outside opinion only decides between setups that are about equally easy."""
_BEST = 100.0
_CLEARLY_EASIER = 8.0
"""On GuitarSet, all of it played without a capo, this keeps capos to keys such as Eb and Ab."""
_FULL_RANGE = 0.995
_MOSTLY_PLAYABLE = 0.9


@dataclass(frozen=True)
class _Song:
    notes: list[Pluck]
    pitches: Counter[int]
    chords: Sequence[ChordEvent]
    symbols: Counter[str]
    """Chord symbols by time, without N.C."""
    starts: list[int]

    @cached_property
    def sample(self) -> list[Pluck]:
        """Whole passages from the start, middle and end, so one odd intro does not decide."""
        if len(self.notes) <= _SAMPLE_NOTES:
            return self.notes
        third = _SAMPLE_NOTES // 3
        middle = (len(self.notes) - third) // 2
        return self.notes[:third] + self.notes[middle : middle + third] + self.notes[-third:]


@dataclass(frozen=True)
class _Setup:
    tuning: Tuning
    capo: int
    song: _Song
    hint: str | None = None
    """Why someone else thinks the song was played like this."""

    @property
    def open_pitches(self) -> tuple[int, ...]:
        """Two setups with the same open strings are the same guitar under another name."""
        return tuple(pitch + self.capo for pitch in self.tuning.strings)

    @cached_property
    def playable(self) -> float:
        low, high = min(self.open_pitches), max(self.tuning.strings) + _COMFORTABLE_FRET
        return self._share(lambda midi: low <= midi <= high)

    @cached_property
    def open_share(self) -> float:
        strings = set(self.open_pitches)
        return self._share(strings.__contains__) if self.song.pitches else 0.0

    @cached_property
    def shapes(self) -> dict[str, Voicing | None]:
        """The best shape for each chord, most used chord first."""
        return {
            symbol: next(iter(voicings(symbol, self.tuning, self.capo, 1)), None)
            for symbol, _ in self.song.symbols.most_common()
        }

    @cached_property
    def quick_score(self) -> float:
        score = _BEST - _RETUNING.get(self.tuning.id, _CUSTOM_TUNING) - _CAPO[self.capo]
        score += _HINT if self.hint else 0
        score -= _OUT_OF_RANGE * (1 - self.playable)
        score += _OPEN_STRINGS * (min(self.open_share, 0.6) - 0.6 if self.song.pitches else 0)
        return score - _CHORD_EFFORT * self._chord_effort

    @cached_property
    def score(self) -> float:
        """The quick score minus how hard the notes really are to finger."""
        if not self.song.notes:
            return self.quick_score
        song = self.song
        shaped = fit_shapes(song.chords, song.starts, song.sample, self.tuning, self.capo)
        guide = guide_for(shaped, song.starts, song.sample, self.tuning, self.capo)
        placed = place(song.sample, self.tuning, self.capo, guide)
        groups = len({note.start for note in song.sample})
        lost = len(placed.dropped) / len(song.sample)
        return self.quick_score - _FINGERING * max(placed.cost / groups, 0) - _OUT_OF_RANGE * lost

    @property
    def _chord_effort(self) -> float:
        """Average effort above an easy open chord, over the time each chord is held."""
        total = self.song.symbols.total()
        if not total:
            return 0.0
        effort = 0.0
        for symbol, held in self.song.symbols.items():
            shape = self.shapes[symbol]
            effort += held / total * (max(shape.effort - 1.5, 0) if shape else 4)
        return effort

    def _share(self, wanted: Callable[[int], bool]) -> float:
        """Share of the notes with a pitch we want."""
        total = self.song.pitches.total()
        if not total:
            return 1.0
        return sum(count for midi, count in self.song.pitches.items() if wanted(midi)) / total


def suggest(
    notes: Sequence[GridNote],
    chords: Sequence[ChordEvent],
    bars: Sequence[Bar],
    custom: Tuning | None = None,
    hint: TuningHint | None = None,
) -> list[TuningSuggestion]:
    """The best setups, easiest first, always at least one.

    A `custom` tuning competes with the presets and is always part of the answer. A `hint` gives
    its setup a small bonus and is shown with its reason, unless many notes do not fit.
    """
    starts = bar_starts(bars)
    symbols = Counter[str]()
    for chord in chords:
        if parse_chord(chord.symbol):
            symbols[chord.symbol] += chord.durationTicks
    song = _Song(plucks(notes, starts), Counter(n.midi for n in notes), chords, symbols, starts)
    if not notes and not symbols:
        plain = _Setup(STANDARD, 0, song)
        return [
            _suggestion(plain, _BEST, ["The usual starting point: no notes or chords to compare"])
        ]

    setups = _distinct(song, [*PRESETS, *([custom] if custom else [])], hint)
    finalists = setups[:_FINGERED]
    # The guitar as it hangs on the wall is always worth knowing about.
    plain = next(s for s in setups if s.open_pitches == tuple(STANDARD.strings))
    wanted = [s for s in setups if (s is plain or s.hint) and s.playable > _MOSTLY_PLAYABLE]
    if custom:
        own = [s for s in setups if s.tuning.strings == custom.strings]
        best = max([s for s in own if s in finalists] or own[:1], key=lambda s: s.score)
        wanted += [best] if best not in wanted else []
    others = sorted((s for s in finalists if s not in wanted), key=lambda s: -round(s.score, 6))
    chosen = [*wanted, *others[: max(0, SUGGESTIONS - len(wanted))]]
    chosen.sort(key=lambda s: -round(s.score, 6))
    return [_suggestion(s, s.score, _reasons(s)) for s in chosen]


def starting_setup(suggestions: Sequence[TuningSuggestion]) -> TuningSuggestion:
    """What the tab uses until the player decides: the easiest setup, if it is clearly easier.

    Another tuning or a capo is a guess about the recording, and most songs need neither.
    """
    best = suggestions[0]
    plain = next(
        (s for s in suggestions if s.tuning.id == STANDARD.id and s.capo == 0 and s.playable > 0),
        best,
    )
    return best if best.score - plain.score > _CLEARLY_EASIER else plain


def _distinct(song: _Song, tunings: Sequence[Tuning], hint: TuningHint | None) -> list[_Setup]:
    """All setups, best first, one per set of open strings."""

    def reason(tuning: Tuning, capo: int) -> str | None:
        if hint is None or (hint.tuningId, hint.capo) != (tuning.id, capo):
            return None
        return " ".join(hint.reason.split()) or None

    setups = [
        _Setup(tuning, capo, song, reason(tuning, capo))
        for tuning in tunings
        for capo in range(HIGHEST_CAPO + 1)
    ]
    setups.sort(key=lambda s: -round(s.quick_score, 6))
    unique: dict[tuple[int, ...], _Setup] = {}
    for setup in setups:
        unique.setdefault(setup.open_pitches, setup)
    return list(unique.values())


def _suggestion(setup: _Setup, score: float, reasons: list[str]) -> TuningSuggestion:
    return TuningSuggestion(
        tuning=setup.tuning,
        capo=setup.capo,
        score=round(min(max(score, 0), _BEST), 1),
        playable=round(setup.playable, 3),
        reasons=[reason[:160] for reason in reasons[:5]],
        shapes=_shape_names(setup)[:12],
    )


def _shape_names(setup: _Setup) -> list[str]:
    """What a player calls the shapes, e.g. an Eb on a guitar tuned half a step down is an E."""
    return list(dict.fromkeys(name for name in _all_names(setup) if len(name) <= 24))


def _reasons(setup: _Setup) -> list[str]:
    reasons = [setup.hint] if setup.hint else []
    names = dict(zip(setup.shapes, _all_names(setup), strict=True))
    if names:
        easy = [n for s, n in names.items() if (v := setup.shapes[s]) and v.open_position]
        barres = [n for s, n in names.items() if (v := setup.shapes[s]) and v.barre]
        if len(easy) == len(names):
            reasons.append(f"Every chord is an open shape: {_listed(easy)}")
        elif easy:
            reasons.append(f"{len(easy)} of {len(names)} chords are open shapes: {_listed(easy)}")
        if barres:
            reasons.append(f"{_listed(barres)} {'needs' if len(barres) == 1 else 'need'} a barre")
    if setup.open_share >= 0.3:
        reasons.append(f"About {round(setup.open_share * 100)}% of the notes are open strings")
    lowest = min(setup.open_pitches)
    if setup.tuning.id != STANDARD.id and setup._share(lambda midi: midi == lowest) > 0.02:
        reasons.append(f"The low {_name(lowest)} is an open string")
    if setup.playable < _FULL_RANGE:
        missing = max(1, round((1 - setup.playable) * 100))
        reasons.append(f"About {missing}% of the notes are out of easy reach")
    reasons.append(_preparation(setup))
    return reasons


def _all_names(setup: _Setup) -> list[str]:
    shift = -(setup.capo + shape_offset(setup.tuning))
    return [transpose_symbol(symbol, shift) for symbol in setup.shapes]


def _preparation(setup: _Setup) -> str:
    changed = [
        (6 - i, pitch, pitch - usual)
        for i, (pitch, usual) in enumerate(
            zip(reversed(setup.tuning.strings), reversed(STANDARD.strings), strict=True)
        )
        if pitch != usual
    ]
    capo = f"capo on fret {setup.capo}" if setup.capo else "no capo"
    if not changed:
        return f"Standard tuning, {capo}"
    steps = {delta for _, _, delta in changed}
    if len(changed) == 6 and len(steps) == 1:
        half = abs(steps.pop())
        size = {1: "a half step", 2: "a whole step"}.get(half, f"{half} half steps")
        way = "down" if changed[0][2] < 0 else "up"
        return f"All strings go {way} {size}, {capo}"
    strings = ", ".join(f"{string} to {_name(pitch)}" for string, pitch, _ in changed)
    return f"Retune {'string' if len(changed) == 1 else 'strings'} {strings}; {capo}"


def _listed(names: Sequence[str]) -> str:
    shown = list(dict.fromkeys(names))
    if len(shown) > 5:
        return f"{', '.join(shown[:5])} and {len(shown) - 5} more"
    return " and ".join(filter(None, [", ".join(shown[:-1]), shown[-1]]))


def _name(midi: int) -> str:
    return FLAT_NAMES[midi % 12]
