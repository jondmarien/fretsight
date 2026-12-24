"""Runs one leased job and always tells the API how it ended."""

from __future__ import annotations

import logging
import threading
import time

from pydantic import ValidationError

from fretsight_worker.client import ApiClient, ApiRejected, ApiUnavailable
from fretsight_worker.contracts import Fail, Lease
from fretsight_worker.job import Job, Pipeline
from fretsight_worker.media import Media
from fretsight_worker.progress import JobProgress, ShuttingDown
from fretsight_worker.types import JobCancelled, StageError
from fretsight_worker.workspace import Workspace

log = logging.getLogger(__name__)

_GENERIC = "Something went wrong while analyzing this song."


class JobRunner:
    def __init__(
        self,
        client: ApiClient,
        pipeline: Pipeline,
        media: Media,
        workspace: Workspace,
        stop: threading.Event,
    ) -> None:
        self._client = client
        self._pipeline = pipeline
        self._media = media
        self._workspace = workspace
        self._stop = stop

    def run(self, lease: Lease) -> None:
        """Never raises: one bad job must not take the lane down."""
        # The title stays out of the log: what people play is their business.
        name = f"{lease.kind} job {lease.jobId} (attempt {lease.attempt})"
        log.info("%s started", name)
        started = time.monotonic()
        try:
            self._work(lease)
        except ShuttingDown:
            log.info("%s handed back", name)
            self._hand_back(lease)
        except JobCancelled as reason:
            log.info("%s dropped: %s", name, reason)
        except ApiUnavailable as error:
            log.error("%s lost: %s", name, error)  # noqa: TRY400 - the cause is in the message
        except StageError as error:
            log.warning("%s failed: %s", name, error.code)
            self._fail(lease, _describe(error))
        except ApiRejected as error:
            # The same work would be refused again, so another attempt is wasted time.
            log.error("%s failed: %s", name, error)  # noqa: TRY400 - the cause is in the message
            self._fail(lease, Fail(code="analysis_failed", message=_GENERIC, retryable=False))
        except Exception:
            log.exception("%s crashed", name)
            self._fail(lease, Fail(code="analysis_failed", message=_GENERIC, retryable=True))
        else:
            log.info("%s done in %.1f s", name, time.monotonic() - started)

    def _work(self, lease: Lease) -> None:
        with (
            self._workspace.job_folder() as folder,
            JobProgress(self._client, lease, self._stop) as progress,
        ):
            job = Job(lease, folder, self._client, progress, self._media)
            analysis = self._pipeline.run(job)
            progress.check()
            self._client.complete(lease, analysis)

    def _fail(self, lease: Lease, failure: Fail) -> None:
        try:
            self._client.fail(lease, failure)
        except (JobCancelled, ApiUnavailable, ApiRejected) as error:
            log.warning("the failure was not delivered: %s", error)

    def _hand_back(self, lease: Lease) -> None:
        """Free the job now instead of when its lease runs out."""
        failure = Fail(code="worker_lost", message="The worker was restarted.", retryable=True)
        try:
            self._client.hand_back(lease, failure)
        except (JobCancelled, ApiUnavailable, ApiRejected) as error:
            log.warning("the job was not handed back: %s", error)


def _describe(error: StageError) -> Fail:
    try:
        return Fail.model_validate(
            {"code": error.code, "message": error.message[:300], "retryable": error.retryable}
        )
    except ValidationError:
        log.exception("a stage used an unknown error code: %s", error.code)
        return Fail(code="analysis_failed", message=_GENERIC, retryable=error.retryable)
