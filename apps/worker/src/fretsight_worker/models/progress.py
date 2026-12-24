"""Small helpers for the `report` callback every stage receives."""

from __future__ import annotations

from fretsight_worker.types import Report


def forward_only(report: Report) -> Report:
    """Clamp to 0..1 and never go back, so a retry on the CPU does not rewind the progress bar."""
    best = 0.0

    def inner(value: float) -> None:
        nonlocal best
        best = max(best, min(value, 1.0))
        report(best)

    return inner


def part(report: Report, start: float, end: float) -> Report:
    """Map the 0..1 of one step onto its share of the whole stage."""
    return lambda value: report(start + (end - start) * value)
