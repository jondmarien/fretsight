"""Asks the API to have Astra make sense of what our models measured.

Only the API talks to OpenAI and only the API holds a key. The worker opens untrusted media, so all
it can do is ask on behalf of the job it is working on.
"""

from __future__ import annotations

import logging
import threading
from bisect import bisect_left
from collections.abc import Callable, Sequence
from queue import Empty, SimpleQueue

import httpx
from pydantic import ValidationError

from fretsight_worker.client import ApiClient, ApiRejected, ApiUnavailable
from fretsight_worker.contracts import Interpretation, InterpretRequest, Lease
from fretsight_worker.types import BeatGrid, RawChord, RawNote

log = logging.getLogger(__name__)

MAX_NOTES = 12_000
"""The most notes an `InterpretRequest` may hold."""
_POLL_SECONDS = 0.2


class ApiInterpreter:
    """For one job. Waits on a thread, so a cancelled job does not sit out the answer."""

    name = "astra"
    version = "1"

    def __init__(self, client: ApiClient, lease: Lease, check: Callable[[], None]) -> None:
        self._client = client
        self._lease = lease
        self._check = check

    def interpret(
        self, evidence: InterpretRequest, recording: bytes | None = None
    ) -> Interpretation | None:
        answers: SimpleQueue[Interpretation | Exception | None] = SimpleQueue()

        def ask() -> None:
            try:
                answers.put(self._ask(evidence, recording))
            except Exception as error:  # handed to the thread that waits
                answers.put(error)

        threading.Thread(target=ask, name="interpret", daemon=True).start()
        while True:
            self._check()
            try:
                answer = answers.get(timeout=_POLL_SECONDS)
                break
            except Empty:
                continue
        if isinstance(answer, (ApiUnavailable, ApiRejected)):
            log.warning("no interpretation: %s", answer)
            return None
        if isinstance(answer, Exception):
            raise answer
        if answer and not _fits(answer, evidence):
            log.warning("no interpretation: the answer points at beats or notes that do not exist")
            return None
        return answer

    def _ask(self, evidence: InterpretRequest, recording: bytes | None) -> Interpretation | None:
        try:
            return self._client.interpret(self._lease, evidence, recording)
        except ApiRejected as error:
            if recording is None or error.status != httpx.codes.REQUEST_ENTITY_TOO_LARGE:
                raise
        # Turned away at the door, by a proxy maybe, so nothing has been paid for.
        log.warning("the recording was too large to send; asking without it")
        return self._client.interpret(self._lease, evidence)


def gather_evidence(
    grid: BeatGrid, chords: Sequence[RawChord], notes: Sequence[RawNote], duration_ms: float
) -> InterpretRequest | None:
    """None if there is nothing to interpret: every answer is given in beats, and it costs money."""
    if len(grid.beats_ms) < 2 or not (chords or notes):
        return None
    try:
        return InterpretRequest.model_validate(
            {
                "durationMs": duration_ms,
                "beatsMs": [round(beat, 1) for beat in grid.beats_ms],
                "downbeats": sorted({_nearest(grid.beats_ms, time) for time in grid.downbeats_ms}),
                "chords": [
                    {
                        "startMs": round(chord.start_ms, 1),
                        "endMs": round(chord.end_ms, 1),
                        "symbol": chord.symbol,
                        "confidence": round(chord.confidence, 3),
                    }
                    for chord in chords
                ],
                "notes": [
                    {
                        "startMs": round(note.start_ms, 1),
                        "endMs": round(note.end_ms, 1),
                        "midi": note.midi,
                        "confidence": round(note.confidence, 3),
                    }
                    for note in notes
                ],
            }
        )
    except ValidationError as error:
        problems = {".".join(map(str, item["loc"][:1])): item["type"] for item in error.errors()}
        log.warning("this song does not fit an interpretation request: %s", problems)
        return None


def strongest(notes: list[RawNote], limit: int = MAX_NOTES) -> list[RawNote]:
    """At most `limit` notes, in their old order. The weakest ones are mostly noise anyway."""
    if len(notes) <= limit:
        return notes
    ranked = sorted(range(len(notes)), key=lambda index: -notes[index].confidence)
    return [notes[index] for index in sorted(ranked[:limit])]


def _fits(answer: Interpretation, evidence: InterpretRequest) -> bool:
    beats = [item.startBeat for item in (*answer.chords, *answer.sections)]
    return all(beat < len(evidence.beatsMs) for beat in beats) and all(
        note < len(evidence.notes) for note in answer.falseNotes
    )


def _nearest(times: Sequence[float], time: float) -> int:
    after = min(bisect_left(times, time), len(times) - 1)
    before = max(after - 1, 0)
    return before if time - times[before] <= times[after] - time else after
