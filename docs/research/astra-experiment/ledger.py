"""Hard spending cap shared by every script that calls the API. Costs in dollars."""
import fcntl, json
from pathlib import Path
F = Path("/tmp/claude-0/s/507852819727/scratchpad/astra/ledger.json"); TOTAL_CAP = 4.50
# Fresh input is billed at the 30-minute cache-write rate.
IN, CACHED, OUT, AUDIO_PER_MIN = 10/1e6, 0.4/1e6, 40/1e6, 1200*10/1e6
class OverBudget(Exception): pass
def _edit(fn):
    F.touch()
    with F.open("r+") as f:
        fcntl.flock(f, fcntl.LOCK_EX); raw = f.read(); d = json.loads(raw) if raw else {"spent": 0.0, "held": {}, "calls": []}
        out = fn(d); f.seek(0); f.truncate(); json.dump(d, f); return out
def reserve(key, worst, run_cap):
    def fn(d):
        total = d["spent"] + sum(d["held"].values()) + worst
        if total > min(TOTAL_CAP, run_cap): raise OverBudget(f"{key}: would reach ${total:.2f}")
        d["held"][key] = worst
    _edit(fn)
def settle(key, usage):
    """usage None = no reply seen, so keep the worst case as spent."""
    def fn(d):
        worst = d["held"].pop(key)
        cost = worst if usage is None else usage["input_tokens"]*IN + usage["output_tokens"]*OUT
        d["spent"] += cost; d["calls"].append([key, round(cost, 4), usage]); return cost
    return _edit(fn)
