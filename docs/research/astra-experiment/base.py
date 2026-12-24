"""Local models on a fixed sample of GuitarSet takes. Usage: base.py <shard> <shards>"""
import json, random, subprocess, sys, tempfile, wave
from pathlib import Path
import fretsight_worker.evaluation.guitarset as g
from fretsight_worker.models.basic_pitch import BasicPitchTranscriber
from fretsight_worker.models.lv_chordia import LvChordiaDetector
from fretsight_worker.models.beat_this import BeatThisTracker
from fretsight_worker.types import Audio, Stems
G = Path("/tmp/claude-0/s/507852819727/scratchpad/guitarset"); OUT = Path("base"); OUT.mkdir(exist_ok=True)
takes = g.load(G); rng = random.Random(63)
pick = rng.sample([t for t in takes if not t.is_solo], 5) + rng.sample([t for t in takes if t.is_solo], 5)
s, n = int(sys.argv[1]), int(sys.argv[2]); r = lambda _p: None
bp, lv, bt = BasicPitchTranscriber(), LvChordiaDetector(), BeatThisTracker()
for t in pick[s::n]:
    wav = OUT / f"{t.name}.wav"
    subprocess.run(["ffmpeg","-nostdin","-v","error","-y","-i",str(t.audio),"-ac","2","-ar","44100","-c:a","pcm_s16le",str(wav)], check=True)
    subprocess.run(["ffmpeg","-nostdin","-v","error","-y","-i",str(wav),"-ac","1","-b:a","128k",str(OUT/f"{t.name}.mp3")], check=True)
    w = wave.open(str(wav)); a = Audio(wav, w.getnframes()/44.1)
    notes = bp.transcribe(a, r); chords = lv.detect(a, Stems(None,None,None), r); beats = bt.track(a, r)
    (OUT/f"{t.name}.json").write_text(json.dumps(dict(name=t.name, dur=a.duration_ms, notes=[[x.start_ms,x.end_ms,x.midi,x.confidence] for x in notes], chords=[[c.start_ms,c.end_ms,c.symbol,c.confidence] for c in chords], beats=beats.beats_ms, down=beats.downbeats_ms)))
    print(t.name, len(notes), "notes vs", len(t.notes), len(chords), "chords", len(beats.beats_ms), "beats", flush=True)
