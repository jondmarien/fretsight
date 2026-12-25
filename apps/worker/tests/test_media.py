"""Runs the real ffmpeg on files generated here."""

import json
import subprocess
import wave
from pathlib import Path

import numpy as np
import pytest

from fretsight_worker.media import (
    MAX_RECORDING_MS,
    RECORDING_RATE,
    Media,
    MediaToolMissing,
    is_silent,
    wav_frames,
    write_wav,
)
from fretsight_worker.settings import Settings
from fretsight_worker.types import SAMPLE_RATE, Audio, StageError

MAX_MS = 10_000


def ignore() -> None: ...


@pytest.fixture(scope="module")
def media() -> Media:
    return Media.from_settings(Settings(worker_token="t" * 32))


def tone(seconds: float) -> np.ndarray:
    time = np.arange(round(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    wave_ = 0.3 * np.sin(2 * np.pi * 220 * time)
    return np.stack([wave_, wave_], axis=1)


@pytest.fixture
def tone_wav(tmp_path: Path) -> Path:
    path = tmp_path / "tone.wav"
    write_wav(path, tone(2))
    return path


def ffmpeg(media: Media, *args: str | Path) -> None:
    subprocess.run([media.ffmpeg, "-v", "error", "-y", *args], check=True)  # noqa: S603


def code_of(media: Media, source: Path, tmp_path: Path, max_ms: int = MAX_MS) -> str:
    with pytest.raises(StageError) as caught:
        media.normalize(source, tmp_path / "out.wav", max_ms=max_ms, check=ignore)
    assert str(tmp_path) not in caught.value.message
    assert not caught.value.retryable
    return caught.value.code


@pytest.mark.parametrize("extension", ["mp3", "flac", "ogg", "m4a", "aac", "webm", "aiff", "mp4"])
def test_normalizes_common_formats_whatever_the_name(
    media: Media, tone_wav: Path, tmp_path: Path, extension: str
) -> None:
    encoded = tmp_path / f"in.{extension}"
    codec = {"ogg": ["-c:a", "libvorbis"], "webm": ["-c:a", "libopus"]}.get(extension, [])
    ffmpeg(media, "-i", tone_wav, "-ac", "1", "-ar", "48000", *codec, encoded)
    source = encoded.rename(tmp_path / "upload")

    audio = media.normalize(source, tmp_path / "out.wav", max_ms=MAX_MS, check=ignore)

    with wave.open(str(audio.path)) as file:
        assert (file.getnchannels(), file.getsampwidth(), file.getframerate()) == (2, 2, 44_100)
    assert audio.duration_ms == pytest.approx(2000, abs=80)
    assert audio.duration_ms == wav_frames(audio.path) * 1000 / SAMPLE_RATE


def test_a_recording_without_a_stated_length_is_accepted(
    media: Media, tone_wav: Path, tmp_path: Path
) -> None:
    source = tmp_path / "live.webm"
    ffmpeg(media, "-i", tone_wav, "-c:a", "libopus", "-f", "webm", "-live", "1", source)
    audio = media.normalize(source, tmp_path / "out.wav", max_ms=MAX_MS, check=ignore)
    assert audio.duration_ms == pytest.approx(2000, abs=80)
    assert code_of(media, source, tmp_path, max_ms=1500) == "too_long"


def test_a_playlist_cannot_open_other_files(media: Media, tone_wav: Path, tmp_path: Path) -> None:
    playlist = tmp_path / "song.m3u8"
    playlist.write_text(
        "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-TARGETDURATION:10\n"
        f"#EXTINF:10.0,\n{tone_wav.as_posix()}\n#EXT-X-ENDLIST\n",
        encoding="utf-8",
    )
    disguised = tmp_path / "song.mp3"
    disguised.write_bytes(playlist.read_bytes())
    concat = tmp_path / "list.txt"
    concat.write_text(f"ffconcat version 1.0\nfile '{tone_wav.as_posix()}'\n", encoding="utf-8")
    for source in (playlist, disguised, concat):
        assert code_of(media, source, tmp_path) == "unsupported_media"


def test_text_renamed_to_mp3_is_refused(media: Media, tmp_path: Path) -> None:
    source = tmp_path / "notes.mp3"
    source.write_text("These are only words, not music. " * 2000, encoding="utf-8")
    assert code_of(media, source, tmp_path) == "unsupported_media"


def test_an_empty_file_is_refused(media: Media, tmp_path: Path) -> None:
    source = tmp_path / "empty.mp3"
    source.touch()
    assert code_of(media, source, tmp_path) == "unsupported_media"


def test_a_video_without_sound_is_refused(media: Media, tmp_path: Path) -> None:
    source = tmp_path / "silent.mp4"
    ffmpeg(media, "-f", "lavfi", "-i", "color=size=64x64:rate=5:duration=2", source)
    assert code_of(media, source, tmp_path) == "no_audio"


def test_long_and_very_short_audio_is_refused(media: Media, tone_wav: Path, tmp_path: Path) -> None:
    assert code_of(media, tone_wav, tmp_path, max_ms=1000) == "too_long"
    write_wav(tone_wav, tone(0.2))
    assert code_of(media, tone_wav, tmp_path) == "no_audio"


def test_cancel_stops_ffmpeg(media: Media, tone_wav: Path, tmp_path: Path) -> None:
    class Stop(Exception):
        pass

    def check() -> None:
        raise Stop

    with pytest.raises(Stop):
        media.normalize(tone_wav, tmp_path / "out.wav", max_ms=MAX_MS, check=check)


def test_tracks_of_different_length_come_out_equal_and_streamable(
    media: Media, tmp_path: Path
) -> None:
    durations = []
    for name, seconds in (("short", 1.9), ("exact", 2.0), ("long", 2.1)):
        wav, target = tmp_path / f"{name}.wav", tmp_path / f"{name}.m4a"
        write_wav(wav, tone(seconds))
        media.encode(wav, target, frames=2 * SAMPLE_RATE, check=ignore)
        data = target.read_bytes()
        assert data.index(b"moov") < data.index(b"mdat"), "the index must come first"
        probe = subprocess.run(  # noqa: S603
            [media.ffprobe, "-v", "error", "-show_streams", "-of", "json", target],
            capture_output=True,
            check=True,
        )
        stream = json.loads(probe.stdout)["streams"][0]
        assert (stream["codec_name"], stream["channels"]) == ("aac", 2)
        durations.append(stream["duration_ts"])
    assert len(set(durations)) == 1
    assert durations[0] == pytest.approx(2 * SAMPLE_RATE, abs=1024)


def test_silence_is_recognized(tmp_path: Path) -> None:
    path = tmp_path / "a.wav"
    write_wav(path, np.zeros((SAMPLE_RATE * 25, 2)))
    assert is_silent(path)
    quiet_start = np.concatenate([np.zeros((SAMPLE_RATE * 25, 2)), tone(1)])
    write_wav(path, quiet_start)
    assert not is_silent(path)


def test_loud_samples_do_not_wrap_around(tmp_path: Path) -> None:
    path = tmp_path / "loud.wav"
    write_wav(path, np.full((100, 2), 3.0))
    with wave.open(str(path)) as file:
        assert np.frombuffer(file.readframes(100), "<i2").min() > 32_000


def test_tool_paths(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    tool = tmp_path / "my-ffmpeg"
    tool.touch()
    settings = Settings(worker_token="t" * 32, ffmpeg_path=tool)
    assert Media.from_settings(settings).ffmpeg == tool

    with pytest.raises(MediaToolMissing, match="FFMPEG_PATH"):
        Media.from_settings(Settings(worker_token="t" * 32, ffmpeg_path=tmp_path / "none"))
    monkeypatch.setenv("PATH", str(tmp_path))
    with pytest.raises(MediaToolMissing, match="not installed"):
        Media.from_settings(Settings(worker_token="t" * 32))


def test_a_recording_is_bare_mono_samples(media: Media, tone_wav: Path, tmp_path: Path) -> None:
    data = media.recording(Audio(tone_wav, 2000), tmp_path / "recording.pcm", ignore)
    assert data
    samples = np.frombuffer(data, dtype="<i2") / 32768
    assert len(samples) == 2 * RECORDING_RATE
    spectrum = np.abs(np.fft.rfft(samples))
    assert np.argmax(spectrum) / 2 == 220
    assert np.abs(samples).max() == pytest.approx(0.3, abs=0.02)


def test_a_song_too_long_for_astra_has_no_recording(
    media: Media, tone_wav: Path, tmp_path: Path
) -> None:
    audio = Audio(tone_wav, MAX_RECORDING_MS + 1)
    assert media.recording(audio, tmp_path / "recording.pcm", ignore) is None
