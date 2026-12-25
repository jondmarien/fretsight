"""Run from work after cut.py --proof and cut.py."""
import json
import subprocess
from PIL import Image, ImageChops, ImageStat
from cut import SIZE, OUT, FF

info = json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-of","json",OUT]))
video,audio = info["streams"]
assert video["codec_name"]=="h264" and video["pix_fmt"]=="yuv420p"
assert (video["width"],video["height"])==SIZE
assert video["avg_frame_rate"]=="60/1" and int(video["nb_frames"])==1500
assert audio["codec_name"]=="aac" and audio["sample_rate"]=="48000" and audio["channels"]==2
assert all(abs(float(s["duration"])-25)<.001 for s in (video,audio))
subprocess.run(FF+["-xerror","-i",OUT,"-f","null","-"], check=True)
for frame in (0,1051,1351):
    raw=subprocess.check_output(FF+["-ss",str(frame/60),"-i",OUT,"-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","-"])
    actual=Image.frombytes("RGB", SIZE, raw)
    for file in [f"proof-{frame}.png"] + (["../brag.jpg"] if frame==0 else []):
        diff=ImageStat.Stat(ImageChops.difference(actual, Image.open(file).convert("RGB")))
        print(file, "mean absolute error", round(max(diff.mean),2))
        assert max(diff.mean)<5
preview=Image.open("../demo.webp")
assert preview.info["loop"]==0 and preview.width==880
duration=0
for i in range(preview.n_frames):
    preview.seek(i)
    preview.load()
    duration+=preview.info["duration"]
print("Preview duration in ms",duration)
assert abs(duration-25000)<100
print("Verified 1500 frames, 1080p60, stereo and animated preview.")
