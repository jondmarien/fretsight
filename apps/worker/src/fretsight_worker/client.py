"""The worker side of the protocol in `packages/schema/src/worker.ts`."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Generator, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import httpx
from pydantic import ValidationError

from fretsight_worker.contracts import (
    Complete,
    Fail,
    Interpretation,
    InterpretRequest,
    Lease,
    LeaseRequest,
    Progress,
    SongAnalysis,
)
from fretsight_worker.types import JobCancelled, Report

log = logging.getLogger(__name__)

# The API holds an idle lease request for up to 20 s.
_LEASE_TIMEOUT = httpx.Timeout(10, read=40)
_TRANSFER_TIMEOUT = httpx.Timeout(10, read=120, write=120)
# Astra thinks for a while about a long song. The API should give up earlier and answer 204.
_INTERPRET_TIMEOUT = httpx.Timeout(10, read=180, write=60)
_CHUNK = 256 * 1024
_RETRY_DELAYS = (0.5, 1, 2, 4, 8)
# 408 is the API giving up on a body that arrived too slowly.
_TEMPORARY = {httpx.codes.REQUEST_TIMEOUT, httpx.codes.TOO_MANY_REQUESTS}


class LeaseLost(JobCancelled):
    """Another worker has the job, or the song was deleted."""


class ApiUnavailable(Exception):
    """The API cannot be reached or is failing. Worth trying again later."""


class ApiRejected(Exception):
    """The API refused the request and would refuse it again."""

    def __init__(self, status: int, action: str) -> None:
        super().__init__(f"the API answered {status} to {action}")
        self.status = status


class ApiClient:
    """Thread-safe. `sleep` is replaceable so tests do not wait for retries."""

    def __init__(
        self,
        base_url: str,
        token: str,
        worker: str,
        *,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], object] = time.sleep,
    ) -> None:
        self._worker = worker
        self._sleep = sleep
        # The API is ours and usually on localhost or a container network, so a system-wide proxy
        # must not see the token. httpx does not follow redirects, which would leak it too.
        self._http = httpx.Client(
            base_url=f"{base_url.rstrip('/')}/worker/v1",
            headers={"Authorization": f"Bearer {token}"},
            timeout=10,
            trust_env=False,
            transport=transport,
        )

    def close(self) -> None:
        self._http.close()

    def lease(self, kinds: list[str]) -> Lease | None:
        body = LeaseRequest.model_validate({"worker": self._worker, "kinds": kinds})
        response = self._request(
            "POST",
            "/lease",
            "lease",
            json=body.model_dump(),
            # A header, because an older API refuses fields it does not know.
            headers={"X-Worker-Features": "recording"},
            timeout=_LEASE_TIMEOUT,
        )
        _check(response, "lease")
        if response.status_code == httpx.codes.NO_CONTENT:
            return None
        try:
            return Lease.model_validate_json(response.content)
        except ValidationError:
            # `from None`: the details would print the payload, which holds the lease token.
            raise ApiRejected(
                response.status_code, "lease with a job this worker version cannot read"
            ) from None

    def progress(self, lease: Lease, stage: str, progress: float) -> None:
        """One attempt only: the next report replaces a lost one."""
        body = Progress.model_validate({"stage": stage, "progress": progress})
        self._send(lease, "POST", "progress", json=body.model_dump())

    def download_source(self, lease: Lease, target: Path, report: Report) -> None:
        def attempt() -> None:
            with self._stream(lease, "source") as response, target.open("wb") as file:
                total = int(response.headers.get("Content-Length", 0))
                for chunk in response.iter_bytes(_CHUNK):
                    file.write(chunk)
                    if total:
                        report(response.num_bytes_downloaded / total)

        self._retry(attempt)

    def interpret(
        self, lease: Lease, evidence: InterpretRequest, recording: bytes | None = None
    ) -> Interpretation | None:
        """One attempt only: each one that reaches Astra costs money."""
        measured = evidence.model_dump_json().encode()
        body: dict[str, Any] = (
            {"content": measured, "headers": {"Content-Type": "application/json"}}
            if recording is None
            else {
                "files": {
                    # Without a file name it is a plain field, which is what the API reads.
                    "evidence": (None, measured, "application/json"),
                    "recording": ("recording", recording, "application/octet-stream"),
                }
            }
        )
        response = self._send(
            lease,
            "POST",
            "interpret",
            timeout=_INTERPRET_TIMEOUT,
            **body,
        )
        if response.status_code == httpx.codes.NO_CONTENT:
            return None
        try:
            return Interpretation.model_validate_json(response.content)
        except ValidationError:
            # `from None`: the details would print the answer, which describes the user's song.
            raise ApiRejected(
                response.status_code, "interpret with an answer this worker version cannot read"
            ) from None

    def upload_track(self, lease: Lease, kind: str, path: Path, report: Report) -> None:
        size = path.stat().st_size
        headers = {"Content-Type": "audio/mp4", "Content-Length": str(size)}
        self._retry(
            lambda: self._send(
                lease,
                "PUT",
                f"tracks/{kind}",
                content=_read_chunks(path, size, report),
                headers=headers,
                timeout=_TRANSFER_TIMEOUT,
            )
        )

    def complete(self, lease: Lease, analysis: SongAnalysis | None) -> None:
        body = Complete(analysis=analysis).model_dump_json().encode()
        headers = {"Content-Type": "application/json"}
        self._retry(
            lambda: self._send(
                lease, "POST", "complete", content=body, headers=headers, timeout=_TRANSFER_TIMEOUT
            )
        )

    def fail(self, lease: Lease, failure: Fail) -> None:
        self._retry(lambda: self._send(lease, "POST", "fail", json=failure.model_dump()))

    def hand_back(self, lease: Lease, failure: Fail) -> None:
        """Like `fail`, but one quick attempt: used while shutting down."""
        self._send(lease, "POST", "fail", json=failure.model_dump(), timeout=3)

    def _retry(self, attempt: Callable[[], object]) -> None:
        for delay in _RETRY_DELAYS:
            try:
                attempt()
            except ApiUnavailable as error:
                log.warning("%s; trying again in %s s", error, delay)
                self._sleep(delay)
            else:
                return
        attempt()

    def _send(self, lease: Lease, method: str, action: str, **options: Any) -> httpx.Response:
        headers = {**options.pop("headers", {}), "X-Lease-Token": lease.leaseToken}
        response = self._request(
            method, f"/jobs/{lease.jobId}/{action}", action, headers=headers, **options
        )
        _check_job(response, action)
        return response

    def _request(self, method: str, path: str, action: str, **options: Any) -> httpx.Response:
        try:
            return self._http.request(method, path, **options)
        except httpx.TransportError as error:
            raise ApiUnavailable(f"no answer to {action}: {type(error).__name__}") from error

    @contextmanager
    def _stream(self, lease: Lease, action: str) -> Generator[httpx.Response]:
        try:
            with self._http.stream(
                "GET",
                f"/jobs/{lease.jobId}/{action}",
                headers={"X-Lease-Token": lease.leaseToken},
                timeout=_TRANSFER_TIMEOUT,
            ) as response:
                _check_job(response, action)
                yield response
        except httpx.TransportError as error:
            raise ApiUnavailable(f"{action} was cut off: {type(error).__name__}") from error


def _check(response: httpx.Response, action: str) -> None:
    status = response.status_code
    if status >= 500 or status in _TEMPORARY:
        raise ApiUnavailable(f"the API answered {status} to {action}")
    if not response.is_success:
        raise ApiRejected(status, action)


def _check_job(response: httpx.Response, action: str) -> None:
    if response.status_code == httpx.codes.CONFLICT:
        raise LeaseLost(f"the lease was gone at {action}")
    _check(response, action)


def _read_chunks(path: Path, size: int, report: Report) -> Iterator[bytes]:
    sent = 0
    with path.open("rb") as file:
        while chunk := file.read(_CHUNK):
            yield chunk
            sent += len(chunk)
            report(sent / size)
