"""Does Astra help? Scores the same recordings with and without its recorded answers.

    uv run python -m fretsight_worker.evaluation.compare <folder> <answers> [<answers> ...]

`<folder>` holds the data set and the cache of the main report. Name the note model whose notes the
answers are about, because an answer lists them by number. The answers come from
`apps/api/scripts/interpret-eval.ts`, one JSON file per recording. Costs nothing to run again.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import defaultdict
from pathlib import Path

from fretsight_worker.contracts import Interpretation
from fretsight_worker.evaluation import guitarset, measure
from fretsight_worker.evaluation.__main__ import CACHES, GHOST_CONFIDENCE
from fretsight_worker.music.score import build_score
from fretsight_worker.types import BeatGrid, RawChord, RawNote


def main() -> None:
    parser = argparse.ArgumentParser(description="Compare results with and without Astra.")
    parser.add_argument("folder", type=Path)
    parser.add_argument("answers", type=Path, nargs="+")
    parser.add_argument("--notes", choices=CACHES, default="guitar_gaps", help="the note model")
    args = parser.parse_args()
    cache = args.folder / CACHES[args.notes]

    takes = {take.name: take for take in guitarset.load(args.folder)}
    pairs: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for path in sorted(p for folder in args.answers for p in folder.glob("*.json")):
        take = takes.get(path.stem)
        if take is None:
            continue
        heard = json.loads((cache / path.name).read_text(encoding="utf-8"))
        answer = json.loads(path.read_text(encoding="utf-8"))
        answer.pop("tips", None)
        without = _score(take, heard, None)
        with_astra = _score(take, heard, Interpretation.model_validate(answer))
        for name, value in without.items():
            pairs[name].append((value, with_astra[name]))

    print("| Measure | Takes | Without | With Astra | Better / worse |")
    print("|---|---|---|---|---|")
    for name, values in pairs.items():
        before, after = (statistics.fmean(side) for side in zip(*values, strict=True))
        better = sum(b > a + 0.005 for a, b in values)
        worse = sum(b < a - 0.005 for a, b in values)
        print(f"| {name} | {len(values)} | {before:.3f} | {after:.3f} | {better} / {worse} |")


def _score(
    take: guitarset.Take, heard: dict, interpretation: Interpretation | None
) -> dict[str, float]:
    notes = [RawNote(**n) for n in heard["notes"]]
    if interpretation is None:
        notes = [n for n in notes if n.confidence >= GHOST_CONFIDENCE]
    score = build_score(
        BeatGrid(**heard["grid"]),
        [RawChord(**c) for c in heard["chords"]],
        notes,
        heard["duration_ms"],
        interpretation=interpretation,
    )
    found = measure.note_f1(take, measure.written_notes(score), measure.WRITTEN_TOLERANCE)
    result = {f"Notes, {name}": found[name] for name in ("precision", "recall", "f1", "tab_f1")}
    if not take.is_solo:
        chords = measure.chord_scores(take, *measure.written_chords(score))
        result |= {f"Chords, {name}": value for name, value in chords.items()}
    return result


if __name__ == "__main__":
    main()
