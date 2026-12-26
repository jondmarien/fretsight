"""Reads the popular music of the RWC Music Database (Goto et al., ISMIR 2002, CC BY-NC 4.0).

Songs that were written and recorded for research, most of them with a real guitar. The notes were
written down by ear and lined up with the sound (Balke et al., TISMIR 2026), so they are less exact
than those of GuitarSet. The beat model and the chord model were trained on these songs.

https://zenodo.org/records/18656623, https://github.com/rwc-music/rwc-annotations
"""

from __future__ import annotations

import csv
import io
import re
import tarfile
import warnings
import wave
from collections.abc import Iterable
from pathlib import Path, PurePosixPath

import httpx

from fretsight_worker.evaluation.excerpts import (
    ANY_STRING,
    SECONDS,
    Excerpt,
    busiest,
    cut,
    cut_spans,
    together,
)
from fretsight_worker.evaluation.guitarset import LabelledNote
from fretsight_worker.evaluation.remote_zip import open_remote

AUDIO_URL = "https://zenodo.org/records/18656623/files/RWC-P.zip"
_COMMIT = "0a1a6c31dbe73a7f5d44f7caef8cd0999402a4c2"
LABELS_URL = f"https://codeload.github.com/rwc-music/rwc-annotations/tar.gz/{_COMMIT}"
_LABELS = "01_annotations_preprocessed"

GUITARS = range(24, 32)
"""Programs of General MIDI."""
_NO_GUITAR = re.compile(r"drum|perc|hihat", re.IGNORECASE)
"""Some extra drum parts have the program of a guitar. Their names give them away."""


def songs(folder: Path) -> list[str]:
    """The songs with a real guitar, by number."""
    with (folder / "labels" / "metadata.csv").open(encoding="utf-8") as file:
        return [
            row["RWCID"]
            for row in csv.DictReader(file, delimiter=";")
            if row["CollID"] == "P" and "Gt" in row["LiveInstruments"]
        ]


def download_labels(folder: Path) -> None:
    target = folder / "labels"
    if target.exists():
        return
    reply = httpx.get(LABELS_URL, follow_redirects=True, timeout=60)
    reply.raise_for_status()
    with tarfile.open(fileobj=io.BytesIO(reply.content)) as archive:
        for member in archive:
            inside = PurePosixPath(member.name).relative_to(PurePosixPath(member.name).parts[0])
            wanted = "RWC-P" in inside.parts or inside.name == "metadata.csv"
            if member.isfile() and wanted:
                member.name = str(inside)
                archive.extract(member, target, filter="data")


def download(folder: Path, names: Iterable[str]) -> None:
    """Keeps only the excerpts: a whole song is about 40 MB."""
    missing = [name for name in names if not _audio(folder, name).exists()]
    if not missing:
        return
    (folder / "audio").mkdir(parents=True, exist_ok=True)
    with (
        httpx.Client(follow_redirects=True, timeout=120) as client,
        open_remote(client, AUDIO_URL) as archive,
    ):
        for name in missing:
            first = _first(_parts(folder, name)[0])
            with archive.open(f"RWC-P/{name}.wav") as member, wave.open(member) as song:
                song.setpos(round(first * song.getframerate()))
                sound = song.readframes(SECONDS * song.getframerate())
                unfinished = _audio(folder, name).with_suffix(".part")
                with wave.open(str(unfinished), "wb") as file:
                    file.setparams(song.getparams())
                    file.writeframes(sound)
            unfinished.rename(_audio(folder, name))


def load(folder: Path, name: str) -> Excerpt:
    guitars, others = _parts(folder, name)
    first = _first(guitars)
    playing = [part for part in (cut(notes, first) for notes in guitars) if part]
    spans, labels = cut_spans(
        ((float(a), float(b), chord) for a, b, chord in _rows(folder, "chords", name)), first
    )
    beats = [float(time) - first for time, _ in _rows(folder, "beats", name)]
    return Excerpt(
        name=name,
        audio=_audio(folder, name),
        notes=together(playing),
        beats=[beat for beat in beats if 0 <= beat < SECONDS],
        chord_intervals=spans,
        chord_labels=labels,
        guitars=len(playing),
        others=sorted(cut(others, first), key=lambda n: n.start),
        stem=None,
    )


def _audio(folder: Path, name: str) -> Path:
    return folder / "audio" / f"{name}.wav"


def _first(guitars: list[list[LabelledNote]]) -> float:
    notes = [note for part in guitars for note in part]
    return busiest((note.start for note in notes), max(note.end for note in notes))


def _parts(folder: Path, name: str) -> tuple[list[list[LabelledNote]], list[LabelledNote]]:
    """What each guitar plays, and what everybody else plays."""
    import pretty_midi  # noqa: PLC0415 - comes with the models

    path = folder / "labels" / _LABELS / "MIDI_aligned" / "RWC-P" / f"{name}.mid"
    with warnings.catch_warnings():
        # Most of these files have a tempo in more than one track. The times are right.
        warnings.simplefilter("ignore")
        song = pretty_midi.PrettyMIDI(str(path))
    guitars, others = [], []
    for part in song.instruments:
        if part.is_drum or _NO_GUITAR.search(part.name):
            continue
        notes = [LabelledNote(n.start, n.end, n.pitch, ANY_STRING) for n in part.notes]
        if part.program in GUITARS:
            guitars.append(notes)
        else:
            others += notes
    return guitars, others


def _rows(folder: Path, kind: str, name: str) -> list[list[str]]:
    path = folder / "labels" / _LABELS / kind / "RWC-P" / f"{name}.csv"
    with path.open(encoding="utf-8") as file:
        return list(csv.reader(file, delimiter=";"))[1:]
