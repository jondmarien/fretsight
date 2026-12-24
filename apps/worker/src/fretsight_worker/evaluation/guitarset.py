"""Reads GuitarSet (Xi et al., ISMIR 2018, CC BY 4.0): solo acoustic guitar with exact labels.

https://zenodo.org/records/3371780
"""

from __future__ import annotations

import hashlib
import json
import zipfile
from dataclasses import dataclass
from pathlib import Path

import httpx

BASE_URL = "https://zenodo.org/records/3371780/files"
FILES = {
    "annotation.zip": "b39b78e63d3446f2e54ddb7a54df9b10",
    "audio_mono-mic.zip": "275966d6610ac34999b58426beb119c3",
}
OPEN_STRINGS = [64, 59, 55, 50, 45, 40]
"""String 1 to 6. The whole set is in standard tuning without a capo."""


@dataclass(frozen=True)
class LabelledNote:
    start: float
    end: float
    midi: float
    string: int
    """1 = highest."""

    @property
    def fret(self) -> int:
        return round(self.midi) - OPEN_STRINGS[self.string - 1]


@dataclass(frozen=True)
class Take:
    name: str
    audio: Path
    notes: list[LabelledNote]
    beats: list[float]
    chord_intervals: list[tuple[float, float]]
    chord_labels: list[str]
    """Performed chords in Harte notation."""

    @property
    def is_solo(self) -> bool:
        return self.name.endswith("_solo")


def download(folder: Path) -> None:
    """Fetch and unpack the set (about 700 MB). Existing, intact files are kept."""
    folder.mkdir(parents=True, exist_ok=True)
    for name, md5 in FILES.items():
        target = folder / name
        if not target.exists() or _md5(target) != md5:
            with httpx.stream(
                "GET", f"{BASE_URL}/{name}", follow_redirects=True, timeout=60
            ) as reply:
                reply.raise_for_status()
                with target.open("wb") as out:
                    for chunk in reply.iter_bytes(1 << 20):
                        out.write(chunk)
            if _md5(target) != md5:
                raise RuntimeError(f"{name} is damaged, delete it and try again")
        unpacked = folder / target.stem
        if not unpacked.exists():
            with zipfile.ZipFile(target) as archive:
                archive.extractall(unpacked)


def load(folder: Path) -> list[Take]:
    takes = []
    for path in sorted((folder / "annotation").rglob("*.jams")):
        audio = folder / "audio_mono-mic" / f"{path.stem}_mic.wav"
        if audio.exists():
            takes.append(_parse(path, audio))
    if not takes:
        raise FileNotFoundError(f"No GuitarSet takes in {folder}. Run with --download first.")
    return takes


def _parse(path: Path, audio: Path) -> Take:
    annotations = json.loads(path.read_text(encoding="utf-8"))["annotations"]
    notes: list[LabelledNote] = []
    for block in (a for a in annotations if a["namespace"] == "note_midi"):
        string = 6 - int(block["annotation_metadata"]["data_source"])
        notes += [
            LabelledNote(row["time"], row["time"] + row["duration"], row["value"], string)
            for row in _rows(block)
        ]
    beats = [
        row["time"] for a in annotations if a["namespace"] == "beat_position" for row in _rows(a)
    ]
    # Two chord tracks: the lead sheet, then what was actually played.
    performed = _rows([a for a in annotations if a["namespace"] == "chord"][-1])
    return Take(
        name=path.stem,
        audio=audio,
        notes=sorted(notes, key=lambda n: (n.start, n.string)),
        beats=sorted(beats),
        chord_intervals=[(r["time"], r["time"] + r["duration"]) for r in performed],
        chord_labels=[r["value"] for r in performed],
    )


def _rows(annotation: dict) -> list[dict]:
    """JAMS stores observations as a list of rows or as a dict of columns."""
    data = annotation["data"]
    if isinstance(data, list):
        return data
    return [
        {"time": t, "duration": d, "value": v}
        for t, d, v in zip(data["time"], data["duration"], data["value"], strict=True)
    ]


def _md5(path: Path) -> str:
    digest = hashlib.md5(usedforsecurity=False)
    with path.open("rb") as file:
        while chunk := file.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()
