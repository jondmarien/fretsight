from pathlib import Path

import pytest

from fretsight_worker.settings import SettingsError, load_settings

TOKEN = "t" * 32


@pytest.fixture(autouse=True)
def token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WORKER_TOKEN", TOKEN)


def test_defaults_match_the_design() -> None:
    settings = load_settings()
    assert settings.pipeline == "real"
    assert settings.ytdlp_enabled
    assert (settings.separator, settings.beat_tracker) == ("demucs", "beat_this")
    assert settings.chord_detector == "lv_chordia"
    assert settings.note_transcriber == "guitar_gaps"
    assert settings.fixture_song.is_file()


def test_reads_the_environment(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("API_URL", "https://songs.example/base")
    monkeypatch.setenv("YTDLP_ENABLED", "false")
    monkeypatch.setenv("WORK_DIR", str(tmp_path))
    monkeypatch.setenv("PIPELINE", "")  # Compose passes unset variables as empty strings
    settings = load_settings()
    assert str(settings.api_url) == "https://songs.example/base"
    assert not settings.ytdlp_enabled
    assert settings.work_dir == tmp_path
    assert settings.pipeline == "real"


@pytest.mark.parametrize(
    ("value", "browser"),
    [
        (None, None),
        ("", None),
        ("firefox", "firefox"),
        ("firefox:spare", "firefox:spare"),
    ],
)
def test_the_browser_sign_in_is_off_unless_asked_for(
    monkeypatch: pytest.MonkeyPatch, value: str | None, browser: str | None
) -> None:
    if value is not None:
        monkeypatch.setenv("YTDLP_COOKIES_FROM_BROWSER", value)
    assert load_settings().ytdlp_cookies_from_browser == browser


@pytest.mark.parametrize("value", ["chrome", "firefox:", "firefoxy", "chrome:firefox"])
def test_an_unsupported_browser_is_an_error(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    monkeypatch.setenv("YTDLP_COOKIES_FROM_BROWSER", value)
    with pytest.raises(SettingsError, match="YTDLP_COOKIES_FROM_BROWSER"):
        load_settings()


def test_problems_name_the_variable_but_not_its_value(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WORKER_TOKEN", "short-secret")
    monkeypatch.setenv("PIPELINE", "magic")
    with pytest.raises(SettingsError) as caught:
        load_settings()
    assert "WORKER_TOKEN" in str(caught.value)
    assert "PIPELINE" in str(caught.value)
    assert "short-secret" not in str(caught.value)


def test_the_token_is_not_printed() -> None:
    assert TOKEN not in repr(load_settings())
