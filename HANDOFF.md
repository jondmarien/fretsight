# Handoff

The web MVP is merged and its CI is green on Windows and Linux. Jon has run it on their own Windows PC with an NVIDIA card and is happy with it. **The next job is fixing and testing what that first run showed. The desktop app comes later; do not start it.**

**Read first:** [design](docs/superpowers/specs/2026-12-24-fretsight-design.md) · [research and measurements](docs/research/2026-12-24-stack.md)

Work on the branch `fix/first-run`. It already has a draft pull request.

## What the first real run proved
- Native Windows setup works from a clean clone, and it picked the CUDA build by itself.
- A 4-minute MP3 of a real song went from upload to finished tab in **32 s, including the model downloads**. Separation took about 5 s, which points to the GPU doing the work. Nothing in the log says which device was used.
- Playback, the moving cursor, the chord chart and the sections work.
- When YouTube refused the download, adding the file to the same song worked.
- **Astra was off** (no key), so all of this is the local models alone.

## To fix
The cause is marked as *known* (seen in the code or log) or *guess* (check it first).

### 1. "LetRing" labels print over each other (marked in red by Jon)
- *Known:* `packages/score/src/alphatex.ts` writes `lr` on every note with `letRing`, and alphaTab draws one label for each separate run of such beats. In a picked song that is several per bar. They also collide with chord names.
- Suggested: hide `NotationElement.EffectLetRing` in `settingsFor` in `apps/web/src/lib/score/score-view.ts`, beside `EffectDynamics`. Keep `lr` in the alphaTex, so the exported Guitar Pro file and the sound do not change. Check the share page too.

### 2. The current chord's diagram is cut off
- *Known:* with `A#m` the diagram runs past the right edge of the orange card and loses its last string.
- *Guess:* the name is sized from `symbolWidth()` (`apps/web/src/lib/chords.ts`), which underestimates names with a sharp, and `--beside` in `apps/web/src/styles/workspace.css` leaves no room for the 1rem gap.
- Test long names as well: `F#/A#`, `C#m7b5`, at several window widths and browser zoom levels.

### 3. Two chords in one bar are unreadable in the chart
- *Known:* a short second chord (`C#`, `A#m`) shrinks to a few pixels, because `.chart-chord` divides the bar by beats and the name scales down to fit.
- Give a chord a minimum width and a minimum font size.

### 4. Chord names touch what is above and below them in the score
- `B` overlaps the label under it. Fix 1 may solve this. If not, look at alphaTab's effect band padding.

### 5. YouTube: "Sign in to confirm you're not a bot"
- *Known:* YouTube refused `yt-dlp`. The job failed cleanly as `youtube_blocked`. `apps/worker/src/fretsight_worker/youtube.py` switches cookies off on purpose.
- First check whether a newer `yt-dlp` or another current workaround helps; look it up, because this changes every few weeks.
- Signing in with browser cookies is the usual answer, but it can get the Google account restricted and it hands a login to the program that opens untrusted data. If it is added: off by default, set by the server's owner in `.env`, never per user, never logged, and explained in the README. **Ask Jon before building it.**
- Whatever happens, the message must make "add the audio file" the obvious next step.

### 6. Small things in the log
- `apps/api/src/main.ts` says to run `bun src/cli.ts invite`. From the project folder that is `bun scripts/invite.ts`.
- Idle workers write two `lease` lines every 20 s, and every poll and static file is logged. Move successful ones to debug (`requestLog` in `apps/api/src/security.ts`).
- The worker should log the device it uses once, for example `cuda (GPU name)`.
- `yt-dlp` errors show a broken character on Windows (`you�re`). `process.py` decodes UTF-8, so `yt-dlp` probably writes the Windows code page; try `--encoding utf-8`.
- Hide the `pydub` SyntaxWarnings and `basic-pitch`'s notes about missing CoreML, TFLite and TensorFlow. They look like errors and are not.

