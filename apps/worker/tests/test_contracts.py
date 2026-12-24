"""The Python models and the TypeScript schema must accept the same document."""

import json
from pathlib import Path

from fretsight_worker.contracts import SongAnalysis

DEMO = Path(__file__).resolve().parents[3] / "fixtures/demo-song.json"


def test_demo_song_round_trips() -> None:
    raw = json.loads(DEMO.read_text(encoding="utf-8"))
    song = SongAnalysis.model_validate(raw)
    assert song.model_dump(mode="json") == raw
