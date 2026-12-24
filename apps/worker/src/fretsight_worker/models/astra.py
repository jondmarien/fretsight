"""Optional: let GPT-6.3 Astra listen to the song and comment on the draft.

Its timing is unreliable, so it may only add warnings, name sections and comment on tunings. The
reply is untrusted input: it is validated, cleaned and shortened before it touches the song.
"""

# ruff: noqa: PLC0415 - heavy packages load only when a song needs them

from __future__ import annotations

import base64
import io
import json
import logging
import re
from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, Field

from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.models.pcm import read_stereo
from fretsight_worker.types import SAMPLE_RATE, Audio, Report

logger = logging.getLogger(__name__)

MODEL = "gpt-6.3-astra"
TIMEOUT_SECONDS = 180.0
MAX_AUDIO_MS = 20 * 60 * 1000
MAX_DATA_URL = 50 * 1024 * 1024
MAX_OUTPUT_TOKENS = 8000
MAX_CHORDS_SENT = 800
MAX_NEW_WARNINGS = 5

SKIPPED = "The optional AI review did not finish, so this song was not reviewed."
PREFIX = "AI review: "

INSTRUCTIONS = """\
You review an automatic guitar transcription against its recording. Listen to the audio and \
compare it with the JSON draft. Never correct notes, chords or timing yourself.
Answer with one JSON object and nothing else:
{"sections": [{"id": "<id from the draft>", "name": "<Intro, Verse, Chorus, Bridge, Solo, ...>"}],
 "tuningComments": [{"suggestion": <index in the draft>, "comment": "<one short sentence>"}],
 "warnings": ["<one short sentence about a passage the player should check by ear>"]}
Use empty lists when you have nothing certain to add."""


class SectionName(BaseModel):
    id: str
    name: str


class TuningComment(BaseModel):
    suggestion: Annotated[int, Field(ge=0, le=4)]
    comment: str


class Reply(BaseModel):
    sections: Annotated[list[SectionName], Field(max_length=100)] = []
    tuningComments: Annotated[list[TuningComment], Field(max_length=20)] = []
    warnings: Annotated[list[str], Field(max_length=50)] = []


class AstraReviewer:
    name = "astra"
    version = MODEL
    device_used = "openai"

    def __init__(self, api_key: str, *, connect: Callable[[str], Any] | None = None) -> None:
        if not api_key:
            raise ValueError("The Astra reviewer needs an OpenAI API key")
        self._api_key = api_key
        self._connect = connect or _connect

    def review(self, draft: SongAnalysis, audio: Audio, report: Report) -> SongAnalysis:
        report(0.0)
        try:
            reviewed = apply_reply(draft, self._ask(draft, audio))
        except Exception as error:
            # Only the type: the text can quote the request, and the review is never essential.
            logger.warning("Astra review skipped (%s)", type(error).__name__)
            reviewed = _with_warnings(draft, [SKIPPED])
        report(1.0)
        return reviewed

    def _ask(self, draft: SongAnalysis, audio: Audio) -> Reply:
        if audio.duration_ms > MAX_AUDIO_MS:
            raise ValueError("The recording is too long to review")
        sound = "data:audio/mpeg;base64," + base64.b64encode(encode_mp3(audio.path)).decode("ascii")
        if len(sound) > MAX_DATA_URL:
            raise ValueError("The recording is too large to review")
        response = self._connect(self._api_key).responses.create(
            model=MODEL,
            store=False,
            max_output_tokens=MAX_OUTPUT_TOKENS,
            instructions=INSTRUCTIONS,
            input=[
                {
                    "role": "user",
                    "content": [
                        {"type": "input_text", "text": json.dumps(summarize(draft))},
                        {"type": "input_audio", "audio_url": sound},
                    ],
                }
            ],
        )
        return parse_reply(response.output_text)


def _connect(api_key: str) -> Any:
    from openai import OpenAI  # ty: ignore[import-not-found] - an optional extra

    return OpenAI(api_key=api_key, timeout=TIMEOUT_SECONDS, max_retries=1)


def encode_mp3(path: Path) -> bytes:
    import soundfile

    mono = read_stereo(path).mean(axis=0)
    buffer = io.BytesIO()
    with soundfile.SoundFile(buffer, "w", SAMPLE_RATE, 1, format="MP3") as file:
        # One second at a time: some libsndfile encoders keep the whole block on the stack.
        for start in range(0, len(mono), SAMPLE_RATE):
            file.write(mono[start : start + SAMPLE_RATE])
    return buffer.getvalue()


def summarize(draft: SongAnalysis) -> dict[str, Any]:
    """What the model needs to compare. Title and artist stay here: they are the user's own text."""
    starts = [bar.startMs for bar in draft.bars]
    return {
        "tempoBpm": draft.tempoBpm,
        "key": f"{draft.key.tonic} {draft.key.mode}" if draft.key else None,
        "sections": [
            {
                "id": section.id,
                "name": section.name,
                "startSeconds": starts[section.startBar] / 1000,
            }
            for section in draft.sections
        ],
        "chords": [
            {"bar": chord.bar, "startSeconds": starts[chord.bar] / 1000, "symbol": chord.symbol}
            for chord in draft.chords[:MAX_CHORDS_SENT]
        ],
        "tuningSuggestions": [
            {"tuning": item.tuning.name, "capo": item.capo} for item in draft.suggestions
        ],
    }


def parse_reply(text: str) -> Reply:
    """Accepts the JSON object with or without a Markdown fence. Raises ValueError otherwise."""
    fenced = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", text, re.DOTALL)
    return Reply.model_validate_json(fenced[1] if fenced else text)


def apply_reply(draft: SongAnalysis, reply: Reply) -> SongAnalysis:
    song = draft.model_copy(deep=True)
    names = {item.id: _clean(item.name, 60) for item in reply.sections}
    for section in song.sections:
        section.name = names.get(section.id) or section.name
    for item in reply.tuningComments:
        comment = _clean(PREFIX + item.comment, 160)
        if item.suggestion < len(song.suggestions) and _clean(item.comment, 160):
            reasons = song.suggestions[item.suggestion].reasons
            if len(reasons) < 5:
                reasons.append(comment)
    warnings = [
        _clean(PREFIX + text, 300)
        for text in reply.warnings[:MAX_NEW_WARNINGS]
        if _clean(text, 300)
    ]
    return _with_warnings(song, warnings)


def _with_warnings(song: SongAnalysis, warnings: list[str]) -> SongAnalysis:
    """Validates on the way out, so a bad reply can never produce an invalid song."""
    data = song.model_dump(mode="json")
    existing = data["provenance"]["warnings"]
    data["provenance"]["warnings"] = [*existing, *warnings][:20]
    return SongAnalysis.model_validate(data)


def _clean(text: str, limit: int) -> str:
    """One line of printable text."""
    printable = "".join(char if char.isprintable() else " " for char in text)
    return " ".join(printable.split())[:limit].strip()
