"""The real pipeline with fake models, a real ffmpeg and the real music code."""

import threading
from pathlib import Path

import numpy as np
import pytest
from support.fake_api import TOKEN, JobState, running_api
from support.jobs import make_lease

from fretsight_worker.client import ApiClient
from fretsight_worker.jobs import JobRunner
from fretsight_worker.media import Media, write_wav
from fretsight_worker.pipeline import AnalysisPipeline
from fretsight_worker.settings import Settings
from fretsight_worker.types import (
    SAMPLE_RATE,
    Audio,
    BeatGrid,
    RawChord,
    RawNote,
    Stages,
    Stems,
)
from fretsight_worker.workspace import Workspace

SECONDS = 8


class Fake:
    name = "fake"
    version = "1"


class FakeSeparator(Fake):
    device_used = "cuda"

    def separate(self, audio: Audio, out_dir: Path, report) -> Stems:
        report(1.0)
        paths = [out_dir / f"{name}.wav" for name in ("instrumental", "guitarless", "guitar")]
        for path in paths:
            path.write_bytes(audio.path.read_bytes())
        return Stems(*paths)


class NoSeparator(Fake):
    def separate(self, audio: Audio, out_dir: Path, report) -> Stems:
        return Stems(None, None, None)


class FakeBeats(Fake):
    def track(self, audio: Audio, report) -> BeatGrid:
        beats = [500.0 * i for i in range(SECONDS * 2)]
        return BeatGrid(beats, beats[::4])


class FakeChords(Fake):
    def detect(self, audio: Audio, stems: Stems, report) -> list[RawChord]:
        return [RawChord(0, 4000, "G", 0.9), RawChord(4000, 8000, "Em", 0.8)]


class FakeNotes(Fake):
    def __init__(self) -> None:
        self.heard: list[str] = []

    def transcribe(self, guitar: Audio, report) -> list[RawNote]:
        self.heard.append(guitar.path.name)
        pitches = [43, 55, 59, 62] * 4
        return [RawNote(500 * i, 500 * i + 450, midi, 0.9) for i, midi in enumerate(pitches)]


class BrokenReviewer(Fake):
    def review(self, draft, audio, report):
        raise RuntimeError("the service is down")


class TitleReviewer(Fake):
    def review(self, draft, audio, report):
        return draft.model_copy(update={"tempoBpm": 121})


def stages(**changes: object) -> Stages:
    parts = {
        "separator": FakeSeparator(),
        "beats": FakeBeats(),
        "chords": FakeChords(),
        "notes": FakeNotes(),
    }
    return Stages(**(parts | changes))  # type: ignore[arg-type]


def analyze(tmp_path: Path, chosen: Stages, *, kind: str = "analyze", quiet=False) -> JobState:
    time = np.arange(SECONDS * SAMPLE_RATE) / SAMPLE_RATE
    tone = np.zeros_like(time) if quiet else 0.3 * np.sin(2 * np.pi * 196 * time)
    upload = tmp_path / "upload.wav"
    write_wav(upload, np.stack([tone, tone], axis=1))
    with running_api() as (api, url):
        state = api.add(make_lease(kind), upload.read_bytes())
        client = ApiClient(url, TOKEN, "tester")
        JobRunner(
            client,
            AnalysisPipeline(chosen, ytdlp_enabled=False),
            Media.from_settings(Settings(worker_token=TOKEN)),
            Workspace(tmp_path / "work"),
            threading.Event(),
        ).run(state.lease)
        client.close()
    return state


def test_a_song_goes_through_every_stage(tmp_path: Path) -> None:
    chosen = stages()
    state = analyze(tmp_path, chosen)
    assert state.failed is None
    song = state.completed.analysis

    assert (song.title, song.artist, song.durationMs) == ("My Song", "Somebody", SECONDS * 1000)
    assert song.tempoBpm == pytest.approx(120, abs=1)
    assert {chord.symbol for chord in song.chords} == {"G", "Em"}
    original = next(item for item in song.arrangements if item.id == "original")
    assert {n.midi for bar in original.bars for beat in bar.beats for n in beat.notes} >= {43, 55}
    assert set(state.tracks) == {"original", "instrumental", "guitarless", "guitar"}
    assert all(data[4:8] == b"ftyp" for data in state.tracks.values())
    assert state.stages == [
        *("ingest", "separate", "beats", "chords", "notes", "arrange", "finish")
    ]
    assert chosen.notes.heard == ["guitar.wav"]


def test_provenance_records_what_really_ran(tmp_path: Path) -> None:
    provenance = analyze(tmp_path, stages()).completed.analysis.provenance
    assert provenance.pipeline == "real"
    assert [(s.stage, s.implementation, s.device) for s in provenance.stages] == [
        ("separate", "fake", "cuda"),
        ("beats", "fake", None),
        ("chords", "fake", None),
        ("notes", "fake", None),
        ("arrange", "fretsight", None),
    ]


def test_without_separation_the_mix_is_used_and_the_user_is_told(tmp_path: Path) -> None:
    chosen = stages(separator=NoSeparator())
    state = analyze(tmp_path, chosen)
    assert set(state.tracks) == {"original"}
    assert chosen.notes.heard == ["original.wav"]
    warnings = state.completed.analysis.provenance.warnings
    assert any("not separated" in warning for warning in warnings)


def test_a_broken_reviewer_costs_nothing_but_a_warning(tmp_path: Path) -> None:
    state = analyze(tmp_path, stages(reviewer=BrokenReviewer()))
    provenance = state.completed.analysis.provenance
    assert any("review" in warning for warning in provenance.warnings)
    assert "review" not in [record.stage for record in provenance.stages]
    assert "review" in state.stages


def test_a_review_is_kept_and_recorded(tmp_path: Path) -> None:
    song = analyze(tmp_path, stages(reviewer=TitleReviewer())).completed.analysis
    assert song.tempoBpm == 121
    assert song.provenance.stages[-1].stage == "review"


def test_a_separate_job_only_makes_tracks(tmp_path: Path) -> None:
    chosen = stages()
    state = analyze(tmp_path, chosen, kind="separate")
    assert state.completed.analysis is None
    assert len(state.tracks) == 4
    assert state.stages == ["ingest", "separate", "finish"]
    assert chosen.notes.heard == []


def test_silence_is_refused(tmp_path: Path) -> None:
    assert analyze(tmp_path, stages(), quiet=True).failed.code == "no_audio"
