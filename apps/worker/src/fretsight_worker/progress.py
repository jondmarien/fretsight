"""Keeps a lease alive and turns per-stage progress into one number for the whole job."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from itertools import accumulate
from typing import Protocol, Self

from fretsight_worker.client import ApiRejected, ApiUnavailable, LeaseLost
from fretsight_worker.contracts import Lease
from fretsight_worker.types import JobCancelled, Report

log = logging.getLogger(__name__)

# Shares follow measured CPU time (docs/research/2026-12-24-stack.md), so the bar moves steadily.
PLANS: dict[str, dict[str, float]] = {
    "analyze": {
        "ingest": 0.06,
        "separate": 0.60,
        "beats": 0.10,
        "chords": 0.06,
        "notes": 0.05,
        "review": 0.03,
        "arrange": 0.05,
        "finish": 0.05,
    },
    "separate": {"ingest": 0.08, "separate": 0.84, "finish": 0.08},
    "rearrange": {"arrange": 0.9, "finish": 0.1},
}

_MIN_INTERVAL = 0.4
_HEARTBEATS_PER_LEASE = 4


class ProgressSink(Protocol):
    def progress(self, lease: Lease, stage: str, progress: float) -> None: ...


class ShuttingDown(JobCancelled):
    """The worker is stopping. The lease is still ours, so the job can be handed back."""


class JobProgress:
    """Use as a context manager around the work. `stage()` gives each stage its `Report`."""

    def __init__(
        self,
        sink: ProgressSink,
        lease: Lease,
        stop: threading.Event,
        *,
        heartbeat_seconds: float | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        plan = PLANS[lease.kind]
        starts = accumulate(plan.values(), initial=0.0)
        self._spans = {
            stage: (start, share)
            for (stage, share), start in zip(plan.items(), starts, strict=False)
        }
        self._sink = sink
        self._lease = lease
        self._stop = stop
        self._clock = clock
        self._heartbeat = heartbeat_seconds or max(1.0, lease.leaseSeconds / _HEARTBEATS_PER_LEASE)
        self._lock = threading.Lock()
        self._stage = next(iter(plan))
        self._value = 0.0
        self._sent_at = float("-inf")
        self._lost = threading.Event()
        self._finished = threading.Event()
        self._thread = threading.Thread(target=self._keep_alive, name="heartbeat", daemon=True)

    def __enter__(self) -> Self:
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._finished.set()
        self._thread.join()

    def check(self) -> None:
        """Raise if there is no point in going on."""
        if self._lost.is_set():
            raise LeaseLost("the lease is gone")
        if self._stop.is_set():
            raise ShuttingDown("the worker is stopping")

    def stage(self, name: str) -> Report:
        """Enter a stage and announce it right away, however short it turns out to be."""
        start, share = self._spans[name]

        def report(fraction: float) -> None:
            self._update(name, start + share * min(1.0, max(0.0, fraction)))

        self._sent_at = float("-inf")
        report(0.0)
        return report

    def _update(self, stage: str, value: float) -> None:
        self.check()
        with self._lock:
            self._stage = stage
            self._value = min(1.0, max(self._value, value))
            if self._clock() - self._sent_at >= _MIN_INTERVAL:
                self._send()
        self.check()

    def _keep_alive(self) -> None:
        while not self._finished.wait(self._heartbeat):
            with self._lock:
                self._send()

    def _send(self) -> None:
        """Call with the lock held, so an old stage can never overtake a newer one."""
        self._sent_at = self._clock()
        try:
            self._sink.progress(self._lease, self._stage, self._value)
        except LeaseLost:
            self._lost.set()
        except (ApiUnavailable, ApiRejected) as error:
            # The lease may outlive a short outage. If not, a later call answers with 409.
            log.warning("progress was not delivered: %s", error)
