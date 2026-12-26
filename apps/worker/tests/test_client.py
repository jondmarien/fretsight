import json
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest
from support.jobs import demo_song, make_lease

from fretsight_worker.client import ApiClient, ApiRejected, ApiUnavailable, LeaseLost
from fretsight_worker.contracts import Fail

FAILURE = Fail(code="analysis_failed", message="It did not work.", retryable=True)


def client_for(handler: Callable[[httpx.Request], httpx.Response]) -> ApiClient:
    return ApiClient(
        "http://api.test/",
        "worker-secret",
        "tester",
        transport=httpx.MockTransport(handler),
        sleep=lambda _: None,
    )


def ignore(_: float) -> None: ...


def test_lease_sends_token_name_and_kinds() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, text=make_lease().model_dump_json())

    lease = client_for(handler).lease(["analyze", "separate"])

    assert lease == make_lease()
    assert (seen[0].method, str(seen[0].url)) == ("POST", "http://api.test/worker/v1/lease")
    assert seen[0].headers["Authorization"] == "Bearer worker-secret"
    assert json.loads(seen[0].content) == {"worker": "tester", "kinds": ["analyze", "separate"]}
    assert seen[0].headers["X-Worker-Features"] == "recording"


def test_a_lease_from_an_api_that_knows_no_recordings_is_fine() -> None:
    body = make_lease().model_dump()
    del body["wantsRecording"]
    lease = client_for(lambda _: httpx.Response(200, json=body)).lease(["analyze"])
    assert lease
    assert not lease.wantsRecording


def test_lease_is_none_when_there_is_no_work() -> None:
    assert client_for(lambda _: httpx.Response(204)).lease(["analyze"]) is None


def test_an_unreadable_lease_is_rejected_without_leaking_its_token() -> None:
    body = make_lease().model_dump() | {"kind": "surprise"}
    with pytest.raises(ApiRejected) as caught:
        client_for(lambda _: httpx.Response(200, json=body)).lease(["analyze"])
    assert "lease-secret" not in repr(caught.getrepr())


def test_job_calls_carry_the_lease_token(tmp_path: Path) -> None:
    seen: list[tuple[str, str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, request.headers["X-Lease-Token"]))
        return httpx.Response(200 if request.method == "GET" else 204)

    client, lease = client_for(handler), make_lease()
    track = tmp_path / "track.m4a"
    track.write_bytes(b"audio")
    client.progress(lease, "beats", 0.5)
    client.download_source(lease, tmp_path / "source", ignore)
    client.upload_track(lease, "guitar", track, ignore)
    client.complete(lease, demo_song())
    client.fail(lease, FAILURE)

    base = "/worker/v1/jobs/job-1"
    assert seen == [
        ("POST", f"{base}/progress", "lease-secret"),
        ("GET", f"{base}/source", "lease-secret"),
        ("PUT", f"{base}/tracks/guitar", "lease-secret"),
        ("POST", f"{base}/complete", "lease-secret"),
        ("POST", f"{base}/fail", "lease-secret"),
    ]


def test_a_gone_lease_cancels_the_job(tmp_path: Path) -> None:
    client, lease = client_for(lambda _: httpx.Response(409)), make_lease()
    with pytest.raises(LeaseLost):
        client.progress(lease, "beats", 0.5)
    with pytest.raises(LeaseLost):
        client.download_source(lease, tmp_path / "source", ignore)
    with pytest.raises(LeaseLost):
        client.complete(lease, None)


def test_complete_is_retried_through_an_outage() -> None:
    answers = [
        httpx.Response(503),
        httpx.Response(408),
        httpx.ConnectError("refused"),
        httpx.Response(204),
    ]
    bodies: list[bytes] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(request.content)
        answer = answers[len(bodies) - 1]
        if isinstance(answer, Exception):
            raise answer
        return answer

    song = demo_song()
    client_for(handler).complete(make_lease(), song)

    assert len(bodies) == 4
    assert json.loads(bodies[3]) == {"analysis": song.model_dump(mode="json")}


def test_retries_end() -> None:
    with pytest.raises(ApiUnavailable):
        client_for(lambda _: httpx.Response(500)).fail(make_lease(), FAILURE)


def test_a_refused_request_is_not_retried() -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(400)

    with pytest.raises(ApiRejected):
        client_for(handler).complete(make_lease(), None)
    assert len(calls) == 1


def test_redirects_are_not_followed() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.test"
        return httpx.Response(302, headers={"Location": "http://elsewhere.test/"})

    with pytest.raises(ApiRejected):
        client_for(handler).lease(["analyze"])


def test_download_survives_a_broken_connection(tmp_path: Path) -> None:
    payload = b"0123456789" * 1000

    class Broken(httpx.SyncByteStream):
        def __iter__(self):
            yield payload[:4000]
            raise httpx.ReadError("cut")

    answers = [Broken(), httpx.ByteStream(payload)]
    headers = {"Content-Length": str(len(payload))}
    reports: list[float] = []
    client = client_for(lambda _: httpx.Response(200, headers=headers, stream=answers.pop(0)))
    target = tmp_path / "source"
    client.download_source(make_lease(), target, reports.append)

    assert target.read_bytes() == payload
    assert reports[-1] == 1


def test_upload_streams_the_file_with_its_length(tmp_path: Path) -> None:
    track = tmp_path / "track.m4a"
    track.write_bytes(bytes(range(256)) * 4000)
    seen: list[tuple[str, str, bytes]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        headers = request.headers
        assert "Transfer-Encoding" not in headers
        seen.append((headers["Content-Type"], headers["Content-Length"], request.read()))
        return httpx.Response(204)

    client_for(handler).upload_track(make_lease(), "original", track, ignore)

    assert seen == [("audio/mp4", str(track.stat().st_size), track.read_bytes())]
