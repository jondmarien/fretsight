"""For slow machines: skip separation and analyze the full mix."""

from __future__ import annotations

from pathlib import Path

from fretsight_worker.types import Audio, Report, Stems


class NoSeparation:
    name = "none"
    version = "1"

    def separate(self, audio: Audio, out_dir: Path, report: Report) -> Stems:
        report(1.0)
        return Stems(instrumental=None, guitarless=None, guitar=None)
