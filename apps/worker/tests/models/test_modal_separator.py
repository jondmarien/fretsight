"""Against a fake Modal. The real service has never been called from these tests."""

from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.models.modal_separator import ModalSeparator, parse_reply
from fretsight_worker.models.pcm import read_stereo
from fretsight_worker.types import JobCancelled, StageError, Stems

soundfile = pytest.importorskip("soundfile")

from fretsight_worker.models.modal_separator import decode_flac, encode_flac  # noqa: E402


class FakeCall:
    def __init__(self, reply: object, pending: int = 0) -> None:
        self.reply, self.pending = reply, pending
        self.cancelled = False

    def get(self, timeout: float | None = None) -> object:
        if self.pending:
            self.pending -= 1
            raise TimeoutError
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply

    def cancel(self) -> None:
        self.cancelled = True


class LocalSeparator:
    name, version = "local", "1"
    device_used = "mps"

    def separate(self, audio, out_dir, report) -> Stems:
        report(1.0)
        return Stems(None, None, None)


def halves(flac: bytes) -> dict[str, bytes]:
    mix = decode_flac(flac, 10**9)
    return {"guitar": encode_flac(mix / 2), "vocals": encode_flac(mix / 4)}


def separator(call: FakeCall, **options) -> ModalSeparator:
    def spawn(flac: bytes) -> FakeCall:
        if callable(call.reply):
            call.reply = call.reply(flac)
        return call

    return ModalSeparator(connect=lambda: spawn, **options)


def test_remote_stems_are_written(make_audio, tmp_path: Path, recorder) -> None:
    audio, report = make_audio(), recorder()
    ticks = iter(range(100))
    remote = separator(FakeCall(halves, pending=3), clock=lambda: next(ticks) * 10.0)
    stems = remote.separate(audio, tmp_path / "out", report)
    assert np.allclose(read_stereo(stems.guitar), read_stereo(audio.path) / 2, atol=1e-4)
    assert report.values == sorted(report.values)
    assert len(set(report.values)) == 4
    assert max(report.values) < 0.9


def test_cancelling_stops_the_remote_call(make_audio, tmp_path: Path, recorder) -> None:
    call = FakeCall(halves, pending=100)
    ticks = iter(range(1000))
    with pytest.raises(JobCancelled):
        separator(call, clock=lambda: float(next(ticks)), fallback=LocalSeparator()).separate(
            make_audio(), tmp_path, recorder(cancel_at=0.05)
        )
    assert call.cancelled


def test_a_remote_failure_uses_the_local_separator(make_audio, tmp_path: Path, caplog) -> None:
    call = FakeCall(RuntimeError("secret-token"))
    with caplog.at_level(logging.DEBUG):
        stems = separator(call, fallback=LocalSeparator()).separate(
            make_audio(), tmp_path, lambda _: None
        )
    assert stems == Stems(None, None, None)
    assert "secret-token" not in caplog.text


def test_the_record_says_where_the_song_was_really_separated(make_audio, tmp_path: Path) -> None:
    calls = iter([halves, RuntimeError(), halves])
    remote = ModalSeparator(
        LocalSeparator(), connect=lambda: lambda flac: separator_call(next(calls), flac)
    )
    devices = []
    for _ in range(3):
        remote.separate(make_audio(), tmp_path, lambda _: None)
        devices.append(remote.device_used)
    assert devices == ["modal", "mps", "modal"]


def separator_call(reply: object, flac: bytes) -> FakeCall:
    return FakeCall(reply(flac) if callable(reply) else reply)


def test_without_a_fallback_it_can_be_retried(make_audio, tmp_path: Path) -> None:
    def connect():
        raise ConnectionError("secret-token")

    with pytest.raises(StageError) as caught:
        ModalSeparator(connect=connect).separate(make_audio(), tmp_path, lambda _: None)
    assert caught.value.retryable
    assert "secret" not in caught.value.message


def test_it_gives_up_after_the_deadline(make_audio, tmp_path: Path) -> None:
    call = FakeCall(halves, pending=10**6)
    ticks = iter(range(10**6))
    with pytest.raises(StageError):
        separator(call, clock=lambda: next(ticks) * 100.0).separate(
            make_audio(), tmp_path, lambda _: None
        )
    assert call.cancelled


def test_bad_replies_are_refused() -> None:
    good = encode_flac(np.zeros((2, 1000), np.float32))
    short = encode_flac(np.zeros((2, 999), np.float32))
    assert set(parse_reply({"guitar": good, "vocals": good}, 1000)) == {"guitar", "vocals"}
    for reply in (
        None,
        {"guitar": good},
        {"guitar": good, "vocals": good, "extra": good},
        {"guitar": good, "vocals": "text"},
        {"guitar": good, "vocals": b"not audio"},
        {"guitar": good, "vocals": short},
        {"guitar": good, "vocals": b"\0" * 2_000_000},
    ):
        with pytest.raises((ValueError, RuntimeError)):
            parse_reply(reply, 1000)
