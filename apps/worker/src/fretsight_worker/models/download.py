"""Downloading weights: checked against a pinned hash, and continued where they stopped."""

from __future__ import annotations

import hashlib
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import httpx

from fretsight_worker.models.loading import downloading

logger = logging.getLogger(__name__)

ATTEMPTS = 4
_TIMEOUT = httpx.Timeout(15, read=30)


@dataclass(frozen=True)
class Weights:
    name: str
    """The file name on this computer."""
    url: str
    sha256: str
    size: int


def is_intact(path: Path, sha256: str) -> bool:
    if not path.is_file():
        return False
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest() == sha256


def fetch_checkpoint(weights: Weights) -> Path:
    """Next to PyTorch's own downloads, so `TORCH_HOME` moves everything at once."""
    import torch  # noqa: PLC0415 - takes seconds, and is absent in fixture mode

    with downloading():
        return fetch(weights, Path(torch.hub.get_dir()) / "checkpoints")


def fetch(
    weights: Weights,
    folder: Path,
    *,
    transport: httpx.BaseTransport | None = None,
    sleep: Callable[[float], object] = time.sleep,
) -> Path:
    """Make sure the folder holds the weights. A damaged file is replaced.

    An interrupted download stays next to it as `.part`, and the next call continues it, even after
    a restart. Two processes may do this at once: each writes the same bytes to the same places.
    """
    target = folder / weights.name
    if is_intact(target, weights.sha256):
        return target
    logger.info("Downloading %s (%d MB)", weights.name, weights.size // 1_000_000)
    folder.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    with httpx.Client(timeout=_TIMEOUT, follow_redirects=True, transport=transport) as client:
        for attempt in range(1, ATTEMPTS + 1):
            try:
                _continue(client, weights, part)
                break
            except httpx.TransportError as error:
                if attempt == ATTEMPTS:
                    raise
                logger.warning("Download interrupted (%s), continuing", type(error).__name__)
                sleep(2.0**attempt)
    if is_intact(part, weights.sha256):
        try:
            part.replace(target)
        except OSError:
            # Another process got there first. Windows also refuses if it has the file open.
            if not is_intact(target, weights.sha256):
                raise
    elif not is_intact(target, weights.sha256):
        part.unlink(missing_ok=True)
        raise ValueError(f"{target.name} does not have the expected content")
    return target


def _continue(client: httpx.Client, weights: Weights, part: Path) -> None:
    done = part.stat().st_size if part.exists() else 0
    if done == weights.size:
        return
    if done > weights.size:
        part.unlink()
        done = 0
    # Compressed bytes could not be counted against the size or continued later.
    headers = {"Accept-Encoding": "identity"} | ({"Range": f"bytes={done}-"} if done else {})
    with client.stream("GET", weights.url, headers=headers) as response:
        response.raise_for_status()
        content_range = response.headers.get("Content-Range", "")
        if not content_range.startswith(f"bytes {done}-"):
            done = 0  # The server ignored the range and sends everything.
        # Hotel networks answer every request with a sign-in page. Do not mix that into the file.
        announced = content_range.rpartition("/")[2] or response.headers.get("Content-Length")
        if announced not in (None, "*", str(weights.size)):
            raise ValueError(f"The server offers another file than {weights.name}")
        with part.open("r+b" if part.exists() else "wb") as file:
            file.seek(done)
            for chunk in response.iter_bytes():
                done += len(chunk)
                if done > weights.size:
                    raise ValueError(f"{part.name} is larger than expected")
                file.write(chunk)
    if done < weights.size:
        raise httpx.RemoteProtocolError("The server closed the connection early")
