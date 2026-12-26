"""Reads AAM, the Artificial Audio Multitracks (Ostermann et al., EURASIP 2023, CC BY 4.0).

Songs composed by a program and played by recorded samples of real instruments. Every note, chord
and beat is known exactly, and each instrument is there on its own. None of our models was trained
on it.

https://zenodo.org/records/5794629
"""

from __future__ import annotations

import csv
import io
import re
import zipfile
from collections.abc import Iterable
from itertools import pairwise
from pathlib import Path

import httpx

from fretsight_worker.evaluation.excerpts import (
    ANY_STRING,
    SECONDS,
    Excerpt,
    cut,
    cut_spans,
    together,
)
from fretsight_worker.evaluation.guitarset import LabelledNote
from fretsight_worker.evaluation.remote_zip import open_remote

BASE_URL = "https://zenodo.org/records/5794629/files"
"""The first thousand of three thousand songs."""

GUITARS = ("AcousticGuitar", "ElectricGuitarClean", "ElectricGuitarCrunch", "ElectricGuitarLead")
_CHORD_GUITARS = GUITARS[:3]
_CHORD = re.compile(r"([A-G][#b]?)(\w+)")


def songs(folder: Path) -> list[str]:
    """The songs in which a guitar plays with a piano, a bass and drums at some point."""
    names = sorted(path.name[:4] for path in (folder / "labels").glob("*_segments.arff"))
    return [name for name in names if _full_band(folder, name) is not None]


def download_labels(folder: Path) -> None:
    target = folder / "labels"
    if target.exists():
        return
    reply = httpx.get(
        f"{BASE_URL}/0001-1000-annotations-v1.1.0.zip", follow_redirects=True, timeout=60
    )
    reply.raise_for_status()
    with zipfile.ZipFile(io.BytesIO(reply.content)) as archive:
        archive.extractall(target)


def download(folder: Path, names: Iterable[str]) -> None:
    """Keeps only the excerpts of the mix and of the guitars."""
    missing = [name for name in names if not _audio(folder, name).exists()]
    if not missing:
        return
    (folder / "audio").mkdir(parents=True, exist_ok=True)
    with (
        httpx.Client(follow_redirects=True, timeout=120) as client,
        open_remote(client, f"{BASE_URL}/0001-1000-audio-mixes.zip") as mixes,
        open_remote(client, f"{BASE_URL}/0001-1000-audio-multitracks.zip") as tracks,
    ):
        recorded = set(tracks.namelist())
        for name in missing:
            first = _full_band(folder, name) or 0.0
            guitars = [f"{name}_{guitar}.flac" for guitar in GUITARS]
            _save(_stem(folder, name), first, [(tracks, g) for g in guitars if g in recorded])
            # Last, because it says that this song is complete.
            _save(_audio(folder, name), first, [(mixes, f"{name}_mix.flac")])


def load(folder: Path, name: str) -> Excerpt:
    first = _full_band(folder, name) or 0.0
    parts = {
        instrument: cut(notes, first)
        for instrument, notes in _notes(folder, name).items()
        if instrument != "Drums"
    }
    playing = [parts[guitar] for guitar in GUITARS if parts.get(guitar)]
    rows = _rows(folder, name, "beatinfo")
    times = [float(row[0]) for row in rows]
    chords = (
        (start, end, _harte(row[3])) for (start, end), row in zip(pairwise(times), rows, strict=False)
    )
    spans, labels = cut_spans(chords, first)
    others = [n for name, notes in parts.items() if name not in GUITARS for n in notes]
    return Excerpt(
        name=name,
        audio=_audio(folder, name),
        notes=together(playing),
        beats=[time - first for time in times if first <= time < first + SECONDS],
        chord_intervals=spans,
        chord_labels=labels,
        guitars=len(playing),
        others=sorted(others, key=lambda n: n.start),
        stem=_stem(folder, name),
    )


def _audio(folder: Path, name: str) -> Path:
    return folder / "audio" / f"{name}.wav"


def _stem(folder: Path, name: str) -> Path:
    return folder / "audio" / f"{name}_guitar.wav"


def _save(target: Path, first: float, parts: Iterable[tuple[zipfile.ZipFile, str]]) -> None:
    import soundfile  # noqa: PLC0415 - comes with the models

    total, rate = 0.0, 0
    for archive, member in parts:
        with soundfile.SoundFile(io.BytesIO(archive.read(member))) as song:
            rate = song.samplerate
            song.seek(round(first * rate))
            total = total + song.read(SECONDS * rate, always_2d=True, fill_value=0.0)
    soundfile.write(target, total, rate, subtype="PCM_16")


def _full_band(folder: Path, name: str) -> float | None:
    """Where the first part starts in which they all play."""
    for start, _, _, _, instruments, _ in _rows(folder, name, "segments"):
        playing = instruments.strip("[]").split(",")
        kinds = ("Piano", "Bass", "Drums")
        if any(g in playing for g in _CHORD_GUITARS) and all(k in instruments for k in kinds):
            return float(start)
    return None


def _notes(folder: Path, name: str) -> dict[str, list[LabelledNote]]:
    """Each row lists the notes that sound in each instrument. A plus marks those that start."""
    text = _path(folder, name, "onsets").read_text(encoding="utf-8")
    instruments = re.findall(r"@ATTRIBUTE 'Onset events of (\w+)'", text)
    notes: dict[str, list[LabelledNote]] = {instrument: [] for instrument in instruments}
    sounding: dict[tuple[str, int], float] = {}
    for time, *columns in _rows(folder, name, "onsets"):
        now = float(time)
        for instrument, column in zip(instruments, columns, strict=True):
            marks = [mark for mark in column.strip("[]").split(",") if mark]
            held = {int(mark) for mark in marks if not mark.startswith("+")}
            for key in [k for k in sounding if k[0] == instrument and k[1] not in held]:
                start = sounding.pop(key)
                notes[instrument].append(LabelledNote(start, now, key[1], ANY_STRING))
            for mark in marks:
                if mark.startswith("+"):
                    sounding[instrument, int(mark)] = now
    return notes


def _harte(chord: str) -> str:
    match = _CHORD.fullmatch(chord)
    return f"{match[1]}:{match[2]}" if match else "N"


def _rows(folder: Path, name: str, kind: str) -> list[list[str]]:
    lines = _path(folder, name, kind).read_text(encoding="utf-8").splitlines()
    data = [line for line in lines if line[:1].isdigit()]
    return list(csv.reader(data, quotechar="'"))


def _path(folder: Path, name: str, kind: str) -> Path:
    return folder / "labels" / f"{name}_{kind}.arff"
