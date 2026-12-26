"""Measures the pipeline on songs by a whole band: with drums, bass, keyboards and often a singer.

    uv run python -m fretsight_worker.evaluation.full_band <folder> --download
    uv run python -m fretsight_worker.evaluation.full_band <folder> --download --half held-out

Two sets, each good at what the other is not: `rwc` has real recordings with labels made by ear,
`aam` has exact labels and the guitar on its own, but no real players. Change things on the first
half only. The other one says whether a change helps on songs it was not made for.

What the models hear is kept in `<folder>/heard`. Needs about 1 GB on the disk. Both sets may only
be used without making money (CC BY-NC 4.0 and CC BY 4.0), and stay out of the repository.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fretsight_worker.evaluation import aam, measure, rwc
from fretsight_worker.evaluation.excerpts import SECONDS, Excerpt, halves
from fretsight_worker.music.interpretation import sure_notes
from fretsight_worker.music.score import build_score
from fretsight_worker.types import Audio, BeatGrid, RawChord, RawNote, Stages, Stems

SETS = {"rwc": (rwc, 60), "aam": (aam, 24)}
"""How many songs of each are used, both halves together."""

SOURCES = {"mix": "Mix", "guitar": "Separated guitar", "stem": "True guitar"}
"""What the note model listens to. The app uses the separated guitar."""


def main() -> None:
    parser = argparse.ArgumentParser(description="Measure the pipeline on whole bands.")
    parser.add_argument("folder", type=Path)
    parser.add_argument("--set", choices=SETS, action="append", help="default: both")
    parser.add_argument("--half", choices=["tuning", "held-out"], default="tuning")
    parser.add_argument("--download", action="store_true", help="fetch the excerpts first, slow")
    args = parser.parse_args()

    for name in args.set or SETS:
        reader, count = SETS[name]
        folder = args.folder / name
        if args.download:
            reader.download_labels(folder)
        tuning, held_out = halves(reader.songs(folder), count)
        songs = tuning if args.half == "tuning" else held_out
        if args.download:
            reader.download(folder, songs)
        excerpts = [reader.load(folder, song) for song in songs]
        print(f"\n### {name}, {len(songs)} songs, {args.half} half\n")
        print(report(excerpts, Ears(folder)))


class Ears:
    """What the models hear in an excerpt. Every answer is kept, because listening is slow."""

    def __init__(self, folder: Path) -> None:
        self._folder = folder
        self._stages: Stages | None = None

    def beats(self, excerpt: Excerpt) -> BeatGrid:
        def listen() -> dict:
            return asdict(self._load().beats.track(self.sound(excerpt, "mix"), _ignore))

        return BeatGrid(**self._kept("beats", excerpt, listen))

    def chords(self, excerpt: Excerpt) -> list[RawChord]:
        def listen() -> list[dict]:
            sound = self.sound(excerpt, "mix")
            found = self._load().chords.detect(sound, Stems(None, None, None), _ignore)
            return [asdict(chord) for chord in found]

        return [RawChord(**chord) for chord in self._kept("chords", excerpt, listen)]

    def notes(self, excerpt: Excerpt, source: str) -> list[RawNote]:
        def listen() -> list[dict]:
            found = self._load().notes.transcribe(self.sound(excerpt, source), _ignore)
            return [asdict(note) for note in found]

        return [RawNote(**note) for note in self._kept(f"notes-{source}", excerpt, listen)]

    def sound(self, excerpt: Excerpt, source: str) -> Audio:
        """The excerpt as the pipeline would get it, or a part of it."""
        from fretsight_worker.evaluation import listen  # noqa: PLC0415 - needs the ML packages

        folder = self._folder / "sound" / excerpt.name
        target = folder / f"{source}.wav"
        if target.exists():
            return listen.opened(target)
        folder.mkdir(parents=True, exist_ok=True)
        if source == "guitar":
            mix = self.sound(excerpt, "mix")
            stems = self._load().separator.separate(mix, folder, _ignore)
            return listen.opened(target) if stems.guitar else mix
        original = excerpt.audio if source == "mix" else excerpt.stem
        if original is None:
            raise ValueError(f"{excerpt.name} has no {source}")
        return listen.normalize(original, target)

    def _load(self) -> Stages:
        if self._stages is None:
            from fretsight_worker.evaluation.listen import app_stages  # noqa: PLC0415

            self._stages = app_stages()
        return self._stages

    def _kept(self, what: str, excerpt: Excerpt, listen: Callable[[], Any]) -> Any:
        path = self._folder / "heard" / what / f"{excerpt.name}.json"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(listen()), encoding="utf-8")
        return json.loads(path.read_text(encoding="utf-8"))


def report(excerpts: Sequence[Excerpt], ears: Ears) -> str:
    rows: dict[str, list[float]] = defaultdict(list)
    for excerpt in excerpts:
        for name, value in score_excerpt(excerpt, ears).items():
            rows[name].append(value)
    lines = ["| Measure | Songs | Mean | Worst tenth |", "|---|---|---|---|"]
    for name, values in rows.items():
        low = sorted(values)[len(values) // 10]
        lines.append(f"| {name} | {len(values)} | {statistics.fmean(values):.3f} | {low:.3f} |")
    return "\n".join(lines)


def score_excerpt(excerpt: Excerpt, ears: Ears) -> dict[str, float]:
    grid, chords = ears.beats(excerpt), ears.chords(excerpt)
    result = {"Beats F1": measure.beat_f1(excerpt, grid)}
    result |= _chord_rows("heard", excerpt, measure.heard_chords(chords))
    for source, title in SOURCES.items():
        if source == "stem" and excerpt.stem is None:
            continue
        kept = sure_notes(ears.notes(excerpt, source))
        found = measure.note_f1(excerpt, measure.heard_notes(kept), measure.ONSET_TOLERANCE)
        score = build_score(grid, chords, kept, SECONDS * 1000)
        written = measure.note_f1(
            excerpt, measure.written_notes(score), measure.WRITTEN_TOLERANCE
        )
        for stage, scores in (("heard", found), ("written", written)):
            for name in ("f1", "precision", "recall"):
                result[f"{title}: notes {stage}, {name}"] = scores[name]
        if source == "guitar":
            result |= _chord_rows("written", excerpt, measure.written_chords(score))
    return result


def _chord_rows(
    stage: str, excerpt: Excerpt, found: tuple[list[tuple[float, float]], list[str]]
) -> dict[str, float]:
    scores = measure.chord_scores(excerpt, *found)
    return {f"Chords {stage}, {name}": scores[name] for name in ("root", "majmin") if name in scores}


def _ignore(_progress: float) -> None:
    """No progress bar here."""


if __name__ == "__main__":
    main()
