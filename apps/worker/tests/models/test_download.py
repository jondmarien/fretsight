"""Against a fake server. Test names say what the server or the disk does wrong."""

from __future__ import annotations

import hashlib
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest

from fretsight_worker.models.download import ATTEMPTS, Weights, fetch

CONTENT = bytes(range(256)) * 40
NAME = "räksmörgås.ckpt"
WEIGHTS = Weights(
    NAME, "https://models.invalid/a.ckpt", hashlib.sha256(CONTENT).hexdigest(), len(CONTENT)
)


class Cut(httpx.SyncByteStream):
    """Sends some bytes, then loses the connection."""

    def __init__(self, data: bytes) -> None:
        self._data = data

    def __iter__(self) -> Iterator[bytes]:
        yield self._data
        raise httpx.ReadError("connection lost")


class Server:
    def __init__(self, content: bytes = CONTENT, *, cut_after: int = 0, ranges: bool = True):
        self.content, self.cut_after, self.ranges = content, cut_after, ranges
        self.asked: list[str | None] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        asked = request.headers.get("Range")
        self.asked.append(asked)
        start = int(asked.removeprefix("bytes=").removesuffix("-")) if asked and self.ranges else 0
        rest = self.content[start:]
        headers = {}
        if asked and self.ranges:
            end = len(self.content) - 1
            headers["Content-Range"] = f"bytes {start}-{end}/{len(self.content)}"
        status = 206 if headers else 200
        if self.cut_after and len(rest) > self.cut_after:
            return httpx.Response(status, headers=headers, stream=Cut(rest[: self.cut_after]))
        return httpx.Response(status, headers=headers, content=rest)


def get(server, target: Path) -> Path:
    return fetch(
        WEIGHTS, target.parent, transport=httpx.MockTransport(server), sleep=lambda _: None
    )


@pytest.fixture
def target(tmp_path: Path) -> Path:
    return tmp_path / "new folder" / NAME


def files(target: Path) -> list[str]:
    return [path.name for path in target.parent.iterdir()]


def test_it_is_downloaded_once(target: Path) -> None:
    server = Server()
    for _ in range(2):
        assert get(server, target).read_bytes() == CONTENT
    assert server.asked == [None]
    assert files(target) == [target.name]


def test_a_lost_connection_is_continued_at_the_same_byte(target: Path) -> None:
    server = Server(cut_after=4000)
    assert get(server, target).read_bytes() == CONTENT
    assert server.asked == [None, "bytes=4000-", "bytes=8000-"]


def test_a_dead_connection_gives_up_and_the_next_start_continues(target: Path) -> None:
    server = Server(cut_after=100)
    with pytest.raises(httpx.TransportError):
        get(server, target)
    assert len(server.asked) == ATTEMPTS
    assert not target.exists()

    restarted = Server()
    assert get(restarted, target).read_bytes() == CONTENT
    assert restarted.asked == [f"bytes={100 * ATTEMPTS}-"]
    assert files(target) == [target.name]


def test_a_server_that_ends_early_without_an_error(target: Path) -> None:
    half = httpx.ByteStream(CONTENT[:500])
    with pytest.raises(httpx.TransportError, match="early"):
        get(lambda _: httpx.Response(200, stream=half), target)
    assert get(Server(), target).read_bytes() == CONTENT


def test_a_server_that_cannot_continue_starts_over(target: Path) -> None:
    with pytest.raises(httpx.TransportError):
        get(Server(cut_after=100), target)
    assert get(Server(ranges=False), target).read_bytes() == CONTENT


@pytest.mark.parametrize("damaged", [b"", CONTENT[:-1], b"\0" * len(CONTENT)])
def test_a_damaged_file_is_replaced(target: Path, damaged: bytes) -> None:
    target.parent.mkdir()
    target.write_bytes(damaged)
    assert get(Server(), target).read_bytes() == CONTENT


@pytest.mark.parametrize("size", [len(CONTENT), len(CONTENT) + 1])
def test_a_damaged_partial_file_does_not_block_later_tries(target: Path, size: int) -> None:
    target.parent.mkdir()
    target.with_name(target.name + ".part").write_bytes(b"\0" * size)
    try:
        get(Server(), target)
    except ValueError:
        get(Server(), target)
    assert target.read_bytes() == CONTENT


@pytest.mark.parametrize("content", [b"<html>Sign in to this Wi-Fi", b"\1" * len(CONTENT)])
def test_other_content_is_never_used(target: Path, content: bytes) -> None:
    with pytest.raises(ValueError, match=r"another file|expected content"):
        get(Server(content), target)
    assert files(target) == []


def test_an_endless_file_does_not_fill_the_disk(target: Path) -> None:
    class Endless(httpx.SyncByteStream):
        def __iter__(self) -> Iterator[bytes]:
            while True:
                yield b"\0" * 1000

    with pytest.raises(ValueError, match="larger"):
        get(lambda _: httpx.Response(200, stream=Endless()), target)
    assert not target.exists()


def test_an_error_page_is_not_saved(target: Path) -> None:
    with pytest.raises(httpx.HTTPStatusError):
        get(lambda _: httpx.Response(503, content=CONTENT), target)
    assert files(target) == []


def test_another_process_finishing_first_is_fine(target: Path) -> None:
    def server(_: httpx.Request) -> httpx.Response:
        # It moved the shared partial file away while we were still receiving.
        target.write_bytes(CONTENT)
        return httpx.Response(200, stream=httpx.ByteStream(b"\0" * len(CONTENT)))

    assert get(server, target).read_bytes() == CONTENT
