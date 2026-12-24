"""ask.py <mode> <run_cap> <take...>   mode: ears | evidence"""
import asyncio, base64, json, sys
from pathlib import Path
import httpx, ledger
from fretsight_worker.evaluation.guitarset import OPEN_STRINGS
N = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"]; nm = lambda m: f"{N[m%12]}{m//12-1}"
MAX_OUT = 1500
CH = {"type":"array","items":{"type":"object","additionalProperties":False,"required":["startBeat","symbol"],"properties":{"startBeat":{"type":"integer"},"symbol":{"type":"string"}}}}
def schema(mode):
    p = {"chords": CH} if mode != "ears" else {"chords": {"type":"array","items":{"type":"object","additionalProperties":False,"required":["startSeconds","symbol"],"properties":{"startSeconds":{"type":"number"},"symbol":{"type":"string"}}}}}
    if mode != "ears": p["falseNotes"] = {"type":"array","items":{"type":"integer"}}
    return {"type":"object","additionalProperties":False,"required":list(p),"properties":p}
SYM = "Use plain symbols such as C, F#m, Bb7, Dmaj7, Gm7, Csus4, E5, or N.C. for no chord. Use only root, quality and seventh; no slash bass."
def prompt(mode, b):
    if mode == "ears": return f"Solo acoustic guitar, {b['dur']/1000:.1f} seconds. List every chord change you hear, with its start time in seconds. {SYM}"
    notes = "\n".join(f"{i} {s/1000:.2f} {(e-s)/1000:.2f} {nm(m)} {c:.2f}" for i,(s,e,m,c) in enumerate(b["notes"]))
    beats = " ".join(f"{i}:{t/1000:.2f}{'*' if t in b['down'] else ''}" for i,t in enumerate(b["beats"]))
    chords = "\n".join(f"{s/1000:.2f}-{e/1000:.2f} {y} {c:.2f}" for s,e,y,c in b["chords"])
    return f"""You are an expert guitar transcriber checking the output of small audio models against {'the recording and ' if mode != 'blind' else ''}your knowledge of harmony and the guitar. The recording is one acoustic guitar in standard tuning.

BEATS (index:seconds, * = bar start)
{beats}

CHORD MODEL GUESS (start-end symbol confidence)
{chords}

NOTE MODEL OUTPUT (id start length pitch confidence). It finds most real notes but also invents some: octave and overtone ghosts of a louder note, very short or weak blips, and repeats of a string that is still ringing.
{notes}

Return the chord progression by beat index: merge flicker, fix wrong roots and qualities, use the notes as evidence. {SYM}
Return falseNotes: ids of notes that were not played. Remove a note only when you have a reason."""
async def one(c, mode, name, cap):
    key = f"{mode}:{name}"; dst = Path("ans")/f"{mode}-{name}.json"; dst.parent.mkdir(exist_ok=True)
    if dst.exists(): return
    b = json.loads(Path(f"base/{name}.json").read_text()); text = prompt(mode, b)
    worst = len(text)/2*ledger.IN + b["dur"]/60000*ledger.AUDIO_PER_MIN*1.2 + 800*ledger.IN + MAX_OUT*ledger.OUT
    try: ledger.reserve(key, worst, cap)
    except ledger.OverBudget as e: print("SKIPPED", e); return
    usage = None
    try:
        r = await c.post("https://api.openai.com/v1/responses", json={"model":"gpt-6.3-astra","store":False,"max_output_tokens":MAX_OUT,"reasoning":{"effort":"low"},
            "input":[{"role":"user","content":([] if mode == "blind" else [{"type":"input_audio","audio_url":"data:audio/mpeg;base64,"+base64.b64encode(Path(f"base/{name}.mp3").read_bytes()).decode()}])+[{"type":"input_text","text":text}]}],
            "text":{"format":{"type":"json_schema","name":"transcription","strict":True,"schema":schema(mode)}}})
        d = r.json()
        if r.status_code != 200:
            usage = {"input_tokens":0,"output_tokens":0}; print(key, r.status_code, json.dumps(d.get("error"))[:400]); return
        usage = d["usage"]; out = "".join(p.get("text","") for i in d["output"] if i["type"]=="message" for p in i["content"])
        print(key, d["status"], d.get("incomplete_details"), "in", usage["input_tokens"], "out", usage["output_tokens"], "reasoning", usage.get("output_tokens_details",{}).get("reasoning_tokens"), f"{r.elapsed.total_seconds():.0f}s")
        if d["status"] == "completed": dst.write_text(out)
    except Exception as e: print(key, type(e).__name__, str(e)[:200])
    finally: print(f"  cost ${ledger.settle(key, usage):.3f}")
async def main():
    mode, cap, names = sys.argv[1], float(sys.argv[2]), sys.argv[3:]
    async with httpx.AsyncClient(timeout=100, headers={"Authorization":"Bearer proxy-injected"}) as c: await asyncio.gather(*(one(c, mode, n, cap) for n in names))
asyncio.run(main())
