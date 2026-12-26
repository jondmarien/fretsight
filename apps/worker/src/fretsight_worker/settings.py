"""Worker configuration, read from the environment and checked once at start."""

from __future__ import annotations

import socket
import tempfile
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AnyHttpUrl, Field, SecretStr, StringConstraints, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

_REPO_ROOT = Path(__file__).resolve().parents[4]


class SettingsError(Exception):
    """Bad configuration. The message names the variables but never their values."""


class Settings(BaseSettings):
    # hide_input_in_errors: a mistyped token must not end up in the logs.
    model_config = SettingsConfigDict(env_ignore_empty=True, hide_input_in_errors=True)

    api_url: AnyHttpUrl = AnyHttpUrl("http://127.0.0.1:3000")
    worker_token: Annotated[SecretStr, Field(min_length=32)]
    worker_name: Annotated[str, StringConstraints(min_length=1, max_length=80)] = Field(
        default_factory=lambda: (socket.gethostname() or "worker")[:80]
    )
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    pipeline: Literal["real", "fixture"] = "real"
    separator: Literal["demucs", "modal", "none"] = "demucs"
    beat_tracker: Literal["beat_this", "librosa"] = "beat_this"
    chord_detector: Literal["lv_chordia", "template"] = "lv_chordia"
    note_transcriber: Literal["guitar_gaps", "basic_pitch"] = "guitar_gaps"
    """`basic_pitch` finds fewer of the right notes, but is much faster without a graphics card."""
    device: Literal["auto", "cuda", "mps", "cpu"] = "auto"

    ytdlp_enabled: bool = False
    """YouTube's terms do not allow downloads."""
    ytdlp_cookies_from_browser: (
        Annotated[str, StringConstraints(pattern=r"^firefox(:.+)?$")] | None
    ) = None
    """Sign in to YouTube as the browser on this computer when it refuses a song. Off by default,
    because it can cost the account. `firefox:NAME` picks a profile; without a name yt-dlp takes the
    one used last. Only Firefox: yt-dlp often cannot read the others."""
    ffmpeg_path: Path | None = None
    ffprobe_path: Path | None = None
    work_dir: Path = Field(default_factory=lambda: Path(tempfile.gettempdir()) / "fretsight-worker")

    fixture_song: Path = _REPO_ROOT / "fixtures" / "demo-song.json"
    fixture_stage_seconds: Annotated[float, Field(ge=0, le=60)] = 0.8
    """How long each stage pretends to work in fixture mode."""


def load_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as error:
        problems = [
            f"{'.'.join(map(str, item['loc'])).upper()}: {item['msg']}" for item in error.errors()
        ]
        raise SettingsError("; ".join(problems)) from None
