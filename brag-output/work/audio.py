"""The soundtrack, made from the song on screen. 96 BPM, 18 bars, counted from frame 0."""
import json, sys, wave
from pathlib import Path
import numpy as np
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

HERE = Path(__file__).parent
D = json.loads((HERE / "data.json").read_text())
SR, BAR, S16, DUR = 48000, 2.5, 2.5 / 16, 45.0
N = int(SR * (DUR + 3))
rng = np.random.default_rng(96)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
bus = {k: np.zeros((N, 2)) for k in ("guitar", "bass", "drums", "keys", "lead", "pad", "fx")}
send = np.zeros((N, 2))

def filt(x, kind, f, order=2): return sosfilt(butter(order, f, kind, fs=SR, output="sos"), x, axis=0)
def put(name, x, t, gain=1.0, pan=0.0, wet=0.0):
    i = int(round(t * SR))
    if x.ndim == 1:
        a = (pan + 1) * np.pi / 4
        x = np.stack([x * np.cos(a), x * np.sin(a)], 1) * np.sqrt(2) * 0.7071 * 1.2
    x = x[: max(0, N - i)] * gain
    bus[name][i : i + len(x)] += x
    if wet: send[i : i + len(x)] += x * wet

# ---- Steel string: a plucked delay line, tuned by a fractional tap, darker as it rings
def string(midi, vel, secs, seed):
    r = np.random.default_rng(seed); f = hz(midi); n = int(secs * SR)
    damp = np.clip(0.16 + (60 - midi) * 0.0035, 0.07, 0.24)
    lag = SR / f; whole = int(lag) - 2; frac = lag - whole - 1  # the 3-tap smoother is centred one sample later
    d = frac + 1
    lagr = np.array([-(d - 1) * (d - 2) * (d - 3) / 6, d * (d - 2) * (d - 3) / 2, -d * (d - 1) * (d - 3) / 2, d * (d - 1) * (d - 2) / 6])
    k = np.convolve(lagr, [damp / 2, 1 - damp, damp / 2])
    whole -= 1
    t60 = 6.2 * (55 / midi) ** 1.5
    k *= 10 ** (-3 / (f * t60))
    burst = r.standard_normal(whole + 2)
    burst = filt(np.tile(burst, 2), "low", min(1500 + 5200 * vel, 9000), 1)[whole + 2 :]
    tri = np.interp(np.arange(whole + 2) / (whole + 2), [0, 0.17, 1], [0, 1, 0]); tri -= tri.mean()
    ex = 0.42 * burst / np.abs(burst).max() + 1.0 * tri
    pick = max(1, int(0.17 * lag)); ex = ex - 0.7 * np.roll(ex, pick)
    pad = whole + 8; y = np.zeros(n + pad); m = min(len(ex), n); y[pad : pad + m] = ex[:m]
    i = pad + m
    while i < n + pad:
        e = min(i + whole, n + pad); seg = np.zeros(e - i)
        for j, c in enumerate(k): seg += c * y[i - whole - j : e - whole - j]
        y[i:e] += seg; i = e
    y = y[pad:]
    y[: int(0.0015 * SR)] *= np.linspace(0, 1, int(0.0015 * SR))
    return y * vel

def body(seed, wide):
    """The box: a few low resonances and a short wooden wash."""
    r = np.random.default_rng(seed); t = np.arange(int(0.16 * SR)) / SR; ir = np.zeros_like(t)
    for f, q, a in [(101, 0.05, 0.5), (196, 0.045, 0.55), (284, 0.03, 0.35), (392, 0.025, 0.3), (545, 0.02, 0.22), (810, 0.014, 0.16), (1240, 0.01, 0.12), (2300, 0.006, 0.1)]:
        ir += a * np.exp(-t / q) * np.sin(2 * np.pi * f * (1 + 0.02 * r.standard_normal() * wide) * t + r.uniform(0, 1))
    ir += 0.10 * r.standard_normal(len(t)) * np.exp(-t / 0.012)
    ir *= 0.0016; ir[0] += 1; return ir
BODY = [body(1, 1), body(2, 1)]

events = []  # (time, string, midi, velocity)
def bar_of(kind, song_bar, video_bar):
    src = D["easy"] if kind == "easy" else [x for b in D["original"] for x in b]
    for b, g, notes in src:
        if b != song_bar: continue
        for s, fret, midi in notes:
            v = 0.62 + (0.2 if s >= 4 else 0.0) + (0.14 if g % 8 == 0 else 0.05 if g % 4 == 0 else 0) + rng.uniform(-0.05, 0.05)
            events.append((video_bar * BAR + g * S16 + rng.uniform(0, 0.004) + (0.007 if s == 1 and len(notes) > 1 else 0), s, midi, v))
