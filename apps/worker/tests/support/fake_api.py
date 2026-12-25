"""A real HTTP server that speaks the worker protocol and remembers what it was told."""

import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from fretsight_worker.contracts import (
    Complete,
    Fail,
    InterpretRequest,
    Lease,
    LeaseRequest,
    Progress,
)

TOKEN = "t" * 32


@dataclass
class JobState:
    lease: Lease
    source: bytes = b""
    progress: list[Progress] = field(default_factory=list)
    tracks: dict[str, bytes] = field(default_factory=dict)
    completed: Complete | None = None
    failed: Fail | None = None
    ended_at: float = 0.0
    gone: bool = False
    """Answer 409 from now on."""
    refuse_result: bool = False
    refuse_tracks: bool = False
    interpretation: bytes | None = None
    """The body to answer `interpret` with. None = Astra is not available."""
    interpret_seconds: float = 0
    evidence: list[InterpretRequest] = field(default_factory=list)
    recordings: list[bytes | None] = field(default_factory=list)
    """What came with each evidence."""
    refuse_recording: bool = False
    """Answer 413 to it, like a proxy with a low limit."""
    ended: threading.Event = field(default_factory=threading.Event)
    started: threading.Event = field(default_factory=threading.Event)

    def end(self) -> None:
        self.ended_at = time.monotonic()
        self.ended.set()

    @property
    def stages(self) -> list[str]:
        return list(dict.fromkeys(item.stage for item in self.progress))


class FakeApi:
    def __init__(self) -> None:
        self.jobs: dict[str, JobState] = {}
        self.failing = False
        """Answer 503 to everything."""
        self.requests = 0
        self._waiting: list[str] = []
        self._changed = threading.Condition()
        self._closed = False

    def add(self, lease: Lease, source: bytes = b"") -> JobState:
        state = JobState(lease, source)
        with self._changed:
            self.jobs[lease.jobId] = state
            self._waiting.append(lease.jobId)
            self._changed.notify_all()
        return state

    def take(self, kinds: list[str], seconds: float = 0.5) -> Lease | None:
        def find() -> str | None:
            return next((i for i in self._waiting if self.jobs[i].lease.kind in kinds), None)

        with self._changed:
            self._changed.wait_for(lambda: find() or self._closed, timeout=seconds)
            job_id = find()
            if job_id is None:
                return None
            self._waiting.remove(job_id)
            return self.jobs[job_id].lease

    def close(self) -> None:
        with self._changed:
            self._closed = True
            self._changed.notify_all()

    def handle(self, method: str, path: str, headers: Any, body: bytes) -> tuple[int, bytes]:
        self.requests += 1
        if self.failing:
            return 503, b""
        if headers["Authorization"] != f"Bearer {TOKEN}":
            return 401, b""
        if (method, path) == ("POST", "/worker/v1/lease"):
            lease = self.take(LeaseRequest.model_validate_json(body).kinds)
            return (200, lease.model_dump_json().encode()) if lease else (204, b"")
        job_id, action = path.removeprefix("/worker/v1/jobs/").split("/", 1)
        job = self.jobs[job_id]
        if job.gone or job.ended.is_set() or headers["X-Lease-Token"] != job.lease.leaseToken:
            return 409, b""
        return self._job_call(job, method, action, body, headers["Content-Type"] or "")

    def _job_call(
        self, job: JobState, method: str, action: str, body: bytes, content_type: str
    ) -> tuple[int, bytes]:
        match method, action.split("/"):
            case "POST", ["progress"]:
                job.progress.append(Progress.model_validate_json(body))
                job.started.set()
            case "GET", ["source"]:
                return (200, job.source) if job.source else (404, b"")
            case "POST", ["interpret"]:
                return _interpret(job, body, content_type)
            case "PUT", ["tracks", kind]:
                if job.refuse_tracks:
                    return 413, b""
                job.tracks[kind] = body
            case "POST", ["complete"]:
                if job.refuse_result:
                    return 400, b""
                job.completed = Complete.model_validate_json(body)
                job.end()
            case "POST", ["fail"]:
                job.failed = Fail.model_validate_json(body)
                job.end()
            case _:
                return 404, b""
        return 204, b""


def _interpret(job: JobState, body: bytes, content_type: str) -> tuple[int, bytes]:
    parts = _form(body, content_type)
    if parts and job.refuse_recording:
        return 413, b""
    job.evidence.append(InterpretRequest.model_validate_json(parts["evidence"] if parts else body))
    job.recordings.append(parts["recording"] if parts else None)
    time.sleep(job.interpret_seconds)
    return (204, b"") if job.interpretation is None else (200, job.interpretation)


def _form(body: bytes, content_type: str) -> dict[str, bytes]:
    """The parts of a multipart body by name. Empty if it is not one."""
    if not content_type.startswith("multipart/form-data"):
        return {}
    head = f"Content-Type: {content_type}\r\n\r\n".encode()
    message = BytesParser(policy=HTTP).parsebytes(head + body)
    return {
        str(part.get_param("name", header="Content-Disposition")): part.get_payload(decode=True)
        for part in message.iter_parts()
    }


@contextmanager
def running_api() -> Iterator[tuple[FakeApi, str]]:
    api = FakeApi()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _answer(self) -> None:
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            status, answer = api.handle(self.command, self.path, self.headers, body)
            self.send_response(status)
            if status != 204:
                self.send_header("Content-Length", str(len(answer)))
            self.end_headers()
            self.wfile.write(answer)

        do_GET = do_POST = do_PUT = _answer

        def log_message(self, *_: object) -> None: ...

    class Server(ThreadingHTTPServer):
        daemon_threads = True

        def handle_error(self, *_: object) -> None:
            """Killed workers drop connections; that is not worth a stack trace."""

    server = Server(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield api, f"http://127.0.0.1:{server.server_port}"
    finally:
        api.close()
        server.shutdown()
        server.server_close()
