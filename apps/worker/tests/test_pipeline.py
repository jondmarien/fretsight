"""The real pipeline with fake models, a real ffmpeg and the real music code."""

import json
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from support.fake_api import TOKEN, JobState, running_api
from support.jobs import make_lease

from fretsight_worker.client import ApiClient
from fretsight_worker.jobs import JobRunner
from fretsight_worker.media import RECORDING_RATE, Media, write_wav
from fretsight_worker.pipeline import AnalysisPipeline
from fretsight_worker.settings import Settings
from fretsight_worker.types import (
    SAMPLE_RATE,
    Audio,
    BeatGrid,
    RawChord,
    RawNote,
    StageError,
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


class DoubtfulNotes(Fake):
    """Every second note is a quiet one, two octaves above the rest."""

    def transcribe(self, guitar: Audio, report) -> list[RawNote]:
        return [
            RawNote(500 * i, 500 * i + 450, 79 if i % 2 else 55, 0.35 if i % 2 else 0.9)
            for i in range(16)
        ]


def stages(**changes: object) -> Stages:
    parts = {
        "separator": FakeSeparator(),
        "beats": FakeBeats(),
        "chords": FakeChords(),
        "notes": FakeNotes(),
    }
    return Stages(**(parts | changes))  # type: ignore[arg-type]


def analyze(
    tmp_path: Path,
    chosen: Stages,
    *,
    kind: str = "analyze",
    quiet: bool = False,
    lease_seconds: int = 60,
    wants_recording: bool = False,
    pipeline: dict[str, Any] | None = None,
    **api_behaviour: object,
) -> JobState:
    at = np.arange(SECONDS * SAMPLE_RATE) / SAMPLE_RATE
    tone = np.zeros_like(at) if quiet else 0.3 * np.sin(2 * np.pi * 196 * at)
    upload = tmp_path / "upload.wav"
    write_wav(upload, np.stack([tone, tone], axis=1))
    with running_api() as (api, url):
        lease = make_lease(kind, leaseSeconds=lease_seconds, wantsRecording=wants_recording)
        state = api.add(lease, upload.read_bytes())
        for name, value in api_behaviour.items():
            setattr(state, name, value)
        client = ApiClient(url, TOKEN, "tester")
        JobRunner(
            client,
            AnalysisPipeline(chosen, ytdlp_enabled=False, **(pipeline or {})),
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
        *("ingest", "separate", "beats", "chords", "notes", "review", "arrange", "finish")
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


def original_pitches(state: JobState) -> list[int]:
    song = state.completed.analysis
    original = next(item for item in song.arrangements if item.id == "original")
    return [n.midi for bar in original.bars for beat in bar.beats for n in beat.notes]


def interpretation(**changes: object) -> bytes:
    empty = {"chords": [], "falseNotes": [], "sections": [], "tuningHint": None, "style": None}
    return json.dumps(empty | changes).encode()


def test_an_interpretation_shapes_the_song(tmp_path: Path) -> None:
    answer = interpretation(
        chords=[{"startBeat": 0, "symbol": "C"}, {"startBeat": 8, "symbol": "F"}],
        falseNotes=[0, 4, 8, 12],
    )
    state = analyze(tmp_path, stages(), interpretation=answer)
    song = state.completed.analysis
    assert {chord.symbol for chord in song.chords} == {"C", "F"}
    pitches = original_pitches(state)
    assert 43 not in pitches
    assert 55 in pitches
    assert ("interpret", "astra") in [
        (record.stage, record.implementation) for record in song.provenance.stages
    ]
    assert not any("Wren" in warning for warning in song.provenance.warnings)
    assert [len(sent.notes) for sent in state.evidence] == [16]


def test_astra_sees_doubtful_notes_but_cannot_vouch_for_them(tmp_path: Path) -> None:
    state = analyze(tmp_path, stages(notes=DoubtfulNotes()), interpretation=interpretation())
    assert {note.confidence for note in state.evidence[0].notes} == {0.35, 0.9}
    assert 79 not in original_pitches(state)


@pytest.mark.parametrize("answer", [None, b"nonsense"])
def test_without_an_interpretation_doubtful_notes_go(tmp_path: Path, answer: bytes | None) -> None:
    state = analyze(tmp_path, stages(notes=DoubtfulNotes()), interpretation=answer)
    assert set(original_pitches(state)) == {55}
    provenance = state.completed.analysis.provenance
    assert any("Wren did not check" in warning for warning in provenance.warnings)
    assert "interpret" not in [record.stage for record in provenance.stages]


def test_a_broken_interpreter_costs_nothing_but_a_warning(tmp_path: Path) -> None:
    class Broken(Fake):
        def interpret(self, evidence, recording):
            raise RuntimeError("a bug")

    state = analyze(tmp_path, stages(), pipeline={"interpreter": lambda _: Broken()})
    warnings = state.completed.analysis.provenance.warnings
    assert any("Wren did not check" in warning for warning in warnings)


def test_the_whole_song_is_heard_when_the_server_wants_it(tmp_path: Path) -> None:
    answer = interpretation()
    state = analyze(tmp_path, stages(), wants_recording=True, interpretation=answer)
    [recording] = state.recordings
    assert recording
    assert len(recording) == SECONDS * RECORDING_RATE * 2
    assert np.abs(np.frombuffer(recording, dtype="<i2")).max() > 5000


def test_a_song_whose_sound_cannot_be_sent_is_still_checked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object) -> bytes:
        raise RuntimeError("no ffmpeg today")

    monkeypatch.setattr(Media, "recording", broken)
    answer = interpretation()
    state = analyze(tmp_path, stages(), wants_recording=True, interpretation=answer)
    assert state.recordings == [None]
    provenance = state.completed.analysis.provenance
    assert "interpret" in [record.stage for record in provenance.stages]


def test_the_lease_stays_alive_while_astra_thinks(tmp_path: Path) -> None:
    # A lease of 4 s means a heartbeat every second.
    state = analyze(
        tmp_path,
        stages(),
        lease_seconds=4,
        interpretation=interpretation(),
        interpret_seconds=3.5,
    )
    assert state.completed
    assert [item.stage for item in state.progress].count("review") >= 4


def test_a_separate_job_only_makes_tracks(tmp_path: Path) -> None:
    chosen = stages()
    state = analyze(tmp_path, chosen, kind="separate")
    assert state.completed.analysis is None
    assert len(state.tracks) == 4
    assert state.stages == ["ingest", "separate", "finish"]
    assert chosen.notes.heard == []


def test_tracks_are_encoded_while_the_models_listen(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    encoding = threading.Event()
    encode = Media.encode

    def announced(self: Media, *args: Any, **options: Any) -> None:
        encoding.set()
        encode(self, *args, **options)

    class Waiting(FakeNotes):
        def transcribe(self, guitar: Audio, report) -> list[RawNote]:
            assert encoding.wait(10), "the encoding waits for the notes"
            return super().transcribe(guitar, report)

    monkeypatch.setattr(Media, "encode", announced)
    assert len(analyze(tmp_path, stages(notes=Waiting())).tracks) == 4


def test_a_failed_song_stops_its_encoding(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def endless(self: Media, *_: object, check, **__: object) -> None:
        while True:
            check()
            time.sleep(0.01)

    class Failing(Fake):
        def transcribe(self, guitar: Audio, report) -> list[RawNote]:
            raise StageError("analysis_failed", "no notes today")

    monkeypatch.setattr(Media, "encode", endless)
    state = analyze(tmp_path, stages(notes=Failing()))
    assert state.failed.message == "no notes today"
    assert not state.tracks


def test_silence_is_refused_before_the_long_work(tmp_path: Path) -> None:
    state = analyze(tmp_path, stages(), quiet=True)
    assert state.failed.code == "no_audio"
    assert state.stages == ["ingest"]


def test_a_locked_upload_does_not_fail_the_song(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Virus scanners on Windows hold new files open for a moment."""
    unlink = Path.unlink

    def locked(path: Path, **options: bool) -> None:
        if path.name == "upload":
            raise PermissionError(13, "The process cannot access the file")
        unlink(path, **options)

    monkeypatch.setattr(Path, "unlink", locked)
    assert analyze(tmp_path, stages(), kind="separate").completed
