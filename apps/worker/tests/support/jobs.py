"""Builders shared by the worker core tests."""

import json
from pathlib import Path
from typing import Any

from fretsight_worker.contracts import Lease, SongAnalysis

DEMO_PATH = Path(__file__).resolve().parents[4] / "fixtures/demo-song.json"


def demo_song() -> SongAnalysis:
    return SongAnalysis.model_validate_json(DEMO_PATH.read_text(encoding="utf-8"))


def short_song(bars: int = 4) -> SongAnalysis:
    """The start of the demo song: the same in every way, but much faster to synthesize."""
    song = demo_song()
    kept = song.bars[:bars]
    return song.model_copy(
        update={
            "durationMs": kept[-1].endMs,
            "bars": kept,
            "syncPoints": [p for p in song.syncPoints if p.barIndex < bars],
            "sections": [
                s.model_copy(update={"endBar": min(s.endBar, bars)})
                for s in song.sections
                if s.startBar < bars
            ],
            "chords": [c for c in song.chords if c.bar < bars],
            "arrangements": [
                a.model_copy(update={"bars": a.bars[:bars]}) for a in song.arrangements
            ],
        }
    )


def make_lease(kind: str = "analyze", **changes: Any) -> Lease:
    rearrange = None
    if kind == "rearrange":
        song = json.loads(DEMO_PATH.read_text(encoding="utf-8"))
        request = {"tuning": song["tuning"], "capo": 0, "transpose": 0}
        rearrange = {"request": request, "analysis": song}
    fields = {
        "jobId": "job-1",
        "leaseToken": "lease-secret",
        "leaseSeconds": 60,
        "kind": kind,
        "attempt": 1,
        "title": "My Song",
        "artist": "Somebody",
        "maxDurationMs": 900_000,
        "wantsRecording": False,
        "source": None if kind == "rearrange" else {"type": "file"},
        "rearrange": rearrange,
    }
    return Lease.model_validate(fields | changes)
