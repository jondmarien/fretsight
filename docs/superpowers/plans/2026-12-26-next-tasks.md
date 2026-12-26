# Notes for the next tasks, 2026-12-26

For an agent that picks up one of the tasks in "Open tasks" of [HANDOFF.md](../../../HANDOFF.md). Several agents started on 2026-12-26 and were stopped after minutes, to save usage. Their drafts are on branches, **unfinished and reviewed by nobody**. What is written here was looked up or measured on that day, unless it says otherwise.

## Rules for all of them
- One branch and one draft pull request for each task. Merging on your own computer to test branches together is fine. **Jon does every merge on GitHub.**
- Work in rounds: research, find what is wrong today, build, let somebody else review, fix. Repeat until nothing important is open.
- Do not read or edit `.env` or `.env.example`: a deny rule covers both. If the example needs a line, give it to Jon.
- Never call `api.openai.com`.
- A change in `music/` is scored on GuitarSet before and after. On `main`: notes 0.862, chord root 0.833, same string 0.619, standard without capo 0.733.

## Accuracy with a full band
**Branch `feat/full-band-accuracy`.** **This is the next task after local models.** The branch has a new way to measure. It has no tests of its own yet, was reviewed by nobody, and `ruff` finds three small things.
- `rwc.py`: real recordings made for research, labels by ear, CC BY-NC 4.0. Our beat and chord models were trained on these songs, so only the notes say much.
- `aam.py`: songs made by a program with samples of real instruments, exact labels, and the guitar on its own, CC BY 4.0. None of our models knows it, says the draft.
- `full_band.py`: 30 seconds of 60 and 24 songs, in a half for tuning and a half that is held out. It compares the mix, the separated guitar and the true guitar. `remote_zip.py` fetches single songs, so it takes about 1 GB and not the whole sets.
- Separating 30 seconds took 7 to 8 s on 4 processor cores.

### First results, 2026-12-26
The app as it is on `main`, without Plucky, on 30 seconds of real recordings from `rwc`, all 30 songs of the tuning half. The held-out half was not touched.

| | Score |
| --- | --- |
| Chord root, as written in the tab | 0.86 |
| Beats F1 | 0.99 |
| Notes heard in the separated guitar, F1, within 50 ms | 0.31 |
| The same within 100 ms | **0.39** |
| Notes as written in the tab, within 100 ms | 0.38 |
| Best and worst song, within 100 ms | 0.69 and 0.05 |

- **For a real band the app is good for chords and playing along, and weak for single notes.** The 0.79 in the older notes comes from a made-up band that is much easier.
- **Chords and beats are flattered:** both models were trained on these songs.
- **Use 100 ms.** In 25 of 30 songs the labels are 20 to 160 ms later than the notes we hear, so 50 ms punishes right notes. One song seems to be labelled an octave off. Most songs have two to six guitars, and we write one part.
- **Start with notes that nobody played.** Of 6823 notes we heard, 50 % are the guitar's, 13 % are played by another instrument, and 37 % are in no label at all. Some of those will be gaps in the labels. Many real notes are missed too.

