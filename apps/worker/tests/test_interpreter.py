import json
import threading
import time
from collections.abc import Callable, Iterator

import httpx
import pytest
from support.fake_api import TOKEN, FakeApi, JobState, running_api
from support.jobs import make_lease

from fretsight_worker import client as client_module
from fretsight_worker.client import ApiClient, LeaseLost
from fretsight_worker.contracts import Interpretation, InterpretRequest
from fretsight_worker.interpreter import (
    MAX_NOTES,
    ApiInterpreter,
    gather_evidence,
    strongest,
)
from fretsight_worker.music.interpretation import sure_notes
from fretsight_worker.progress import ShuttingDown
from fretsight_worker.types import BeatGrid, RawChord, RawNote

GRID = BeatGrid([0.0, 500.04, 1000.0, 1500.0], [0.0, 1000.0])
CHORDS = [RawChord(0, 2000, "Am7", 0.61234)]
NOTES = [RawNote(10, 400, 45, 0.9), RawNote(510, 900, 57, 0.2), RawNote(1010, 1400, 60, 0.4)]
ANSWER = {
    "chords": [{"startBeat": 0, "symbol": "Am"}],
    "falseNotes": [1],
    "sections": [{"startBeat": 0, "name": "Verse"}],
    "tuningHint": None,
    "style": "fingerpicking",
}


def evidence() -> InterpretRequest:
    found = gather_evidence(GRID, CHORDS, NOTES, 2000)
    assert found
    return found


@pytest.fixture
def api() -> Iterator[tuple[FakeApi, str]]:
    with running_api() as running:
        yield running


Ask = Callable[..., Interpretation | None]


@pytest.fixture
def job(api: tuple[FakeApi, str]) -> JobState:
    return api[0].add(make_lease())


@pytest.fixture
def ask(api: tuple[FakeApi, str], job: JobState) -> Iterator[Ask]:
    client = ApiClient(api[1], TOKEN, "tester", sleep=lambda _: None)

    def interpret(
        check: Callable[[], None] = lambda: None, recording: bytes | None = None
    ) -> Interpretation | None:
        return ApiInterpreter(client, job.lease, check).interpret(evidence(), recording)

    yield interpret
    client.close()


def test_evidence_holds_what_was_measured() -> None:
    sent = evidence()
    assert sent.durationMs == 2000
    assert sent.beatsMs == [0, 500, 1000, 1500]
    assert sent.downbeats == [0, 2]
    assert [(c.symbol, c.confidence) for c in sent.chords] == [("Am7", 0.612)]
    assert [(n.startMs, n.midi) for n in sent.notes] == [(10, 45), (510, 57), (1010, 60)]


def test_downbeats_point_at_the_nearest_beat_once() -> None:
    grid = BeatGrid([100.0, 600.0, 1100.0], [0.0, 90.0, 590.0, 1090.0, 5000.0])
    found = gather_evidence(grid, CHORDS, [], 2000)
    assert found
    assert found.downbeats == [0, 1, 2]


def test_nothing_is_asked_without_beats_or_music() -> None:
    assert gather_evidence(BeatGrid([], []), CHORDS, NOTES, 2000) is None
    assert gather_evidence(GRID, [], [], 2000) is None


def test_a_song_beyond_the_limits_of_the_contract_is_not_sent() -> None:
    beats = [float(i) for i in range(9000)]
    assert gather_evidence(BeatGrid(beats, []), CHORDS, NOTES, 9000) is None


def test_too_many_notes_lose_the_weakest_and_keep_their_order() -> None:
    weak = [RawNote(i, i + 1, 50, 0.1) for i in range(0, 200, 2)]
    strong = [RawNote(i, i + 1, 50, 0.8) for i in range(1, 2 * MAX_NOTES, 2)]
    notes = sorted(weak + strong, key=lambda note: note.start_ms)
    kept = strongest(notes)
    assert kept == strong
    assert gather_evidence(GRID, [], kept, 2000)
    assert strongest(NOTES) == NOTES


def test_the_fallback_keeps_notes_from_0_4_on() -> None:
    assert [note.midi for note in sure_notes(NOTES)] == [45, 60]


def test_the_api_gets_the_evidence_and_its_answer_comes_back(ask: Ask, job: JobState) -> None:
    job.interpretation = json.dumps(ANSWER).encode()
    answer = ask()
    assert answer
    assert answer.model_dump() == ANSWER
    assert job.evidence == [evidence()]
    assert job.recordings == [None]


def test_the_recording_travels_with_the_evidence(ask: Ask, job: JobState) -> None:
    job.interpretation = json.dumps(ANSWER).encode()
    recording = bytes(range(256)) * 40
    assert ask(recording=recording)
    assert job.evidence == [evidence()]
    assert job.recordings == [recording]


def test_a_recording_that_is_too_large_does_not_cost_the_check(ask: Ask, job: JobState) -> None:
    job.interpretation = json.dumps(ANSWER).encode()
    job.refuse_recording = True
    assert ask(recording=b"\0" * 64)
    assert job.recordings == [None]


@pytest.mark.parametrize(
    "reply",
    [
        None,
        b"",
        b"not json",
        b'{"chords": []}',
        json.dumps(ANSWER | {"extra": 1}).encode(),
        json.dumps(ANSWER | {"falseNotes": [3]}).encode(),
        json.dumps(ANSWER | {"chords": [{"startBeat": 4, "symbol": "C"}]}).encode(),
        json.dumps(ANSWER | {"sections": [{"startBeat": 4, "name": "End"}]}).encode(),
    ],
)
def test_no_answer_or_a_bad_one_is_none(ask: Ask, job: JobState, reply: bytes | None) -> None:
    job.interpretation = reply
    assert ask() is None


def test_an_api_that_fails_is_asked_only_once(ask: Ask, job: JobState, api) -> None:
    """Every request that gets through costs money."""
    job.interpretation = json.dumps(ANSWER).encode()
    api[0].failing = True
    before = api[0].requests
    assert ask() is None
    assert api[0].requests == before + 1


def test_a_timeout_is_none(ask: Ask, job: JobState, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(client_module, "_INTERPRET_TIMEOUT", httpx.Timeout(5, read=0.2))
    job.interpretation = json.dumps(ANSWER).encode()
    job.interpret_seconds = 3
    started = time.monotonic()
    assert ask() is None
    assert time.monotonic() - started < 2


def test_a_lost_lease_cancels_the_job(ask: Ask, job: JobState) -> None:
    job.gone = True
    with pytest.raises(LeaseLost):
        ask()


def test_a_shutdown_does_not_wait_for_the_answer(ask: Ask, job: JobState) -> None:
    job.interpretation = json.dumps(ANSWER).encode()
    job.interpret_seconds = 5
    stop = threading.Event()

    def check() -> None:
        if stop.is_set():
            raise ShuttingDown("stop")

    threading.Timer(0.3, stop.set).start()
    started = time.monotonic()
    with pytest.raises(ShuttingDown):
        ask(check)
    assert time.monotonic() - started < 3
