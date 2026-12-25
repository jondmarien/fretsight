"""Edit the original fixture performance on exact sample boundaries."""
import json
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

source = Path("../../brag-output/work")
data = json.loads((source / "data.json").read_text(encoding="utf8"))
rate = 48000


def stems(name, song):
    folder = Path(name)
    folder.mkdir(exist_ok=True)
    shutil.copyfile(source / "audio.py", folder / "audio.py")
    (folder / "data.json").write_text(json.dumps(song))
    subprocess.run([sys.executable, str(folder / "audio.py"), str(folder / "mix.wav")], check=True)
    return np.load(folder / "stems.npz")


with stems("coach", data) as easy, stems("before", dict(data, easy=sum(data["original"], []))) as original:
    with wave.open("coach/mix.wav") as wav:
        assert wav.getframerate() == rate
        music = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").reshape(-1, 2) / 32768
    # Repeat identical backing under both takes, lowering it to expose the picking.
    bar = slice(30 * rate, 30 * rate + rate * 5 // 2)
    backing = sum(easy[k][bar] for k in ("drums", "lead", "keys", "bass", "pad")) * .60
    pair = np.vstack([backing + take["guitar"][bar] for take in (original, easy)])
    pair = np.tanh(pair * .20 / np.sqrt(np.mean(pair ** 2)))
    pair *= .16 / np.sqrt(np.mean(pair ** 2))
    # The extra C bar gives the coach prompts room. Return to the verse
    # under shapes and tuning, then resolve with the original final strum.
    clips = [music[int(a * rate):int(b * rate)].copy() for a, b in
             [(0, 15), (20, 25), (17.5, 20), (25, 30), (32.5, 35), (15, 20), (35, 45)]]
    clips[4:4] = np.split(pair, 2)
    for clip in clips:
        clip[:96] *= np.linspace(0, 1, 96)[:, None]
        clip[-480:] *= np.linspace(1, 0, 480)[:, None]
    out = np.vstack(clips)
    assert len(out) == rate * 50
    print("Peak and RMS", np.abs(out).max(), np.sqrt(np.mean(out ** 2)))
    out *= min(1, .82 / np.abs(out).max())
    with wave.open("edit.wav", "wb") as dest:
        dest.setparams((2, 2, rate, 0, "NONE", "none"))
        dest.writeframes((out * 32767).astype("<i2").tobytes())
