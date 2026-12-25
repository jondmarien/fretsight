# Fretsight • One song, two ways to play it

**Hear a song. See how to play it.** A 50-second Brag Slim tour for guitarists. Follow one recording into a practice session, then see how to adapt the part to your hands and guitar. The app supplies the Besley headings, Atkinson labels, warm paper, dark green and burnt orange. Blue signals a proposed edit.

## Edit at 96 BPM

One bar lasts 2.5 seconds or 150 frames at 60 fps.

| Seconds | Picture | Sound |
| --- | --- | --- |
| 0–5 | Six strings vibrate under “Hear a song.” On the next downbeat, “See how to play it.” lands with the tab | G and D from Porch Light |
| 5–10 | Drop Porch Light.wav in and watch the analysis | File lands on the fourth beat |
| 10–15 | Follow the score, then move in on the next chord | Band enters on G, then D |
| 15–20 | Click Guitar removed and play along | Guitar drops out on beat two and the backing continues |
| 20–22.5 | Highlight questions about harmony, Travis picking and easier playing | Guitar returns |
| 22.5–27.5 | Ask for an easier chorus and open the coach’s proposed changes in the tab | Typing and preview clicks |
| 27.5–30 | Follow the original bar in the upper row | First bar of the chorus as written |
| 30–32.5 | Compare the same bar in the lower row | Same tempo and backing, coach’s even eighths |
| 32.5–35 | Play the preview and accept the edit | Second bar of the easier chorus |
| 35–40 | Swap an open shape for a third-fret shape, then compare tunings and capo positions | Verse returns |
| 40–45 | The tuner settles on A2, then the player runs on a phone | Chorus resolves |
| 45–50 | Repeat the opening line and show the GitHub address | Final strum |

## Sources and staging

Uses the recorded app in PR #18 and its fictional song. The original fixture shortens analysis and replays a recorded coach answer. The highlights on suggested questions are editorial. Only the simplification request is submitted in the recording. The enlarged tab examples use the fixture’s string, fret and timing data. Both versions use the project’s guitar renderer. No live account, upload or API call is required.

## Editing notes

Frame zero is the tab poster. The mute moves from 20.625 to 15.625 seconds. Each tool gets a full bar. Shapes, tuning and tuner footage play at half speed. The phone holds for two beats before playback continues at song tempo.

The focus on a single practice session follows [Tella’s demo guidance](https://www.tella.com/blog/how-to-create-a-killer-product-demo-video). The tighter framing uses [TechSmith’s advice on directing attention](https://www.techsmith.com/blog/edit-demo-recording/).

## Rebuild

Keep this folder next to the original brag-output from #18. From this folder with the project fonts, Playwright Chromium, FFmpeg, worker environment and Pillow installed, run the following in PowerShell.

```powershell
Set-Location work
node plates.mjs
../../apps/worker/.venv/Scripts/python.exe sound.py
python cut.py --proof
# Inspect checks.jpg before the full render.
python cut.py
python verify.py
```

The MP4 is the sound version. The looping WebP is for silent playback in the README. The JPEG matches the first frame.