**Tried and dropped: [dettato](https://github.com/kobimusic/dettato),** a small model for all instruments (Apache-2.0). On 5 songs, within 50 ms:

| | `aam`, 3 songs | `rwc`, 2 songs |
| --- | --- | --- |
| Now: separated guitar and guitar-gaps | 0.46 | 0.25 |
| dettato on the separated guitar | 0.42 | 0.26 |
| dettato on the whole song, its guitar tracks | 0.30 | 0.17 |
| Only notes that both hear | 0.51 | 0.28 |

It finds nearly everything and invents a lot, knows no strings, and needs about 2 s for each second of music on 4 cores. As a filter it helped a little. Jon stopped it there. [MuScriptor](https://huggingface.co/MuScriptor/muscriptor-large) (weights CC BY-NC 4.0) was not tried. Large chat models such as MiniMax or Tencent's Hy take no sound at all.

**What only Jon can tell:** five songs they can play, from their own files, with a few words about tuning, chords, tempo, and the first bar that is wrong.

Left to do: check both licences again, tests, the 100 ms and the octave, and the numbers of `aam`. After that, find out where the errors come from (separation, other instruments heard as guitar, the note model, chords, beats) before changing anything. **Ship a change only if the held-out half gets clearly better and GuitarSet does not get worse.** A good measure and an honest report are enough. Leave `_snap` and `quantize_notes` alone, triplets change them. The data stays out of the repository.

## Triplets
**Branch `feat/triplets`.** It has the worker's half and a measure for rhythm. **It must not go to `main` like this:** the score writer still snaps to 15 ticks, and an eighth of a triplet has 320, so the app would show ties of 1/256 notes.

How it works: each beat asks how much likelier its notes are on thirds than on sixteenths, and the best path through the whole song weighs that against the price of a triplet and of changing. A beat without its first third counts as swing and stays straight.

| `--takes 60 --rhythm` | Before | Draft |
| --- | --- | --- |
| Notes written, F1 | 0.862 | 0.864 |
| Same string, worst tenth | 0.275 | 0.269 |
| **As in the app:** triplet beats found, players 00-02 | 0.408 | 0.540 |
| **As in the app:** triplet beats found, players 03-05 | 0.677 | 0.677 |
| **As in the app:** false triplet beats in straight songs, 00-02 and 03-05 | 0 and 0 | 0.6 % and 1.0 % |
| With the labelled beats: triplet beats found, players 03-05 | 0.677 | 0.824 |

The limits were chosen on players 00 to 02, so 03 to 05 are the honest half. **There, the app gains nothing yet, and false triplets appear.** With the right beats it does gain, so wrong beats are what holds it back. Several of the false ones come from a wrong tempo; `01_Rock1-130-A_solo` has 5 with the right one: look at it first.

Left to do, in this order:
1. **`packages/score`.** A quarter beat is in thirds when something in it starts or ends on a multiple of 160 that is not one of 120. Only such beats: cut at the quarter lines, and write everything in them, rests too, with `{tu 3}`. All other beats go through today's code. Prove that the alphaTex of the demo song stays the same byte for byte. alphaTab groups tuplets by itself, so test where groups start, not only the ticks. Put thirds into `test/random-song.ts`.
2. **The coach.** `notation.ts` writes 320 ticks as `1.33` and reads 319, which it refuses. Snap to the nearest multiple of 160 within 2 ticks, and tell the prompt how to write a triplet.
3. **The measure.** "Labels alone" covers 360 takes and the other columns 60, so they do not compare. False triplets are not counted in swing songs yet. A made-up case with known triplets, from the demo's synthesizer, is missing.
4. `docs/research/2026-12-26-triplets.md`, which `quantize.py` points to and which does not exist. Screenshots before and after.

Traps: do not decide by `tick % 240`, because half sixteenths (120) are allowed and stored. Do not change the demo song or its recordings. The schema needs no change.

## Hammer-ons, slides and bends
**Not started.** Needs the finished triplets, because both change how notes are put on the grid.
1. **By hand first:** set and remove a technique in the note editor (`note-editor.tsx`, `packages/score/src/edits.ts`, the edit schema, undo in `inverse.ts`). The schema and the alphaTex writer know techniques already, but the worker always writes `null` and nobody can set one. Offer only what is possible there: a hammer-on needs a lower note before it on the same string.
2. **Then found by the worker.** Jon's bar: about 80 % precision on recordings that were not used for choosing limits. What does not reach it stays by hand, and the report says so. GuitarSet has the pitch of every string over time (`pitch_contour`), which shows bends and slides. It has no labels for hammer-ons.

## Graphics cards from Intel and AMD
**Branch `feat/intel-amd-gpus`.** It has the extras `xpu` and `rocm` in `pyproject.toml` with their lock, and tests. **The code for the tests is missing, so `test_device.py` fails on purpose.** The lock resolves everywhere, and what `cpu` and `cuda` install is the same as before, down to the hashes.

What we know:
- **Intel:** torch 2.16.0 and torchaudio 2.11.1 as `xpu`, for Windows and Linux. The real build was installed once without a card: it says so and does not crash. PyTorch names Arc A and B cards, Core Ultra with Arc graphics and Data Center Max. Old UHD and Iris Xe graphics are not on the list and must not get this build.
- **AMD on Linux:** torch 2.16.0 for ROCm 10.2, from PyTorch's own index. Never installed by us. That index has no torchaudio that fits, so the lock takes the CPU one; nobody has tried the two together. An RX 6700 XT or 6600 is in no build.
- **AMD on Windows: leave it on the processor.** AMD's own build is for torch 2.15, and ours is pinned to 2.16.
- PyPI has tiny packages called `rocm` and `rocm-sdk-core` that are something else. Keep them pinned to PyTorch's index.

Left to do:
1. `models/device.py`: `xpu` and `rocm`. ROCm is called `cuda` inside PyTorch, and `torch.version.hip` tells them apart. Try one small calculation in a child process at the start, because a bad driver can end the whole program. If it fails: the processor, and one readable line.
2. `scripts/setup.ts`: find the card, NVIDIA first. On Windows ask PowerShell (`Get-CimInstance Win32_VideoController`), because `wmic` is gone. A Ryzen processor also shows a small AMD graphics unit: that is no reason for ROCm.
3. Compose files for `/dev/dri` and `/dev/kfd`. Use the number of the `render` group, not its name.
4. **A short test script for people with such a card:** each model on the card and on the processor, with seconds and whether the notes agree. No names or paths in its output.
5. `lv_chordia` calls `.cuda()` itself, so it stays on the processor with Intel.

Say "untested on a real card" everywhere until somebody has run it.

### Where to get a card for a test
Looked up on 2026-12-26, nothing tried. Student offers need somebody who still studies.

| Card | First choice | Good to know |
| --- | --- | --- |
| NVIDIA | [Kaggle](https://www.kaggle.com/docs/notebooks) | Free, about 30 hours a week, only for non-commercial use. [Modal](https://modal.com/pricing) gives US$30 a month and wants a payment method |
| Intel | [Intel AI PC Cloud](https://www.intel.com/content/www/us/en/developer/articles/guide/ai-pc-cloud-quick-user-guide.html) | Free, but only with an address of a company or university, and up to 48 hours to wait. Paid: [phoenixNAP](https://phoenixnap.com/bare-metal-cloud/pricing), about US$2.50 an hour |
| AMD | [Radeon Cloud](https://amd-aim.github.io/radeon-cloud-docs/guides/login/) | We could not confirm how much is free. [AMD's developer credit](https://www.amd.com/en/developer/resources/cloud-access/amd-developer-cloud.html) is US$100 for 30 days, and many were refused lately. Ask for it only once the test script is ready |

A rented container shows that the models run. It does not show that our Docker files hand the card over: that needs a whole machine.

## Test the whole app and polish it
**Not started, and best done last,** when the big branches are in. Three testers were stopped before they had confirmed a single problem, so there is no list. Go through:
- **Desktop:** every way to add a song, player, trainer, editing with undo, tuning, export, print, a second account, no network, reload in the middle.
- **Phone and accessibility:** 360 and 390 px, landscape, zoom of 200 %, keyboard only, contrast, screen reader names, light and dark.
- **Server:** each route with somebody else's account, broken and silent files, a restart during a job, backup and restore, 500 songs.
- The worker once with the real models on the demo's recordings.

## The demo
[Pull request 48](https://github.com/jondmarien/Plucksight/pull/48) is on `main` and has the link preview, a new home page and a tour. Do not build those again. Look only for what is missing: `robots.txt`, `sitemap.xml`, a canonical link, what a phone shows before the scripts have loaded (2.6 s of nothing on a slow one, measured before that pull request), keyboard and contrast. Then check the preview with a real post.
