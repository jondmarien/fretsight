"""Compose the PR's recorded UI with the two enlarged, timed tab graphics."""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps, ImageChops

SIZE = (1920, 1080)
FPS = 60
BAR = 150
MOVIE = "../../brag-output/brag.mp4"
OUT = "../brag.mp4"
FF = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y"]
PROOF = "--proof" in sys.argv
TABS = json.loads(Path("tabs.json").read_text())
# One musical bar per shot. Source times refer to the original fixture video.
SHOTS = [
    ("hook", 0), ("intro", None), ("file", 5), ("analysis", 7.5),
    ("score", 10), ("chord", 12.5), ("mute", 20), ("play", 22.5),
    ("prompts", 25), ("ask", 25), ("preview", 27.5),
    ("original", None), ("easy", None), ("accept", 32.5),
    ("shapes", 35), ("tuning", 36.25), ("tuner", 37.5), ("phone", 38.75),
    ("outro", 40), ("outro", 42.5),
]
COUNT = len(SHOTS) * BAR
CHECKS = [0] + [i * BAR + 91 for i in range(len(SHOTS))]


def read_clip(start, count):
    cmd = FF + ["-ss", str(start), "-i", MOVIE, "-an", "-frames:v", str(count),
                "-vf", "scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int",
                "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as dec:
        for _ in range(count):
            raw = dec.stdout.read(1920 * 1080 * 3)
            yield Image.frombytes("RGB", SIZE, raw)
        assert dec.wait() == 0


def tab_frames(name, base):
    tab = TABS[name]
    top, step = tab["first"], tab["step"]
    marks = tab["marks"]
    positions = sorted(set(m["beat"] for m in marks))
    for frame in range(BAR):
        tick = frame * 16 / BAR
        now = max(p for p in positions if p <= tick)
        img = base.copy()
        draw = ImageDraw.Draw(img, "RGBA")
        x = round(tab["x0"] + tick * tab["dx"])
        pad = round(step * .56)
        draw.rounded_rectangle((x-4, top-pad, x+4, top+step*5+pad), 4, "#c54e09")
        for mark in marks:
            mx, my, r = (mark[k] for k in ("x", "y", "r"))
            rect = (mx-r, my-r, mx+r, my+r)
            active = mark["beat"] == now
            if active or abs(x-mx) <= r+5:
                glyph = base.crop(rect)
                if active:
                    glyph = ImageOps.colorize(glyph.convert("L"), "#fff9ee", "#b94300", blackpoint=34, whitepoint=246)
                    draw.ellipse((mx-r-5,my-r-5,mx+r+5,my+r+5),fill="#b94300")
                    mask = Image.new("L", glyph.size)
                    ImageDraw.Draw(mask).ellipse((0,0,2*r-1,2*r-1),fill=255)
                    img.paste(glyph,rect,mask)
                else:
                    img.paste(glyph,rect)
        yield img


def tool_frames(plate, start):
    # Give each of the original two-beat shots a whole bar. Keep the phone
    # cursor at song tempo by holding on the phone before playback starts.
    # Separate the lettering from its flat background so it blends into
    # the recorded colour, even after the source MP4's chroma conversion.
    mask = ImageChops.difference(plate, Image.new("RGB",plate.size,plate.getpixel((0,0))))
    mask = mask.convert("L").point(lambda x: min(x*12,255))
    for i, img in enumerate(read_clip(start, BAR // 2)):
        bg = img.getpixel((12, 120))
        left = Image.new("RGB", plate.size, bg)
        left.paste(plate, (0,0), mask)
        img.paste(left)
        if start == 38.75:
            if i == 0:
                for _ in range(BAR // 2):
                    yield img
        else:
            yield img
        yield img


def scene(name, start):
    plate = Image.open(name+".png").convert("RGB")
    if name in TABS:
        yield from tab_frames(name, plate)
        return
    if name in {"shapes", "tuning", "tuner", "phone"}:
        yield from tool_frames(plate, start)
        return
    if name == "prompts":
        source, = read_clip(start, 1)
        options = source.crop((78, 245, 968, 714)).resize((1424, 750), Image.Resampling.LANCZOS)
        mask = Image.new("L", options.size)
        ImageDraw.Draw(mask).rounded_rectangle((0,0,1423,749),24,fill=255)
        for i in range(BAR):
            img = Image.new("RGB",SIZE,plate.getpixel((0,0)))
            img.paste(plate)
            img.paste(options,(248,252),mask)
            # Highlight real prompts for harmony, picking and simplification.
            y = (713, 538, 363)[i // 50]
            ImageDraw.Draw(img,"RGBA").rounded_rectangle((272,y-74,1648,y+74),16,
                fill=(80,152,240,38),outline="#255b92",width=5)
            yield img
        return
    if name == "outro":
        end, = read_clip(43,1)
        plate.paste(end.crop((140,184,1400,474)),(140,82))
    if name == "score":
        mask = Image.new("L", (1800,788))
        ImageDraw.Draw(mask).rounded_rectangle((0,0,1799,787),26,fill=255)
    for i, img in enumerate(read_clip(start, BAR)):
        if name == "hook" and i == 0:
            # Keep the tab poster as frame zero without shifting the plucks.
            yield next(tab_frames("intro", Image.open("intro.png").convert("RGB")))
            continue
        if name == "outro":
            # Keep the address visible for the entire last bar, above the live strings.
            img.paste(plate)
        elif name == "score":
            view = img.crop((0,104,1920,944)).resize((1800,788), Image.Resampling.LANCZOS)
            img = Image.new("RGB",SIZE,plate.getpixel((0,0)))
            img.paste(view,(60,232),mask)
            img.paste(plate)
        else:
            img.paste(plate)
        if name == "ask":
            # Hold the complete question through the beat after the click.
            if i == 112:
                clicked = img
            elif i > 112:
                img = clicked
        yield img


def frames():
    for name, start in SHOTS:
        yield from scene(name, start)


def encode():
    cmd = FF + ["-f","rawvideo","-pix_fmt","rgb24","-s","1920x1080","-r","60","-i","-",
                "-i","edit.wav","-vf","scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd,format=yuv420p",
                "-c:v","libx264","-crf","20","-preset","medium","-colorspace","bt709",
                "-color_primaries","bt709","-color_trc","iec61966-2-1","-color_range","tv",
                "-c:a","aac","-b:a","192k","-movflags","+faststart",OUT]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as enc:
        for n, frame in enumerate(frames(),1):
            enc.stdin.write(frame.tobytes())
        enc.stdin.close()
        assert enc.wait() == 0 and n == COUNT
    subprocess.run(FF+["-i", OUT, "-frames:v","1","-q:v","2","../brag.jpg"],check=True)
    subprocess.run(FF+["-i", OUT, "-an","-vf","fps=12,scale=880:-2:flags=lanczos,format=yuv420p",
                       "-c:v","libwebp_anim","-quality","62","-loop","0","../demo.webp"],check=True)


def proof():
    sheet = Image.new("RGB",(1280,180*len(SHOTS)))
    for n, img in enumerate(frames()):
        index, frame = divmod(n,BAR)
        times = [0,30,91,149]
        if frame in times:
            sheet.paste(img.resize((320,180)), (320*times.index(frame),180*index))
        if n in CHECKS:
            img.save(f"proof-{n}.png")
    assert n+1 == COUNT
    sheet.save("checks.jpg",quality=92)


if __name__ == "__main__":
    proof() if PROOF else encode()