for v in range(4): bar_of("original", v + 1, v)          # G D Em C, alone
for v in range(4, 12): bar_of("original", v - 3, v)      # the verse, in step with the app
for v in range(12, 16): bar_of("easy", v - 3, v)         # the chorus the coach wrote
OUT0, OUT1 = 20.625, 25.0                                 # "Guitar removed"
events = [e for e in events if not (OUT0 - 0.01 <= e[0] < OUT1 - 0.01)]
for i, (s, m) in enumerate([(6, 45), (5, 49), (4, 52), (3, 57), (2, 61), (1, 69)]): events.append((40 + i * 0.016, s, m, 0.95))
events.sort()
for n, (t, s, midi, vel) in enumerate(events):
    nxt = next((e[0] for e in events[n + 1 :] if e[1] == s and e[0] > t + 0.02), t + 5.5)
    end = min(nxt, t + (5.4 if t >= 40 else 3.2), OUT0 if t < OUT0 else 99)
    x = string(midi, vel, end - t + 0.03, 1000 + n)
    k = int(0.028 * SR); x[-k:] *= np.linspace(1, 0, k) ** 1.5
    put("guitar", x, t, 0.5, (3.5 - s) * 0.11)
g = bus["guitar"]
g = np.stack([fftconvolve(g[:, c], BODY[c])[:N] for c in (0, 1)], 1)
g = filt(g, "high", 75); g = g - 0.35 * (filt(g, "low", 260, 1) - filt(g, "low", 120, 1)); g = g + 0.55 * filt(g, "high", 2400, 1)
g = filt(g, "low", 11000, 1)
g *= 10 ** (-19 / 20) / np.sqrt((g[int(12.5 * SR) : int(20 * SR)] ** 2).mean()); bus["guitar"] = g; send += g * 0.16

# ---- Band
CH = {"A": (33, [57, 61, 64]), "E": (40, [56, 59, 64]), "F#m": (42, [57, 61, 66]), "D": (38, [57, 62, 66])}
PLAN = ["A", "E", "F#m", "D"] * 3 + ["D", "A", "E", "F#m", "A", "A"]

def bass(m, secs, vel):
    t = np.arange(int(secs * SR)) / SR; p = 2 * np.pi * hz(m) * t
    x = np.sin(p) + 0.42 * np.sin(2 * p) * np.exp(-t * 4) + 0.16 * np.sin(3 * p) * np.exp(-t * 7)
    x = np.tanh(1.3 * x) * np.minimum(1, t / 0.006) * np.exp(-t * 0.9)
    k = int(0.05 * SR); x[-k:] *= np.linspace(1, 0, k); return x * vel
def kick(vel=1):
    t = np.arange(int(0.34 * SR)) / SR
    f = 47 + 70 * np.exp(-t / 0.028); x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.11)
    x[: int(0.004 * SR)] *= np.linspace(0, 1, int(0.004 * SR)); return x * vel
def brush(vel=1):
    t = np.arange(int(0.26 * SR)) / SR; nz = rng.standard_normal(len(t))
    x = filt(filt(nz, "high", 900), "low", 6500) * (np.exp(-t / 0.055) + 0.25 * np.exp(-t / 0.13)) * np.minimum(1, t / 0.002) * 0.5
    return (x + 0.35 * np.sin(2 * np.pi * 196 * t) * np.exp(-t / 0.045)) * vel
def shaker(vel=1):
    t = np.arange(int(0.075 * SR)) / SR
    return filt(filt(rng.standard_normal(len(t)), "high", 5200), "low", 11500) * np.sin(np.pi * np.clip(t / 0.07, 0, 1)) ** 1.6 * vel
def keys(m, secs, vel, bright=1.0):
    t = np.arange(int(secs * SR)) / SR; p = 2 * np.pi * hz(m) * t
    x = np.sin(p + (0.9 * bright * np.exp(-t * 3.2) + 0.12) * np.sin(p)) + 0.05 * bright * np.sin(14 * p) * np.exp(-t * 28)
    x *= np.minimum(1, t / 0.004) * np.exp(-t * 1.5); k = min(len(x), int(0.09 * SR)); x[-k:] *= np.linspace(1, 0, k) ** 2; return x * vel
def bell(m, vel, secs=1.6):
    t = np.arange(int(secs * SR)) / SR; f = hz(m)
    x = np.sin(2 * np.pi * f * t) * np.exp(-t * 4) + 0.3 * np.sin(2 * np.pi * 2.76 * f * t) * np.exp(-t * 11)
    x *= np.minimum(1, t / 0.002); x[-960:] *= np.linspace(1, 0, 960); return x * vel
