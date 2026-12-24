"""Against a fake OpenAI client. The real service has never been called from these tests."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from types import SimpleNamespace

import pytest

from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.models.astra import SKIPPED, AstraReviewer, apply_reply, parse_reply

KEY = "sk-test-not-a-real-key"
DEMO = Path(__file__).resolve().parents[4] / "fixtures/demo-song.json"


@pytest.fixture
def draft() -> SongAnalysis:
    return SongAnalysis.model_validate(json.loads(DEMO.read_text(encoding="utf-8")))


class FakeClient:
    def __init__(self, reply: str | Exception) -> None:
        self.reply = reply
        self.requests: list[dict] = []
        self.responses = self

    def create(self, **request) -> SimpleNamespace:
        self.requests.append(request)
        if isinstance(self.reply, Exception):
            raise self.reply
        return SimpleNamespace(output_text=self.reply)


def without_comments(song: SongAnalysis) -> dict:
    data = song.model_dump(mode="json")
    data["provenance"].pop("warnings")
    for section in data["sections"]:
        section.pop("name")
    for suggestion in data["suggestions"]:
        suggestion.pop("reasons")
    return data


def test_a_reply_changes_only_names_and_comments(draft: SongAnalysis) -> None:
    section = draft.sections[0]
    reply = parse_reply(
        json.dumps(
            {
                "sections": [
                    {"id": section.id, "name": " Pre\nchorus \u0007"},
                    {"id": "?", "name": "X"},
                ],
                "tuningComments": [{"suggestion": 0, "comment": "Sounds right."}],
                "warnings": ["Check bar 3."],
                "chords": [{"bar": 1, "symbol": "Z"}],
                "tempoBpm": 1,
            }
        )
    )
    song = apply_reply(draft, reply)
    assert song.sections[0].name == "Pre chorus"
    assert song.sections[1:] == draft.sections[1:]
    assert song.suggestions[0].reasons[-1] == "AI review: Sounds right."
    assert song.provenance.warnings[-1] == "AI review: Check bar 3."
    assert without_comments(song) == without_comments(draft)


def test_oversized_replies_are_cut_to_fit(draft: SongAnalysis) -> None:
    reply = parse_reply(
        json.dumps(
            {
                "sections": [{"id": section.id, "name": "n" * 500} for section in draft.sections],
                "tuningComments": [{"suggestion": 0, "comment": "c" * 500}] * 9,
                "warnings": ["w" * 900] * 40,
            }
        )
    )
    song = apply_reply(draft, reply)
    assert len(song.sections[0].name) == 60
    assert len(song.suggestions[0].reasons) == 5
    assert len(song.provenance.warnings) == len(draft.provenance.warnings) + 5


def test_empty_values_change_nothing(draft: SongAnalysis) -> None:
    reply = parse_reply(
        json.dumps(
            {
                "sections": [{"id": draft.sections[0].id, "name": " \n"}],
                "tuningComments": [
                    {"suggestion": 0, "comment": ""},
                    {"suggestion": 4, "comment": "x"},
                ],
                "warnings": ["", "\u0000"],
            }
        )
    )
    assert apply_reply(draft, reply) == draft


def test_a_markdown_fence_is_accepted() -> None:
    assert parse_reply('```json\n{"warnings": ["a"]}\n```').warnings == ["a"]


@pytest.mark.parametrize(
    "text", ["", "Sure! Here it is.", "[]", '{"warnings": "a"}', '{"sections": [{"id": 1}]}']
)
def test_malformed_replies_are_refused(text: str) -> None:
    with pytest.raises(ValueError):
        parse_reply(text)


def test_the_request_is_private_and_carries_no_title(
    draft: SongAnalysis, make_audio, recorder
) -> None:
    pytest.importorskip("soundfile")
    client, report = FakeClient('{"warnings": ["Check bar 3."]}'), recorder()
    song = AstraReviewer(KEY, connect=lambda _: client).review(draft, make_audio(), report)
    assert song.provenance.warnings[-1] == "AI review: Check bar 3."
    request = client.requests[0]
    assert request["store"] is False
    text, sound = request["input"][0]["content"]
    assert sound["type"] == "input_audio"
    assert sound["audio_url"].startswith("data:audio/mpeg;base64,")
    assert draft.title not in text["text"]
    assert report.values == [0.0, 1.0]


@pytest.mark.parametrize("reply", ["nonsense", RuntimeError(f"bad key {KEY}")])
def test_failures_keep_the_draft(draft: SongAnalysis, make_audio, caplog, reply) -> None:
    pytest.importorskip("soundfile")
    reviewer = AstraReviewer(KEY, connect=lambda _: FakeClient(reply))
    with caplog.at_level(logging.DEBUG):
        song = reviewer.review(draft, make_audio(), lambda _: None)
    assert song.provenance.warnings == [*draft.provenance.warnings, SKIPPED]
    assert without_comments(song) == without_comments(draft)
    assert KEY not in caplog.text


def test_an_api_key_is_required() -> None:
    with pytest.raises(ValueError, match="API key"):
        AstraReviewer("")
