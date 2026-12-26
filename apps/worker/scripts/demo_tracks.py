"""Records the demo song for the demo in the browser: `uv run python scripts/demo_tracks.py`."""

import subprocess
import tempfile
from pathlib import Path

from fretsight_worker.band import render
from fretsight_worker.contracts import SongAnalysis
from fretsight_worker.media import write_wav

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "apps/web/src/demo/audio"

song = SongAnalysis.model_validate_json(
    (ROOT / "fixtures/demo-song.json").read_text(encoding="utf-8")
)
with tempfile.TemporaryDirectory() as folder:
    for kind, samples in render(song, lambda _: None).items():
        wav = Path(folder) / f"{kind}.wav"
        write_wav(wav, samples)
        # Half of what the app itself uses, because everybody who opens the demo downloads these.
        options = ["-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"]
        command = ["ffmpeg", "-v", "error", "-y", "-i", wav, *options, OUT / f"{kind}.m4a"]
        subprocess.run(command, check=True)  # noqa: S603 - our own file names
