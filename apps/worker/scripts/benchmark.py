"""How long each stage takes on this computer.

    uv run --no-sync python scripts/benchmark.py song.mp3 --runs 3

The first run also loads the models, so it is shown apart. Nothing is sent anywhere and no song is
saved. Close other programs first, and compare only numbers from the same computer.
"""

from __future__ import annotations

import argparse
import statistics
import sys
import tempfile
import time
from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

from fretsight_worker.interpreter import strongest
from fretsight_worker.media import Media, wav_frames
from fretsight_worker.models.device import describe_device
from fretsight_worker.music.interpretation import sure_notes
from fretsight_worker.music.score import build_score
from fretsight_worker.registry import build_stages
from fretsight_worker.settings import Settings
from fretsight_worker.types import Audio, Stages

MAX_MS = 15 * 60_000


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.partition("\n")[0])
    parser.add_argument("song", type=Path)
    parser.add_argument("--runs", type=int, default=3, help="after the first one, default 3")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "mps", "cpu"])
    args = parser.parse_args()

    settings = local_settings(args.device)
    media, stages = Media.from_settings(settings), build_stages(settings)
    first, *later = [run(args.song, media, stages) for _ in range(args.runs + 1)]
    sys.stdout.write(f"Models on {describe_device(stages.device)}\n\n")
    sys.stdout.write("| Stage | First run, s | Later runs, median s |\n|---|---|---|\n")
    for name, seconds in first.items():
        median = f"{statistics.median(times[name] for times in later):.2f}" if later else ""
        sys.stdout.write(f"| {name} | {seconds:.2f} | {median} |\n")


def local_settings(device: str) -> Settings:
    """Those of the worker, except that nothing leaves this computer: Modal would get the song."""
    settings = Settings.model_validate({"worker_token": "x" * 32, "device": device})
    if settings.separator != "modal":
        return settings
    return settings.model_copy(update={"separator": "demucs"})


def run(song: Path, media: Media, stages: Stages) -> dict[str, float]:
    """The stages of `AnalysisPipeline`, one at a time, so that none slows down another."""
    seconds: dict[str, float] = {}

    @contextmanager
    def timed(name: str) -> Generator[None]:
        started = time.perf_counter()
        yield
        seconds[name] = time.perf_counter() - started

    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        with timed("decode"):
            audio = media.normalize(song, folder / "song.wav", max_ms=MAX_MS, check=_nothing)
        with timed("separate"):
            stems = stages.separator.separate(audio, folder / "stems", _nothing)
        with timed("beats"):
            grid = stages.beats.track(audio, _nothing)
        with timed("chords"):
            chords = stages.chords.detect(audio, stems, _nothing)
        guitar = Audio(stems.guitar, audio.duration_ms) if stems.guitar else audio
        with timed("notes"):
            notes = strongest(stages.notes.transcribe(guitar, _nothing))
        with timed("arrange"):
            build_score(grid, chords, sure_notes(notes), audio.duration_ms)
        tracks = [audio.path, stems.instrumental, stems.guitarless, stems.guitar]
        frames = wav_frames(audio.path)
        with timed("encode"), ThreadPoolExecutor() as pool:
            for done in [
                pool.submit(
                    media.encode, wav, wav.with_suffix(".m4a"), frames=frames, check=_nothing
                )
                for wav in tracks
                if wav
            ]:
                done.result()
    seconds["total"] = sum(seconds.values())
    return seconds


def _nothing(*_: object) -> None:
    """No progress bar, and nobody to cancel it."""


if __name__ == "__main__":
    main()