def pad(notes, secs, vel):
    t = np.arange(int(secs * SR)) / SR; out = np.zeros((len(t), 2))
    for m in notes:
        for c in (0, 1):
            for det in (-0.05, 0.045): out[:, c] += sum(np.sin(2 * np.pi * hz(m + det * (1 if c else -1)) * h * t + rng.uniform(0, 6)) / h**1.7 for h in (1, 2, 3, 4))
    a, r = int(0.35 * SR), int(0.5 * SR); e = np.ones(len(t)); e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2; e[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return filt(out * e[:, None], "low", 1500, 1) * vel / len(notes)

for v, name in enumerate(PLAN[:16]):
    root, tri = CH[name]; T = v * BAR; full = v >= 4; quiet = v == 10; chorus = v >= 12
    if v == 3: put("bass", bass(root, 2.3, 0.5), T)
    if full:
        for g16, d, w in [(0, 5, 1), (6, 2, 0.62), (8, 4, 0.85)] + ([(14, 2, 0.6)] if not quiet else []): put("bass", bass(root + (12 if g16 == 14 and root < 34 else 0), d * S16, w * 0.62), T + g16 * S16)
    # Drums
    if v >= 2:
        for i in range(16): put("drums", shaker([0.55, 0.22, 0.38, 0.26][i % 4] * (0.35 if v == 2 else 0.55 if v == 3 else 0.8)), T + i * S16 + (0.006 if i % 2 else 0), 0.42, 0.34, 0.04)
    if v == 3:
        for i in range(8, 16): put("drums", brush(0.12 + 0.05 * (i - 8)), T + i * S16, 0.6, -0.08, 0.1)
    if full:
        for g16, w in ([(0, 1), (10, 0.75)] if not quiet else [(0, 0.7)]) + ([(7, 0.45)] if chorus else []): put("drums", kick(w), T + g16 * S16, 0.86)
        for g16 in (4, 12): put("drums", brush(0.85 if not quiet else 0.4), T + g16 * S16, 0.66, -0.08, 0.14)
        if v in (7, 11, 15):
            for g16, w in ((13, 0.35), (14, 0.5), (15, 0.65)): put("drums", brush(w), T + g16 * S16, 0.6, -0.08, 0.1)
    # Keys and pad
    if v >= 1: put("pad", pad([m for m in tri], BAR + 0.5, 0.10 if v < 4 else 0.17 if not chorus else 0.24), T, 1, 0, 0.3)
    if full:
        for g16, w in ((0, 0.8), (6, 0.5), (11, 0.55)) if (v not in (8, 9)) else ((0, 0.9), (3, 0.5), (6, 0.7), (10, 0.6), (13, 0.55)):
            for j, m in enumerate(tri): put("keys", keys(m, 1.1, w * 0.2, 0.7), T + g16 * S16 + j * 0.004, 1, -0.32 + 0.1 * j, 0.14)

# ---- The sung line, on the same times as the words
P8 = [0, 4, 8, 12, 14, 16, 20, 24]
LINES = [(4, P8, [73, 76, 78, 76, 73, 71, 73, 71]), (6, P8, [69, 73, 76, 78, 76, 74, 73, 69]), (8, P8, [73, 76, 81, 78, 76, 71, 73, 76]), (10, P8, [78, 76, 73, 71, 73, 74, 73, 69]),
         (12, [0, 4, 8, 16, 20, 24, 28], [78, 76, 74, 76, 73, 76, 73]), (14, [0, 4, 8, 16, 20, 24], [71, 73, 76, 73, 71, 73])]
for v0, pos, mel in LINES:
    for i, (p, m) in enumerate(zip(pos, mel)):
        gap = (pos[i + 1] if i + 1 < len(pos) else 32) - p; t = v0 * BAR + p * S16; boost = 1.25 if v0 in (8,) else 1
        put("lead", keys(m, min(gap * S16 * 1.02, 1.6), 0.36 * boost, 1.15), t, 1, 0.12, 0.3)
        if v0 >= 12: put("lead", bell(m + 12, 0.06), t, 1, 0.3, 0.4)
put("lead", keys(69, 4, 0.34, 1.0), 40, 1, 0.1, 0.4); put("lead", keys(76, 4, 0.22, 1.0), 40, 1, 0.2, 0.4)
put("pad", pad([45, 57, 61, 64], 4.8, 0.22), 40, 1, 0, 0.4); put("bass", bass(33, 3.6, 0.75), 40); put("drums", kick(1), 40, 0.9)
for t, m in ((40.625, 85), (41.25, 88), (41.875, 93)): put("fx", bell(m, 0.085, 2.4), t, 1, 0.15, 0.6)

# ---- Interface: wooden taps in the key, quiet
def tap(m, vel):
    t = np.arange(int(0.12 * SR)) / SR; return (np.sin(2 * np.pi * hz(m) * t) * np.exp(-t / 0.018) + 0.25 * filt(rng.standard_normal(len(t)), "band", [1500, 5000]) * np.exp(-t / 0.004)) * np.minimum(1, t / 0.001) * vel
for t in (20.625, 26.875, 28.125, 30.0, 34.375, 35.5): put("fx", tap(81, 0.2), t, 1, 0, 0.25)
put("fx", tap(69, 0.3), 6.875, 1, 0, 0.3); put("fx", bell(76, 0.05), 6.875, 1, 0, 0.4)
for i in range(15): put("fx", tap(88 if i % 4 else 93, 0.028), 25.3125 + i * S16 / 2, 1, -0.3, 0.1)
for i, m in enumerate((73, 76, 81)): put("fx", bell(m, 0.10), 27.5 + i * S16 / 2, 1, -0.2, 0.5)
for i, m in enumerate((76, 81)): put("fx", bell(m, 0.08), 34.375 + i * S16, 1, 0.1, 0.5)
for i, m in enumerate((78, 81, 85, 88)): put("fx", bell(m, 0.055), 7.5 + i * 0.625, 1, 0.2, 0.5)
put("fx", bell(81, 0.07), 38.125, 1, 0, 0.5)
def swell(secs, vel):  # air that rises into a downbeat
    n = int(secs * SR); u = np.linspace(0, 1, n); x = rng.standard_normal((n, 2)); lo, hi = filt(x, "band", [300, 1200]), filt(x, "band", [1200, 5000])
    return (lo * (1 - u)[:, None] + hi * u[:, None]) * (u**3)[:, None] * np.minimum(1, (1 - u) / 0.02)[:, None] * vel
for t, s, w in ((2.5, 0.6, 0.05), (10, 1.25, 0.11), (30, 0.625, 0.05), (40, 1.0, 0.09)): put("fx", swell(s, w), t - s, 1, 0, 0.2)
def crash(vel):
    t = np.arange(int(2.2 * SR)) / SR; return filt(rng.standard_normal((len(t), 2)), "high", 4200) * np.exp(-t / 0.55)[:, None] * np.minimum(1, t / 0.004)[:, None] * vel
for t, w in ((10, 0.05), (30, 0.045), (40, 0.05)): put("drums", crash(w), t, 1, 0, 0.2)

# ---- Room and mix
r = np.random.default_rng(7); tt = np.arange(int(1.9 * SR)) / SR
ir = r.standard_normal((len(tt), 2)) * np.exp(-tt / 0.36)[:, None]; ir[: int(0.014 * SR)] = 0; ir = filt(filt(ir, "low", 5200, 1), "high", 240); ir /= np.sqrt((ir**2).sum(0))
wet = np.stack([fftconvolve(send[:, c], ir[:, c])[:N] for c in (0, 1)], 1)
GAIN = {"guitar": 1.0, "bass": 0.46, "drums": 0.62, "keys": 0.6, "lead": 0.66, "pad": 0.45, "fx": 0.9}
if len(sys.argv) > 2:  # a quick look at the balance
    for k in bus: a, b = int(12.5 * SR), int(20 * SR); print(f"{k:7s} rms {20*np.log10(np.sqrt((bus[k][a:b]**2).mean())*GAIN[k]+1e-9):6.1f} dB")
mix = sum(bus[k] * GAIN[k] for k in bus) + wet * 0.8
# The bare opening is lifted a little, so that it does not sound far away.
lvl = np.interp(np.arange(N) / SR, [0, 9.2, 10, 45], [1.12, 1.0, 1, 1]); mix *= lvl[:, None]
mix = filt(mix, "high", 32)
env = np.sqrt(lfilter([1 - np.exp(-1 / (0.05 * SR))], [1, -np.exp(-1 / (0.05 * SR))], (mix**2).mean(1))); th = 10 ** (-17 / 20)
mix *= (np.minimum(1, (np.maximum(env, 1e-9) / th) ** (1 / 1.8 - 1)))[:, None]
mix = mix[: int(DUR * SR)]; fade = int(1.4 * SR); mix[-fade:] *= (np.cos(np.linspace(0, np.pi / 2, fade)) ** 1.5)[:, None]
mix = np.tanh(mix / np.abs(mix).max() * 1.35); mix *= 0.68 / np.abs(mix).max()
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(mix + rng.uniform(-1, 1, mix.shape) / 65536, -1, 1) * 32767).astype("<i2").tobytes())
np.savez(HERE / "stems.npz", **{k: (bus[k][: int(DUR * SR)] * GAIN[k]).astype("f4") for k in bus}, events=np.array(events))
