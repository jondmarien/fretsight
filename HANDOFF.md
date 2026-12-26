# Handoff

Plucksight is a guitar practice app that people run themselves: **free to self-host, source on GitHub.** The web app, the demo and the ready-made Docker images are all on `main`. Jon has used it for real on their own Windows PC with an NVIDIA card.

**Read first:** [AGENTS.md](AGENTS.md) (the rules) · [design](docs/superpowers/specs/2026-12-24-fretsight-design.md) · [research and measurements](docs/research/2026-12-24-stack.md) · [speed](docs/research/2026-12-26-speed.md)

## Where things stand, 2026-12-26
No feature is half done on `main`. What is open is below.

**Check the link preview after deployment.**
The demo build now puts the description, Open Graph and X tags in the HTML and serves the README poster at `/plucksight.png`.
Check a real share of [plucksight.app](https://www.plucksight.app/) once the change is live. Social sites can keep the previous preview for a while.

### Open tasks
**Take one that nobody works on, and read its [notes](docs/superpowers/plans/2026-12-26-next-tasks.md) first.** They have what was found out, what is left and the traps. The drafts are unfinished and reviewed by nobody: go on from them, but trust nothing in them. Write here when you start or stop.

| Task | State | Where |
| --- | --- | --- |
| **Local models and other AI services** instead of an OpenAI key | Done, waits for Jon. Best tried once on a real PC with a graphics card | [50](https://github.com/jondmarien/Plucksight/pull/50) |
| Link preview, home page and tour of the demo | **On `main`** since 2026-12-26 | [48](https://github.com/jondmarien/Plucksight/pull/48) |
| **Accuracy with a full band. Take this one next,** decided by Jon on 2026-12-26 | Draft: a way to measure, and first results on real recordings: **chords are good, single notes are not** | `feat/full-band-accuracy` |
| Triplets | Draft: the worker's half. **Not fit for `main`**, the score writer cannot show them yet | `feat/triplets` |
| Hammer-ons, slides and bends | Not started, needs the triplets | |
| Graphics cards from Intel and AMD | Draft: packages and tests, no code | `feat/intel-amd-gpus` |
| Test the whole app and polish it | Not started, best after the others | |
| `ROADMAP.md`, and README and this file up to date | Not started, last | |

Local models, triplets and techniques all change the coach, so expect conflicts there.

**About an own AI** ([50](https://github.com/jondmarien/Plucksight/pull/50)), for whoever changes the coach:
- The client is in `apps/api/src/astra/endpoint`, the prompt and the rules for small models in `coach/own-ai.ts`. Nothing of it goes through the ledger.
- The key is sealed with the user and the address. Changing that text makes saved keys unreadable.
- Everything sent has to fit into `OWN_AI_TOKENS` (8,192). A longer prompt or notation means fewer bars, and a test says when it no longer fits.
- When the notation changes, as with triplets, change the `BEAT` pattern in `coach/own-ai.ts` too. When the example in `coach/prompt.ts` changes, change `EXAMPLE` in `own-ai-checks.ts`.
- Never tried: LM Studio, llama.cpp and vLLM themselves, a graphics card, models above 4B, Docker, Windows, macOS.
- `e2e/tests/practice.spec.ts:147` failed once on 2026-12-26 and passed every time since. Nobody knows why.

About the hosting of the demo: Vercel builds `main` with the preset **Other** and our `vercel.json`. **Do not take the "Services" setup that Vercel suggests,** and do not move the nameservers away from name.com: that would break the forwarding of `copyright@plucksight.app`.

**The first working release is [`v0.1.1`](https://github.com/jondmarien/Plucksight/releases/tag/v0.1.1).** Its images are public, and the install commands of the README were run with them on Linux with an Intel processor: the app started, and gave an invite code. `v0.1.0` has no images: its build failed on ARM, because `sphn` had to be compiled. CI has tested the images on ARM since [46](https://github.com/jondmarien/Plucksight/pull/46).

Then, only when Jon says so: title, artist, album and cover read from the tags of an uploaded file. Later ideas: a desktop app, an Android app that is installed by hand, and Demucs in the browser if separation is too slow.

## What was done on 2026-12-26
| Pull request | What |
| --- | --- |
| [33](https://github.com/jondmarien/Plucksight/pull/33) | Licence PolyForm Noncommercial, the rules in `AGENTS.md`, notices for everything we use, drafts in `docs/legal` |
| [34](https://github.com/jondmarien/Plucksight/pull/34) | Safer defaults: everybody's own OpenAI key only, no recordings to OpenAI, no public links, YouTube downloads and lyrics off |
| [36](https://github.com/jondmarien/Plucksight/pull/36) | The new names: Plucksight for the app, Plucky for the coach |
| [37](https://github.com/jondmarien/Plucksight/pull/37) | A promise about rights with each upload, kept with its date |
| [38](https://github.com/jondmarien/Plucksight/pull/38) | How OpenAI keys are kept, said in the app and the README: encrypted with AES-256-GCM, not hashed, and who could still read them |
| [39](https://github.com/jondmarien/Plucksight/pull/39) | `PUBLIC_SERVER`, off by default. Only with it is the promise asked |
| [41](https://github.com/jondmarien/Plucksight/pull/41) | Self-hosting only, in all texts |
| [42](https://github.com/jondmarien/Plucksight/pull/42) | The demo without a server |
| [43](https://github.com/jondmarien/Plucksight/pull/43) | Ready-made Docker images, the `setup` command and the release workflow |

The [streak](docs/superpowers/specs/2026-12-26-streak-design.md) and the practice tools ([29](https://github.com/jondmarien/Plucksight/pull/29)) are on `main` too.

**Parked, not merged:**
- [Pull request 40](https://github.com/jondmarien/Plucksight/pull/40), closed, branch `feat/droplet-setup`: a public server on a droplet with Caddy, a nightly backup, a guide, and a prompt for the agent that sets it up. Tested in Docker over https, never on a real droplet.
- Branch `feat/complaints-page`: an unfinished public page for copyright complaints.

**Dropped:** streaks with friends (Jon wants to approve that twice before anybody builds it, and never did), invite links for strangers, and accounts for a public server.

**Never tried:** the ARM images with the real models, the install commands in PowerShell, and the Tailscale guide.

## What the first real run proved (2026-12-24)
- Native Windows setup works from a clean clone, and it picked the CUDA build by itself.
- A 4-minute MP3 of a real song went from upload to finished tab in **32 s, including the model downloads**. Separation took about 5 s, which points to the GPU doing the work. Nothing in the log says which device was used.
- Playback, the moving cursor, the chord chart and the sections work.
- When YouTube refused the download, adding the file to the same song worked.
- **Astra was off** (no key), so all of this is the local models alone.

## Fixed since that run
1. **Let-ring labels** are hidden on the song page. The notes still ring, also in the Guitar Pro file.
2. **The chord diagram is whole.** The name takes the room the diagram leaves (`.now-name`), so no size has to be guessed per screen width.
3. **Short chords in the chart** keep at least 14 px type. A bar that is too full gets a second line.
4. **Chord names** have more room above the tab (`effectBandPaddingBottom`).
5. **The log** shows good requests only with `LOG_LEVEL=DEBUG`, names the graphics card, and has no false alarms. The invite command is right, and `yt-dlp` messages are readable: `-I` made Python ignore `PYTHONUTF8`.

## Known: YouTube refuses downloads
Checked on 2026-12-24 from Jon's home connection: every video is refused with "Sign in to confirm you're not a bot", not only this song. The newest `yt-dlp` (2026.12.12), IPv4 only, and the clients `ios_producer`, `tv_simply`, `android_vr` and `mweb` make no difference. The `yt-dlp` maintainers say that a PO token provider does not get past this check. The page asks for a file, and adding one works.

**Downloads are off by default since 2026-12-26** (`YTDLP_ENABLED`), for legal reasons. The sign-in below stays for self-hosters, as Jon decided on that day. It does nothing while downloads are off, and must never be used on a public server.

**Optional sign-in, asked for by Jon on 2026-12-24** after first deciding against it: `YTDLP_COOKIES_FROM_BROWSER=firefox`. Off by default, only after YouTube refused a normal try, never in Docker. It is for everybody on the server: Jon chose that over admin only. From Jon's connection YouTube refuses nearly every normal try, so expect nearly every link to use the account. Tested with a spare account. A sign-in is only readable once Firefox has saved it, so close Firefox after signing in. Keep these limits: Google can restrict the account, and `yt-dlp` reads every cookie of that Firefox profile.

## Lyrics
**Off by default since 2026-12-26** (`LYRICS_ENABLED`), because LRCLIB gives no licence for the words. From LRCLIB, looked up by the server (`apps/api/src/lyrics.ts`) only when someone turns them on, and never stored. Compared on 2026-12-24:
- **LRCLIB:** free, no key, synced by line. It has "backwoods", and its times are within 40 to 80 ms of the singing in Jon's recording.
- **Musixmatch:** synced lyrics need a paid plan, which does not allow caching.
- **For a public server** (looked up on 2026-12-26): LRCLIB's own [terms](https://lrclib.net/terms) leave the rights to whoever uses the words. Jon decided: lyrics are for people's own servers only.
- **Spotify:** no public lyrics API.
- **Spicy Lyrics:** its own server, reached with the access token of a signed-in Spotify app. Its code is AGPL, so none of it is used here.

LRCLIB asks for a `User-Agent` with a link to the project. Ours has only a general name, because Jon has not decided on that.

## To look into: is the tab right?
Jon likes the result but has not checked it note by note. Do these with Jon and the recording, not by guessing.
- **Tuning: settled.** Jon played "backwoods" both ways: standard tuning without a capo is right, and a half step down sounds wrong. Chordify hears the same chords (F#, A#m, D#m, B). So `starting_setup` in `apps/worker/src/fretsight_worker/music/suggest.py` was right to prefer standard, although a half step down scores higher (73.7 against 67.4). Do not loosen it: that also brings back unneeded capos, which were tuned from 38% down to 23% on GuitarSet.
- **Impossible jumps: fixed.** Faint octave overtones were read as notes and pulled the whole hand up the neck. See `_HIGH_UP` in `apps/worker/src/fretsight_worker/music/quantize.py`. The highest fret in "backwoods" went from 18 to 9, with 8 of 1161 notes removed.
- **Tempo.** 71 BPM. Chordify says 143, the same beat counted twice as fast. `ghost` has the same pattern at 77 BPM, so a rule that doubles one would likely double both. Left as it is.
- **A second song,** `ghost`, came out as drop D with capo 1, has no fret above 5, and Jon played along with it without trouble.
- **Sections.** The song is nearly all "Part A" with one line of "Part B".
- Then run the same song with Astra on and compare.

Any change to `music/` must be scored on GuitarSet before and after. Last result, 60 takes without Astra: notes F1 0.862, chord root 0.833, same string 0.619, standard without capo 0.733. The note model changed on 2026-12-25 from Basic Pitch to guitar-gaps ([why](docs/research/2026-12-24-stack.md)). Unneeded capos went up with it, from 14 to 16 of 60 takes. Astra has not been measured with the new model, and the songs in this list were made with the old one.

## Practice tools
- [Design](docs/superpowers/specs/2026-12-25-practice-tools-design.md). Loops, the last place and playing time are on the server, so they are in the backup.
- The trainer is in `player.ts`: a loop played to its end is one round. The speeds are pure, in `trainer.ts`.
- `PracticeSession` lives above the player, because new audio files mean a new player. It reads the place before the old one is destroyed.
- The [streak](docs/superpowers/specs/2026-12-26-streak-design.md) is worked out from `practice_time` each time, in `apps/api/src/practice/streak.ts`. Nothing of it is stored. Its numbers are in `packages/schema/src/practice.ts`.
- Not tried yet with a real guitar, on a real phone, or with a YouTube video. The share menu of a phone neither.

## Tuner
`apps/web/src/lib/tuner/`. The pitch comes from YIN, written here in about 25 lines: on 488 single notes of GuitarSet it was as close as the `pitchy` library, so there is no new dependency. GuitarTuna's own method is not public. It has only been tried with recordings and made-up tones, not yet with a real guitar in front of a microphone.

## Never tried yet
Apple GPUs, a real YouTube embed in the player, Firefox, Safari, real phones, Modal.

## Bigger things, for later
1. Desktop app with `bun build --compile`: [plan, task 8](docs/superpowers/plans/2026-12-24-web-mvp.md). Its own pull request, and only when Jon says so.
2. Triplets, techniques, a full band and graphics cards from AMD and Intel are in [Open tasks](#open-tasks) now.

## Releases
Make a release with a new tag, such as `v0.1.0`, on GitHub. Cloud sessions of agents may not, so Jon does it. `.github/workflows/release.yml` then builds both images for Intel and ARM and publishes them at `ghcr.io/jondmarien/plucksight` and `plucksight-worker`. People install them with the `setup` command (`apps/api/src/install.ts`), which copies `docker/compose.images.yaml`. A test keeps that file the same as `compose.yaml`.
- **The images have no `yt-dlp`.** It brings `mutagen`, which is under the GPL, and downloads are off anyway. ffmpeg stays, and the image says where its source code is.
- **These images are CPU only.** An NVIDIA card needs path 2 of the README (without Docker) or path 3 (images built with `DEVICE=cuda`). Docker on a Mac cannot use the Apple GPU at all.
- Both packages are public. GitHub does not let that be undone.

## The demo
`bun run build:demo` makes the same app without a server, for [plucksight.app](https://plucksight.app). `apps/web/src/demo/server.ts` answers in the browser what the API would, for one song, and forgets everything with the page. Nothing of it may end up in the normal build: `e2e/demo` checks that, and that the demo sends nothing to anybody.
- `vercel.json` has the build, the headers and the rewrites. `e2e/demo/serve.ts` reads the same file, so the tests run under the real Content-Security-Policy.
- The four recordings come from `apps/worker/scripts/demo_tracks.py`. Run it again when `fixtures/demo-song.json` changes.
- The home page plays the first four chords of Porch Light. The optional tour uses `#tour` on the demo song and controls the same player as the rest of the app.
- Keep only the finished videos (the full tour and both 15-second social cuts), animated WebP and 1200 × 630 PNG poster in `docs/assets/demo/`. Brag working folders stay local and ignored. The demo build copies only the PNG.
- What needs the worker or a key (another tuning, the coach, uploads) says that it only works in one's own copy.

## Working on Jon's PC
- **`data/`, `backups/` and `.env` are Jon's real account, songs and secrets.** Never delete, overwrite, print or commit them. Run `bun scripts/backup.ts` before anything that touches `data/`. Database changes need a migration that keeps the data.
- **Do not run `setup.ts --fixture` there.** It switches Jon's own app to the demo song. The browser tests start their own server on port 8799 with their own data, so they can run beside the real app.
- Checks, from the project folder. `make check` runs all but the last, and those of the worker too:

```bash
bun run typecheck
bun run lint:all
bun run fmt:check
bun run test:unit
bun run build
bun run test:e2e
```

- **CI does not run when only `.md` files change.** Run `bun run fmt:check` yourself then: a badly formatted text would fail the next pull request that changes code.
- The browser tests need Chromium once: `bun --bun playwright install chromium`, in `e2e`.
- Worker, in `apps/worker`: `uv sync --extra cuda --extra youtube --extra eval` once, then `uv run --no-sync pytest -q`, `uv run --no-sync ruff check .` and `uv run --no-sync ty check src`. Stop the app before syncing; Windows locks files that are in use.
- After changing `packages/schema`: `bun run gen:contracts`, and commit the result.
- GuitarSet, in `apps/worker`: `uv run --no-sync python -m fretsight_worker.evaluation <folder> --download --takes 60`. It downloads 700 MB. Keep the folder outside the repository.
- Every visual fix needs a screenshot before and after, looked at by the agent and shown to Jon.

## Known limits, accepted for now
- The audio limit (`MAX_AUDIO_MB_PER_USER`, 1 GB) is checked before new audio comes in, so songs already on their way can end up a little over it. The admin has no limit.
- The table `share` and the column `astra_settings.shared` are not used any more. The next migration can drop them.
- Prompt injection through song titles is limited, not solved. The worst case is bad advice or a proposal the player must still accept.
- In a native run the worker could read `.env` as the same user. Docker separates them.
- Large jumps between neighbouring beats are not refused in coach proposals.

## Decisions Jon made
- Non-commercial model weights are fine, because the app is free for good. Invite-only, self-hosted. **Windows is a must.**
- **Since 2026-12-26: always free, tabs always private.** The rules are in [AGENTS.md](AGENTS.md). Done on that day: YouTube downloads and lyrics off by default, no recordings to OpenAI, no shared OpenAI key, no public links.
- **Self-hosting only,** decided on 2026-12-26, after planning a public server for 100 people on that same day. A server costs about US$58 a month for an app that may never charge, and brings duties to strangers. Dropped with it: complaints page, email, deleting accounts, terms, [invite links](docs/superpowers/specs/2026-12-26-invite-links-design.md), limits on songs, and [streaks with friends](docs/superpowers/specs/2026-12-26-friend-streaks-design.md). The own streak stays. Close friends can come in over Tailscale: see the questions in the README.
- **Demucs stays,** on the computer of the person who runs the app. No Modal, Colab or DeFormer: [why](docs/research/2026-12-26-rented-gpu.md).
- **The public address is `copyright@plucksight.app`.** It forwards to Jon.
- **The app is called Plucksight** since 2026-12-26, before that Fretsight. The old name stays wherever people's data hangs on it: `fretsight.db`, the Compose project and with it the Docker volume, the cookie, the settings in the browser, and the text in `key-vault.ts`, without which no saved OpenAI key can be opened. The packages `@fretsight/*` and `fretsight_worker` can be renamed later, when no other pull request is open.
- **The coach is called Plucky** since 2026-12-26, before that Wren and Astra. GPT-6.3 Astra (song check) and GPT-6.2 Sol (coach) are only the models behind it, chosen in [a test](docs/research/2026-12-25-models.md), and are named where people add a key. In the code and the database it is still `astra`: renaming those would lose settings and gain players nothing.
- **The coach launches with everybody's own API key,** decided on 2026-12-26. Later may come [Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart), which uses a person's own plan instead of a key. Apps that run at the user's own place need no approval for it, but the sign-in may only be stored there, and only the owner may use it.
- **Everybody sets their own AI service in their own Settings,** decided on 2026-12-26: OpenAI with a key, or the address of a local model or another service that speaks the same language. No setting for the whole server, no switch for sharing. Addresses at home are fine. Only `PUBLIC_SERVER=true` turns it off. The song check is off by default there, because none of three small models gave a usable answer. It is in [50](https://github.com/jondmarien/Plucksight/pull/50).
- Astra is central. **Only the API holds keys.** Everybody adds their own in Settings, the admin too. The server has none: an `OPENAI_API_KEY` that is left in `.env` does nothing.
- **OpenAI never gets a recording.** For one day it did ([test](docs/research/2026-12-25-audio.md)): a small gain on chords for about 6 cents a song. Jon decided against it on 2026-12-26, and the code for it is gone.
- README in the style of `ai-ugc-pipeline`, `cert-study`, `orca-discord-presence`. No em-dashes.

## Money
About **$4.95 of a hard $5** OpenAI limit is spent on tests ([$1.73](docs/research/astra-experiment), [$2.67](docs/research/model-test-2026-12-25), [$0.55](docs/research/2026-12-25-audio.md)). Another test needs a higher limit first. What the app itself spent comes on top. The key was a secret of the cloud environment, so a local copy has none: Jon adds one in the app's Settings. Agents never ask for it, read it or call OpenAI themselves.

## If the work moves back to a cloud session
- Bun must be 1.5.0; the image may ship 1.4.5. Before `uv`: `export UV_SYSTEM_CERTS=1; unset UV_NATIVE_TLS`.
- ML packages: `uv sync --extra cpu --extra youtube --extra eval` in `apps/worker`.
- There the OpenAI key is added to every request to `api.openai.com`: tell agents never to call it.
