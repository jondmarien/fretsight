# Fretsight • One song, two ways to play it

A 25-second Brag Slim cut for guitarists. Watch one recording become a practice session. The opening tab doubles as the poster, then returns at the same scale of detail for the coach comparison. Besley headings, Atkinson labels, paper, dark green and burnt orange come from the app. The blue of the coach signals a proposed edit.

## Edit at 96 BPM

One bar lasts 2.5 seconds or 150 frames at 60 fps.

| Seconds | Picture | Sound |
| --- | --- | --- |
| 0–2.5 | Full tab from frame one, with a moving playhead and lit frets | The D shape from Porch Light |
| 2.5–5 | Drop Porch Light.wav into Fretsight | File lands on the fourth beat |
| 5–10 | Follow the score, then move in on the next chord | Band enters on G, then D |
| 10–15 | Click Guitar removed and play along | Guitar drops out on beat two and the backing continues |
| 15–17.5 | Ask the coach to simplify the chorus | Guitar returns as the question is typed |
| 17.5–20 | Follow the original bar in the upper row | First bar of the chorus as written |
| 20–22.5 | Compare the same bar in the lower row | Same tempo and backing, coach's even eighths |
| 22.5–25 | Fretsight and the GitHub address over vibrating strings | Final strum |

## Sources and staging

Uses the recorded app in PR #18 and its fictional song, with the upload analysis and coach wait omitted. The enlarged tab examples are editorial graphics drawn from the PR's actual string, fret and timing data. Both versions of the chorus use the project's own guitar renderer. The recorded player, file drop, mute and coach interaction are from the existing fixture demo. No live account, upload or API call is required.

## Editing notes

The original spends five seconds on the intro and another five on the upload and analysis. Its most distinctive interaction comes at 20.625 seconds. The shorter version starts with readable notation, skips the wait, and moves the mute to 10.625 seconds. It leaves tuning, shapes and phone support to the long tour. The original shows the simplified chorus in motion without playing the unsimplified bar first. Here the repeated bar is the payoff.

The focus on a single practice session follows [Tella’s demo guidance](https://www.tella.com/blog/how-to-create-a-killer-product-demo-video). The tighter framing uses [TechSmith’s advice on directing attention](https://www.techsmith.com/blog/edit-demo-recording/).

## Rebuild

Keep this folder next to the original brag-output at PR revision 7572493. From this folder with the project fonts, Playwright Chromium, FFmpeg, worker environment and Pillow installed, run the following in PowerShell.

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