## To look into: is the tab right?
Jon likes the result but has not checked it note by note. Do these with Jon and the recording, not by guessing.
- **Tuning.** The song came out as F# major, standard tuning, no capo, with F#, A#m, D#m and B. A half step down, the same song is G, Bm, Em and C, which is a far more common way to play it. `starting_setup` in `apps/worker/src/fretsight_worker/music/suggest.py` prefers standard unless another setup is clearly easier (`_CLEARLY_EASIER`). Ask Jon how the song is really played before changing it. Loosening it brings back unneeded capos: it was tuned from 38% down to 23% on GuitarSet.
- **Impossible jumps.** Bar 22 goes from fret 8 to 16 and 18 and back within a beat, and bars 34 and 35 jump to frets 9 to 13. *Guess:* wrong octaves, or another instrument left in the separated guitar.
- **Tempo.** 71 BPM with constant sixteenths may be half the real tempo.
- **Sections.** The song is nearly all "Part A" with one line of "Part B".
- Then run the same song with Astra on and compare.

Any change to `music/` must be scored on GuitarSet before and after. Last result, 60 takes without Astra: notes F1 0.804, chord root 0.833, same string 0.537, standard without capo 0.767.

## Never tried yet
Apple GPUs, a real YouTube embed in the player, Firefox, Safari, real phones, Modal. When the fixes are in, update "Status & roadmap" in the README: an NVIDIA GPU on Windows has now been used.

## After this
1. Desktop app with `bun build --compile`: [plan, task 8](docs/superpowers/plans/2026-12-24-web-mvp.md). Its own pull request, and only when Jon says so.
2. Accuracy with a full band, which needs another data set.
3. Triplets, then hammer-ons, slides and bends.

## Working on Jon's PC
- **`data/` and `.env` are Jon's real account, songs and secrets.** Never delete, overwrite, print or commit them. Database changes need a migration that keeps the data.
- **Do not run `setup.ts --fixture` there.** It switches Jon's own app to the demo song. The browser tests start their own server on port 8799 with their own data, so they can run beside the real app.
- Checks, from the project folder:

```bash
bun run typecheck
bun run lint:all
bun run fmt:check
bun run test:unit
bun run build
bun run test:e2e
```

- The browser tests need Chromium once: `bun --bun playwright install chromium`, in `e2e`.
- Worker, in `apps/worker`: `uv sync --extra cuda --extra youtube --extra eval` once, then `uv run --no-sync pytest -q`, `uv run --no-sync ruff check .` and `uv run --no-sync ty check src`. Stop the app before syncing; Windows locks files that are in use.
- After changing `packages/schema`: `bun run gen:contracts`, and commit the result.
- GuitarSet, in `apps/worker`: `uv run --no-sync python -m fretsight_worker.evaluation <folder> --download --takes 60`. It downloads 700 MB. Keep the folder outside the repository.
- Every visual fix needs a screenshot before and after, looked at by the agent and shown to Jon.

## Known limits, accepted for now
- No disk quota per user, and one allowed user can use up the shared Astra budget.
- Prompt injection through song titles is limited, not solved. The worst case is bad advice or a proposal the player must still accept.
- In a native run the worker could read `.env` as the same user. Docker separates them.
- Large jumps between neighbouring beats are not refused in coach proposals.

## Decisions Jon made
- yt-dlp on by default. Non-commercial model weights are fine. Invite-only, self-hosted. **Windows is a must.**
- Astra is central. **Only the API holds keys.** Users add their own; the server's key serves only the admin and people the admin allows.
- README in the style of `ai-ugc-pipeline`, `cert-study`, `orca-discord-presence`. No em-dashes.

## Money
About **$1.73 of a hard $5** OpenAI limit is spent ([details](docs/research/astra-experiment)). The key was a secret of the cloud environment, so a local copy has none: Jon adds one in the app's Settings. Agents never ask for it, read it or call OpenAI themselves.

## If the work moves back to a cloud session
- Bun must be 1.5.0; the image may ship 1.4.5. Before `uv`: `export UV_SYSTEM_CERTS=1; unset UV_NATIVE_TLS`.
- ML packages: `uv sync --extra cpu --extra youtube --extra eval` in `apps/worker`.
- There the OpenAI key is added to every request to `api.openai.com`: tell agents never to call it.
