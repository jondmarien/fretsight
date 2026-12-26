"""Measures the real pipeline on GuitarSet.

    uv run python -m fretsight_worker.evaluation <folder> --download --takes 60

What the models hear is cached per take in `<folder>/heard-gaps`, so changing the music code and
scoring again takes seconds. Needs the `cpu` or `cuda` extra and the `eval` extra.
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
import tempfile
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import asdict
from pathlib import Path

from fretsight_worker.evaluation import guitarset, measure, rhythm
from fretsight_worker.evaluation.guitarset import Take
from fretsight_worker.music.score import build_score
from fretsight_worker.types import BeatGrid, RawChord, RawNote

GHOST_CONFIDENCE = 0.4
CACHES = {"guitar_gaps": "heard-gaps", "basic_pitch": "heard"}
"""One for each note model, or a change of model would be scored with what the old one heard. The
answers of Astra that `compare` reads belong to one of them too."""


def main() -> None:
    parser = argparse.ArgumentParser(description="Measure the pipeline on GuitarSet.")
    parser.add_argument("folder", type=Path)
    parser.add_argument("--download", action="store_true", help="fetch the 700 MB data set first")
    parser.add_argument("--takes", type=int, default=60)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--separate", action="store_true", help="separate the guitar first, slow")
    parser.add_argument("--notes", choices=CACHES, default="guitar_gaps", help="the note model")
    parser.add_argument("--shard", default="0/1", help="i/n: only listen to every n-th take")
    parser.add_argument("--listen-only", action="store_true", help="fill the cache, do not score")
    parser.add_argument("--rhythm", action="store_true", help="also score the written rhythm")
    args = parser.parse_args()

    if args.download:
        guitarset.download(args.folder)
    takes = choose(guitarset.load(args.folder), args.takes, args.seed)
    cache = args.folder / (CACHES[args.notes] + ("-separated" if args.separate else ""))
    cache.mkdir(exist_ok=True)
    index, count = map(int, args.shard.split("/"))
    listen(takes[index::count], cache, notes=args.notes, separate=args.separate)
    if args.listen_only:
        return
    print(report(takes, cache))
    if args.rhythm:
        found = {t.name: _heard(cache, t) for t in takes}
        print(f"\n{rhythm.report(guitarset.load(args.folder), found, GHOST_CONFIDENCE)}")


def choose(takes: list[Take], count: int, seed: int) -> list[Take]:
    """Half accompaniment, half solo, always the same ones for the same seed."""
    pick = random.Random(seed)  # noqa: S311
    solo = [t for t in takes if t.is_solo]
    comp = [t for t in takes if not t.is_solo]
    half = count // 2
    return pick.sample(comp, min(half, len(comp))) + pick.sample(solo, min(half, len(solo)))


def listen(takes: Iterable[Take], cache: Path, *, notes: str, separate: bool) -> None:
    missing = [t for t in takes if not (cache / f"{t.name}.json").exists()]
    if not missing:
        return
    # Imported here so that scoring from the cache works without the ML packages.
    from fretsight_worker.evaluation.listen import Listener  # noqa: PLC0415

    with tempfile.TemporaryDirectory() as folder:
        listener = Listener(Path(folder), notes=notes, separate=separate)
        for take in missing:
            grid, chords, found, duration_ms = listener.hear(take.audio)
            heard = {
                "duration_ms": duration_ms,
                "grid": asdict(grid),
                "chords": [asdict(c) for c in chords],
                "notes": [asdict(n) for n in found],
            }
            (cache / f"{take.name}.json").write_text(json.dumps(heard), encoding="utf-8")


def report(takes: Iterable[Take], cache: Path) -> str:
    rows: dict[str, list[float]] = defaultdict(list)
    for take in takes:
        for name, value in score_take(take, _heard(cache, take)).items():
            rows[name].append(value)
    lines = ["| Measure | Takes | Mean | Worst tenth |", "|---|---|---|---|"]
    for name, values in rows.items():
        low = sorted(values)[len(values) // 10]
        lines.append(f"| {name} | {len(values)} | {statistics.fmean(values):.3f} | {low:.3f} |")
    return "\n".join(lines)


def _heard(cache: Path, take: Take) -> dict:
    return json.loads((cache / f"{take.name}.json").read_text(encoding="utf-8"))


def score_take(take: Take, heard: dict) -> dict[str, float]:
    grid = BeatGrid(**heard["grid"])
    chords = [RawChord(**c) for c in heard["chords"]]
    notes = [RawNote(**n) for n in heard["notes"]]
    kept = [n for n in notes if n.confidence >= GHOST_CONFIDENCE]
    score = build_score(grid, chords, kept, heard["duration_ms"])

    result = {"Beats F1": measure.beat_f1(take, grid)}
    if not take.is_solo:
        for stage, found in (
            ("heard", measure.heard_chords(chords)),
            ("written", measure.written_chords(score)),
        ):
            for name, value in measure.chord_scores(take, *found).items():
                result[f"Chords {stage}, {name}"] = value
    for name, found, tolerance in (
        ("heard, all", measure.heard_notes(notes), measure.ONSET_TOLERANCE),
        ("heard, filtered", measure.heard_notes(kept), measure.ONSET_TOLERANCE),
        ("written", measure.written_notes(score), measure.WRITTEN_TOLERANCE),
    ):
        scores = measure.note_f1(take, found, tolerance)
        result[f"Notes {name}, F1"] = scores["f1"]
        if name == "written":
            result["Tab F1 (note and string)"] = scores["tab_f1"]
            result["Right string, of the right notes"] = scores["same_string"]
            if score.tuning.id == "standard" and score.capo == 0:
                result["Tab F1, takes with the right setup"] = scores["tab_f1"]
                result["Right string, takes with the right setup"] = scores["same_string"]
    result["Right setup chosen (standard, no capo)"] = float(
        score.tuning.id == "standard" and score.capo == 0
    )
    return result


if __name__ == "__main__":
    main()
