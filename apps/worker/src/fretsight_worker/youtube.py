"""Download the audio of one YouTube video with yt-dlp, as tightly restricted as it allows.

Any failure here is final for the job: the API then asks the user for a file instead, which works
better than trying a blocked address again.
"""

from __future__ import annotations

import importlib.util
import logging
import re
import sys
import time
from collections.abc import Callable
from pathlib import Path

from fretsight_worker.process import Completed, ProcessTimeout, run
from fretsight_worker.types import StageError

log = logging.getLogger(__name__)

_VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_TIMEOUT = 600
# yt-dlp trusts the length the server states for its own limit, so the folder is measured as well.
_MAX_FOLDER_BYTES = 120_000_000

_BLOCKED = "YouTube did not allow this download. Add the audio file instead."
_UNAVAILABLE = "This video is private, removed or restricted. Add the audio file instead."
_UNAVAILABLE_REASONS = re.compile(
    r"private video|video (is )?unavailable|not available|has been removed|been terminated"
    r"|members-only|join this channel|confirm your age|age-restricted|live event|premieres in"
    r"|requires payment",
    re.IGNORECASE,
)
_BLOCKED_REASONS = re.compile(r"not a bot|rate-limited|HTTP Error 4(03|29)", re.IGNORECASE)


def is_installed() -> bool:
    return importlib.util.find_spec("yt_dlp") is not None


def build_command(video_id: str, max_ms: int, browser: str | None = None) -> list[str]:
    if not _VIDEO_ID.fullmatch(video_id):
        raise StageError("invalid_request", "This is not a YouTube video.")
    sign_in = ("--cookies-from-browser", browser) if browser else ("--no-cookies-from-browser",)
    filters = f"!is_live & !is_upcoming & duration<={max_ms // 1000}"
    return [
        # -I ignores PYTHONUTF8, and without UTF-8 Windows garbles the messages.
        *(sys.executable, "-I", "-X", "utf8", "-m", "yt_dlp"),
        *("--ignore-config", "--no-plugin-dirs", "--ies", "youtube"),
        *("--no-playlist", "--playlist-items", "1", "--no-exec", "--no-remote-components"),
        # Clear the defaults first, then allow only the runtime yt-dlp runs without permissions.
        *("--no-js-runtimes", "--js-runtimes", "deno"),
        *("--no-cache-dir", "--no-cookies", *sign_in),
        *("--downloader", "native", "--max-filesize", "100M", "--match-filters", filters),
        *("--socket-timeout", "15", "--retries", "3", "--fragment-retries", "3"),
        *("--abort-on-error", "--restrict-filenames", "--no-progress"),
        *("-f", "ba[protocol=https]", "-o", "source.%(ext)s"),
        *("--", f"https://www.youtube.com/watch?v={video_id}"),
    ]


def download(
    video_id: str,
    folder: Path,
    *,
    max_ms: int,
    check: Callable[[], None],
    browser: str | None = None,
    execute: Callable[..., Completed] = run,
) -> Path:
    """Download into `folder`, which must be empty, and return the file.

    With a `browser`, a download that YouTube refuses is tried once more with the sign-in from
    there. Never at once: every use of the account is a chance for YouTube to restrict it.
    """
    command = build_command(video_id, max_ms)
    if not is_installed():
        raise StageError(
            "ytdlp_disabled",
            "YouTube downloads are not installed here. Add the audio file instead.",
        )
    last_measured = 0.0

    def guard() -> None:
        nonlocal last_measured
        check()
        if time.monotonic() - last_measured > 1:
            last_measured = time.monotonic()
            if _size(folder) > _MAX_FOLDER_BYTES:
                raise StageError(
                    "too_large", "This video is too large. Add the audio file instead."
                )

    try:
        result = execute(command, timeout=_TIMEOUT, cwd=folder, check=guard)
        if browser and result.returncode != 0 and _BLOCKED_REASONS.search(_reason(result)):
            log.info("YouTube refused, trying once more with the %s sign-in", browser)
            folder = folder / "signed-in"
            folder.mkdir()
            command = build_command(video_id, max_ms, browser)
            result = execute(command, timeout=_TIMEOUT, cwd=folder, check=guard)
            if _BLOCKED_REASONS.search(_reason(result)):
                log.warning(
                    "refused with the sign-in too. Check that %s is signed in to YouTube, then "
                    "close it: yt-dlp only sees what the browser has saved",
                    browser,
                )
    except ProcessTimeout:
        raise StageError("youtube_blocked", _BLOCKED) from None
    files = [path for path in folder.glob("source.*") if path.suffix not in {".part", ".ytdl"}]
    if result.returncode == 0 and len(files) == 1:
        return files[0]
    failure = _explain(result, max_ms)
    # Not stdout: it can contain the video's title, which is the user's business.
    log.warning("yt-dlp gave no file (%s): %s", failure.code, result.stderr[-1000:])
    raise failure


def _explain(result: Completed, max_ms: int) -> StageError:
    if "does not pass filter" in result.stdout:
        minutes = f"{max_ms / 60_000:g}"
        return StageError(
            "too_long", f"Live videos and videos over {minutes} minutes are not supported."
        )
    if "larger than max-filesize" in result.stdout:
        return StageError("too_large", "This video is too large. Add the audio file instead.")
    reason = _reason(result)
    # Being blocked comes first: YouTube also words some blocks as "not available".
    if not _BLOCKED_REASONS.search(reason) and _UNAVAILABLE_REASONS.search(reason):
        return StageError("youtube_unavailable", _UNAVAILABLE)
    return StageError("youtube_blocked", _BLOCKED)


def _reason(result: Completed) -> str:
    """Warnings do not count: a page can answer 429 while the player still names the real reason."""
    return "\n".join(line for line in result.stderr.splitlines() if line.startswith("ERROR"))


def _size(folder: Path) -> int:
    total = 0
    for path in folder.iterdir():
        try:
            total += path.stat().st_size
        except FileNotFoundError:  # yt-dlp renamed it in between
            continue
    return total
