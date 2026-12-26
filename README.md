<div align="center">

# 🎸 Plucksight

### Hear a song. *See how to play it.*

<a href="https://www.plucksight.app/"><img alt="Follow Porch Light in guitar tab, slow down the G to D change and play along with the guitar muted. See alternate shapes, the tuner, capo choices and Plucky’s easier chorus." src="docs/assets/demo/plucksight.webp" width="880" /></a>

**[Try the interactive demo](https://www.plucksight.app/)** · [Download the video with sound](docs/assets/demo/plucksight.mp4?raw=true) (46 seconds)

The demo has one song, **Porch Light**, with no accounts or uploads. Take the guided tour or jump straight into the player. At 0:36 in the video, listen for the same bar twice, first as written and then with Plucky’s easier picking pattern.

**Free to self-host, source on GitHub.** Run Plucksight on your own computer to turn a file or mic recording into chords, strumming and fingerpicking tabs. It suggests a tuning and capo and plays along in time. With an AI model on your own computer or an OpenAI key, you can ask the built-in coach about a part. It runs on a normal CPU.

[![CI](https://github.com/jondmarien/fretsight/actions/workflows/ci.yml/badge.svg)](https://github.com/jondmarien/fretsight/actions/workflows/ci.yml)
[![Runtime: Bun 1.5](https://img.shields.io/badge/runtime-Bun_1.5-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![Python 3.12](https://img.shields.io/badge/worker-Python_3.12-3776ab?logo=python&logoColor=white)](https://www.python.org)
[![React 19](https://img.shields.io/badge/UI-React_19-61dafb?logo=react&logoColor=black)](https://react.dev)
[![Hono 5](https://img.shields.io/badge/API-Hono_5-e36002?logo=hono&logoColor=white)](https://hono.dev)
[![alphaTab](https://img.shields.io/badge/tabs-alphaTab_1.9-4a5568)](https://alphatab.net)
[![Platforms](https://img.shields.io/badge/runs_on-Windows_%C2%B7_Linux_%C2%B7_Apple_Silicon-2b6cb0)](#-quick-start)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm_Noncommercial-yellow.svg)](LICENSE)

[Quick Start](#-quick-start) · [Screenshots](#-screenshots) · [How It Works](#-how-it-works) · [The Repo](#-whats-in-this-repo) · [Song Anatomy](#-anatomy-of-a-song) · [Plucky](#-plucky-the-musician-in-the-room) · [Models](#%EF%B8%8F-hardware--models) · [Lyrics](#-lyrics) · [Tuner](#-tuner) · [Backups](#-backups) · [Free & Fair](#-free-private-and-fair) · [The Rules](#-non-negotiables) · [FAQ](#-faq--troubleshooting) · [Status](#-status--roadmap)

</div>

---

## 💡 What is this?

Plucksight is a practice tool for guitarists, built for one person plus friends and family. You bring a song, and it gives you one screen with everything you need to play it:

- 🎼 **Chords and tabs together.** The chord before, the current one and the next one, a chord grid that follows the music, and a tab in three versions: the original transcription, a simpler fingerpicking part, and a strumming part.
- 🤚 **Chords your hand likes.** Show the finger placement of every chord in the song. If one is too hard, pick another shape of the same chord. It is marked as yours, and the song stays as it is.
- 🎤 **Lyrics in time,** if you [switch them on](#-lyrics). The words stand between the lines of the tab, each line under the beat it is sung on, and the word being sung is marked.
- 🎧 **Real play-along.** Switch between the original, the version without vocals, and the version without guitar, without losing your place. Slow it down, or type the tempo you want: the page always shows what you hear and how far it is from the song, like `72 BPM (−24)`. Loop a section, set the volume, add a count-in or a metronome.
- 🔁 **Practice that remembers.** Save the bars you work on, let the loop speed itself up, open the song where you stopped, and see which days you played. Keep a streak that survives a day off, and share it as a picture.
- 🎚️ **Any six-string tuning.** Standard, Drop D, DADGAD, open tunings, or your own. Change the tuning or capo and the tab is fingered again to fit. The built-in tuner gets your guitar there.
- 💬 **A coach that rewrites the tab for you.** Say "make this easier" or "turn these bars into Travis picking". It writes new notes into the tab, shows and plays them as a preview, and you keep them or not.
- ✏️ **Everything is editable.** Fix a chord, move a note to another string, nudge the sync. Print it, or save it as a Guitar Pro file.

> **Treat the tab as a strong first draft, not the truth.** Even when every note is known, published methods pick the same string and fret as the real player only [58 to 72% of the time](https://arxiv.org/abs/2506.14223). That is why the editor and the simplified versions matter as much as the transcription.

## 📋 Table of contents

- [Screenshots](#-screenshots)
- [How it works](#-how-it-works)
- [Quick start](#-quick-start)
- [What's in this repo](#-whats-in-this-repo)
- [Anatomy of a song](#-anatomy-of-a-song)
- [Plucky, the musician in the room](#-plucky-the-musician-in-the-room)
- [How accurate is it?](#-how-accurate-is-it)
- [Hardware & models](#%EF%B8%8F-hardware--models)
- [Lyrics](#-lyrics)
- [Finger placements and other shapes](#-finger-placements-and-other-shapes)
- [YouTube links](#-youtube-links)
- [Practising](#-practising)
- [Tuner](#-tuner)
- [Backups](#-backups)
- [Free, private and fair](#-free-private-and-fair)
- [Non-negotiables](#-non-negotiables)
- [FAQ / troubleshooting](#-faq--troubleshooting)
- [Status & roadmap](#-status--roadmap)
- [Docs](#-docs)

## 📸 Screenshots

The song is the built-in demo. The coach's answer is one that Plucky really gave, shown again in the current version.

<p align="center">
  <img alt="The coach's easier chorus shown as a preview in the tab, with Before, After, Hear it, Discard and Accept" src="docs/readme/preview.png" width="820" />
</p>

<p align="center">
  <img alt="Tuning suggestions with chord shapes and reasons" src="docs/readme/tuning.png" width="48%" />
  <img alt="Playing in the dark theme" src="docs/readme/playing-dark.png" width="48%" />
</p>

<p align="center">
  <img alt="Other shapes for a G chord, with the one of the song on top and the chosen one marked" src="docs/readme/shapes.png" width="48%" />
  <img alt="The tuner hears an A string that is 22 cents too low" src="docs/readme/tuner.png" width="48%" />
</p>

<p align="center">
  <img alt="The player on a phone" src="docs/readme/phone.png" width="280" />
</p>

## 🔭 How it works

The API owns the accounts, the database and the files. A separate Python worker asks it for jobs, does the listening, and sends back one JSON document per song. The browser draws that document with alphaTab.

```mermaid
flowchart TB
    IN(["🎵 YouTube link · audio file · video file · mic"])
    API["🌐 API: Bun + Hono<br/>accounts · jobs · songs"]
    DB[("🗄️ SQLite + media on disk<br/>audio deleted after 7 days<br/>unless the admin keeps it")]
    subgraph WORKER["🐍 Python worker: CPU, CUDA or Metal"]
        direction TB
        SEP["Separate<br/><i>Demucs</i>"] --> BEAT["Beats and bars<br/><i>Beat This!</i>"]
        BEAT --> CHORD["Chords<br/><i>lv-chordia</i>"]
        CHORD --> NOTE["Notes<br/><i>guitar-gaps</i>"]
        NOTE --> FRET["Strings, frets, tuning and capo<br/><i>our own search</i>"]
        FRET --> ARR["Original + simplified versions"]
    end
    SONG[("📄 Song JSON<br/><b>single source of truth</b>")]
    ASTRA["🧠 Plucky, optional, on OpenAI or your own AI<br/>checks the chords · coaches you<br/><i>reads notes and chords, never hears the recording</i>"]
    WEB["🎸 Web app: React + alphaTab<br/>play along · edit · practise"]
    IN --> API
    API <--> DB
    API -- "worker asks for a job" --> WORKER
    WORKER --> SONG --> API
    API <-. "your key or your own AI" .-> ASTRA
    API --> WEB
```

The same picture in plain ASCII:

```
  YouTube link / audio / video / mic
                 │
                 ▼
        ┌──── API (Bun) ────┐ ◄──────► SQLite + media (audio expires)
        │                   │ ◄- - - -► OpenAI or your own AI (optional)
        │   jobs over HTTP  │
        ▼                   │
  ┌── worker (Python) ─────────────────────────────────────────────┐
  │ separate ► beats ► chords ► notes ► strings + frets ► arrange  │
  └───────────────────────────┬────────────────────────────────────┘
                              ▼
                 song JSON (source of truth)
                              │
                              ▼
                web app: play, edit, practise
```

The worker only needs an address and a token. It can sit on the same PC, or on a different machine with a better GPU.

## 🚀 Quick start

### Path 1: Docker, the quickest (CPU only)

> [!IMPORTANT]
> **This path never uses a graphics card,** even when you have one. For a GPU, take [path 2](#path-2-without-docker-gpu-accelerated).

You need [Docker](https://docs.docker.com/get-started/get-docker/), and nothing else. The same commands work on Windows (in PowerShell), Linux and Mac:

```bash
mkdir plucksight
cd plucksight
docker run --rm --user root -v "${PWD}:/out" ghcr.io/jondmarien/plucksight plucksight setup /out
docker compose up -d
docker compose exec app plucksight invite
```

The third line writes two files into the folder: `compose.yaml`, and `.env` with new secrets. The last one prints a one-time invite code. Open <http://localhost:8787> and sign up with it. The first account is the admin and can invite others from the app.

- **It downloads about 1.3 GB,** because of PyTorch, and the models with the first song.
- **Update:** `docker compose pull`, then `docker compose up -d`. Make a [backup](#-backups) first.
- **Settings** go into `.env`. [This file](.env.example) has all of them.
- **Did you build the images yourself before?** This starts a new, empty Plucksight beside the old one. To take your songs along, stop the old one with `docker compose down`, copy its `.env` into the new folder before the third line, and add `COMPOSE_PROJECT_NAME=fretsight` to it.
- **YouTube downloads are not in these images,** even when they are switched on. Paths 2 and 3 have them.

### Path 2: without Docker (GPU-accelerated)

This path uses your graphics card by itself: NVIDIA (CUDA) on Windows and Linux, or Apple Silicon (Metal) on a Mac. Without one of these it runs on the processor, like path 1. Metal has not been tried on a real Mac yet.

You need [Bun 1.5](https://bun.sh), [uv](https://docs.astral.sh/uv/) and [ffmpeg](https://ffmpeg.org). On Windows:

```powershell
winget install --id Oven-sh.Bun -e
winget install --id astral-sh.uv -e
winget install --id Gyan.FFmpeg -e
```

The same commands work on Windows, Linux and Apple Silicon:

```bash
git clone https://github.com/jondmarien/Plucksight
cd Plucksight
bun scripts/setup.ts     # installs everything, writes .env with new secrets
bun scripts/invite.ts    # prints a one-time invite code for your account
bun scripts/start.ts     # starts the app on http://localhost:8787
```

Setup picks the NVIDIA build when it finds a driver, and the CPU build otherwise. Force one with `--cuda` or `--cpu`. The first song also downloads the models, once.

### Path 3: build the Docker images yourself

In a clone of this repository, copy the settings file and put a different random value, at least 32 characters long, in each of the three secrets (`openssl rand -hex 32` makes one):

```bash
cp .env.example .env
```

```bash
docker compose up --build -d
```

```bash
docker compose exec app plucksight invite
```

For an NVIDIA GPU, set `DEVICE=cuda` in `.env` and use `docker compose -f compose.yaml -f compose.gpu.yaml` instead.

### Path 4: work on the code

```bash
bun scripts/setup.ts --fixture     # no ML downloads
bun run dev                        # hot reload
```

Fixture mode swaps the models for a fast fake that still produces a song, tabs and audio. The whole app runs in seconds, which is also how the browser tests work.

### Short commands with make

Every command here also has a short name, such as `make start`, `make backup` or `make check`. Run `make` on its own for the whole list. It is optional: without it, `bun scripts/help.ts` prints the same list, and [the Makefile](Makefile) shows what each one runs.

Linux and macOS usually have `make`. On Windows, install it once and open a new terminal:

```powershell
winget install --id ezwinports.make -e
```

## 📁 What's in this repo

| Path | What it is |
| --- | --- |
| [`apps/web`](apps/web) | The React app: player, tabs, editor |
| [`apps/api`](apps/api) | Bun and Hono server: accounts, uploads, jobs, sharing |
| [`apps/worker`](apps/worker) | Python worker: the whole audio pipeline |
| [`packages/schema`](packages/schema) | The song format and API contracts. The Python models are generated from it |
| [`packages/score`](packages/score) | Turns a song into alphaTex, applies edits, finds chord shapes |
| [`e2e`](e2e) | Playwright browser tests |
| [`fixtures`](fixtures) | A small demo song that every test suite shares |
| [`docs`](docs) | Design, plan and research |

## 🧬 Anatomy of a song

Every song is one JSON document, checked by the same schema in TypeScript and Python:

| Part | What it holds |
| --- | --- |
| `bars`, `syncPoints` | Where each bar and beat falls in the recording |
| `chords` | Timed chords, each with a playable shape |
| `tuning`, `capo`, `suggestions` | What the tab uses now, and a few alternatives with reasons |
| `arrangements` | `original`, `simple-picking` and `simple-strumming` |
| `sections`, `key`, `tempoBpm` | Structure and overview |
| `provenance` | Which model produced what, and any warnings |

alphaTex, the format alphaTab reads, is always generated from this document and never edited by hand. A future Android app can use the same document and the same API.

## 🧠 Plucky, the musician in the room

Plucky is the coach in Plucksight. It needs an AI to think with, and everybody chooses their own in Settings: OpenAI with a key of their own, or [your own AI](#your-own-ai-instead-of-openai), such as a model on your computer. It does two jobs:

1. **It checks every song.** It reads what our models heard in the recording, and fixes chords, removes notes that were not played, and names sections. (GPT-6.3 Astra)
2. **It coaches you.** "Make the chorus easier to play." "Turn these bars into Travis picking." "Why does this chord work here?" (GPT-6.2 Sol)

**The AI you chose gets the title, the artist, the notes and chords our models heard, and your questions. Never the recording.** Letting it listen as well [helped a little](docs/research/2026-12-25-audio.md) in our test, 98.0% of chord roots instead of 96.6%, but not enough to send your music to another company.

**With OpenAI, everybody uses a key of their own.** Add it in Settings and choose a monthly limit. It pays for your songs and questions and for nobody else's. The server has no key to share, not even for its admin. Without a key or an AI of your own Plucky is off, and everything else still works.

A coach answer costs about 1 cent, or up to about 6 when it writes many bars anew, and a 4-minute song about 20 cents (estimated from shorter ones).

Each job has the model that did it best for its price in [our test](docs/research/2026-12-25-models.md).

**It sticks to music.** Ask it for a Python script and it says no, whoever's key pays. An AI can still be talked round now and then, so the monthly caps are what really protects your money.

### Your own AI instead of OpenAI
Any server with an OpenAI-compatible API works: Ollama, LM Studio, llama.cpp, vLLM, or a service on the internet. On your own computer nothing leaves your network, and it costs nothing. We have only tried Ollama.

With [Ollama](https://ollama.com):

1. Get a model: `ollama pull qwen3.5:4b`. It takes about 4 GB of memory.
2. Give it room for 8,192 tokens. In the settings of the Ollama app, move **Context length** to 8k. Without the app, start it with `OLLAMA_CONTEXT_LENGTH=8192`.
3. In Settings of Plucksight, choose **Your own AI**, then **Ollama**. Press **Test connection**, choose the model and save.

**Plucksight in Docker, or on another computer?** Write `http://host.docker.internal:11434/v1` for the computer that runs Docker, or the name of the other one. Ollama then has to listen to others: **Expose Ollama to the network** in its app, or `OLLAMA_HOST=0.0.0.0`, and the firewall has to allow it. If you installed Plucksight before this existed, add this line under `app:` in your `compose.yaml`:

```yaml
extra_hosts: ["host.docker.internal:host-gateway"]
```

**What to expect.** Small models explain well enough and fix a chord name, but they are weak at rewriting music: in [our test](docs/research/2026-12-26-local-models.md) the best of three did what was asked in 2 of 5 changes. Without a graphics card an answer took from a few seconds to over three minutes. Look at every preview before you keep it. Bigger models should do better, which we have not tried. The check of new songs is off with your own AI, because no small model gave a usable answer.

### How your OpenAI key is kept

- **Encrypted, with AES-256-GCM.** Each key is tied to its account, so a copy in another account does not open.
- **The secret is somewhere else.** It is `SECRETS_KEY` in `.env`, not in the database and not in a backup. Whoever steals only those cannot read a key.
- **Never shown again.** Settings show the last four characters, and the browser never gets the rest back. The admin does not see it in the app either.
- **Never in a log,** and only sent to OpenAI. With Docker, the part of the app that opens uploaded files cannot reach it.
- **Deleted when you say so.** A backup made before that still has the encrypted copy, until that backup is deleted.

**What we do not promise: that the server never sees it.** Your password is hashed, which nobody can turn back. A key cannot be hashed, because OpenAI wants the real one with every question. So the server opens it for that moment, and whoever runs the server, or breaks into all of it, could read it. Use a separate key with a low monthly limit at OpenAI, and only on a server whose owner you trust. The code is in [`key-vault.ts`](apps/api/src/astra/key-vault.ts).

### The coach edits the tab, not just the chat

Most assistants tell you how a part could be easier. This one writes it:

1. **Ask in your own words,** about the whole song, a section or a few bars. "Make Part A easier to play."
2. **It writes new notes for those bars.** For example, it moves a part to the first four frets with more open strings and fewer notes at once, and keeps the chords and the main melody. It also says what it changed and how to practise it.
3. **The server checks the new notes** before you see them. A part that one hand cannot play is refused.
4. **Preview in the tab** shows them on the page, with **Before**, **After** and **Hear it**. Nothing is saved yet.
5. **Accept or discard.** Accepted notes are part of your tab like any others: edit them, undo them, export them.

## 🎯 How accurate is it?

Measured on real recordings from [GuitarSet](https://zenodo.org/records/3371780), one acoustic guitar at a time. Chords are scored on the accompaniment recordings only: 30 without Plucky, 15 with it. Songs with a full band are harder. In a made-up band, our recordings mixed with real drums, bass and vocals, the notes score about 0.80.

| What | Without Plucky, 60 recordings | With Plucky, 22 of them |
| --- | --- | --- |
| Right chord root | 83% | 84% (83% without, on the same ones) |
| Major or minor right | 89% | 92% (91% without) |
| Notes: pitch and timing (F1) | 0.86 | 0.85 (0.84 without) |
| Same string as the player, for the right notes | 62% | not compared |

- **Plucky adds little to these.** It helped more with our earlier note model: 93% of chord roots instead of 87%, on other recordings. What this table does not show is that it also names the sections and gives you tips.
- **The string is a choice, not a mistake.** We prefer open positions. The players often sat around frets 6 to 10, so the same notes land elsewhere.
- **Capos are guesses.** None of these recordings used one, and Plucksight still started 27% of them with a capo or another tuning, mostly in keys like Eb. One click changes it.

You can repeat this yourself: see [the research notes](docs/research/2026-12-24-stack.md).

## 🖥️ Hardware & models

A 4-minute song takes about **1.5 minutes on 4 cores of a recent Xeon** (measured), and should take a little over 2 on an ordinary 4-core PC (extrapolated). About half of that is separating the guitar, and up to 35 seconds go into finding the notes. If that is too long, put `NOTE_TRANSCRIBER=basic_pitch` in `.env`: it takes 5 seconds, but gets fewer notes right. To time your own computer, run `uv run --no-sync python scripts/benchmark.py song.mp3` in `apps/worker`. With an NVIDIA RTX 3070 Ti, a real 4-minute song went from YouTube link to finished tab in 24 to 27 seconds, measured before the present note model.

| Stage | Default | Weights licence | Alternatives |
| --- | --- | --- | --- |
| Separation | Demucs `htdemucs_6s` | Unclear, probably non-commercial | Modal GPU, or none |
| Beats | Beat This! | MIT | librosa |
| Chords | lv-chordia | MIT | chroma templates |
| Notes | [guitar-gaps](https://huggingface.co/xavriley/midi-transcription-models), trained on guitar | MIT, but trained on [data for non-commercial research](https://aim-qmul.github.io/GAPS) | Basic Pitch |
| Strings and frets | Our own search | [Ours](LICENSE) | |

> [!WARNING]
> **The default separation model probably is not free for commercial use,** and neither is this app. The model's author says the licence is ["not clear"](https://github.com/adefossez/demucs#license) and likely non-commercial. Weights are downloaded when you run the app and are never part of this repo. That is one reason why this app is free and stays free.

When is a CPU not enough? When several people queue songs at once, or you want a heavier model. [The research notes](docs/research/2026-12-24-stack.md) compare Modal, RunPod, Cloud Run and others, at roughly 2 cents a song.

## 🎤 Lyrics

**Off unless you switch them on.** LRCLIB gives no licence for the words it collects, and most of them belong to somebody. Set `LYRICS_ENABLED=true` in `.env` to have them on your own server, and leave them off on one that is open to the public.

Then press **Lyrics** above the tab to see the words between the lines of music, each line under the beat it is sung on. They come from [LRCLIB](https://lrclib.net), a free collection that people write together, so not every song is there.

- **Word by word.** The word being sung is marked. LRCLIB calls some songs "Word Synced", and for those it knows the time of every word. For the others it only knows when a line starts, and the words within it are an estimate.
- **Nothing is asked until you press the button.** Then your server sends LRCLIB the title, the artist and the name of the YouTube channel. Your browser does not talk to it.
- **Words that fit come first.** The recording must have the same length, within two seconds, and the same artist. Without an artist, there must be only one song like it.
- **Otherwise, another version by the same artist.** A line above the tab then says so. The words are right, but their timing is stretched to your recording and can be 5 to 15 seconds off.
- **If nothing is found,** a line above the tab says that too. Check the title and artist under **Edit**. The server log says what each search came to.
- **Not stored.** They are looked up again each time.

## 🤚 Finger placements and other shapes

- **Finger placements,** above the chord grid, draws the diagram under every chord. On a phone, open **Chords** first.
- **Other shapes** lists more ways to hold each chord of the song, from the nut up the neck. The shape of the song always comes first, and the others are labelled as not in the song.
- A shape you choose is marked **Your shape** and counts for that chord in the whole song, in this browser. The tab and the sound keep the notes of the song.

## 📺 YouTube links

Paste a link, and the song page shows the video while you play. The app cannot get the sound from there, so it asks you for an audio file of the song and works out the tab from that.

**Downloads are off, and we suggest that you leave them off.** YouTube's terms of service do not allow them, and courts have ruled against services that offer them. If you run your own server and take that on yourself, `YTDLP_ENABLED=true` in `.env` lets the server fetch the sound with `yt-dlp`. Never do this on a server that is open to the public. YouTube often refuses anyway ("Sign in to confirm you're not a bot"), and the song then asks for a file as before.

### Optional: let it sign in with Firefox

Only for a server of your own, and only with downloads switched on. When YouTube refuses, Plucksight can then try once more with the YouTube sign-in of the Firefox on the same computer. This is off by default, and it gets around a block that YouTube sets on purpose. Whether you want that is up to you.

> [!WARNING]
> Google can restrict or close an account that is used this way. Use a spare account, never your main one. `yt-dlp` also reads the cookies of every other site in that Firefox profile, so use that Firefox for nothing else.

1. Sign in to YouTube in Firefox with the spare account, then close Firefox. A new sign-in can only be read once Firefox has saved it.
2. Add `YTDLP_COOKIES_FROM_BROWSER=firefox` to `.env` and start Plucksight again.

- **Everybody on your server uses it.** The links of the people you invite go through the same account.
- **Only after a refusal.** Every link is tried without the account first.
- **Nothing is stored or logged.** `yt-dlp` reads the cookies itself, for that one download.
- **More than one Firefox profile?** Then `yt-dlp` takes the one used last, which may be the wrong account. Name the right one: `YTDLP_COOKIES_FROM_BROWSER=firefox:abcd1234.spare`. The names are on the `about:profiles` page, as the last part of "Root Directory".
- **Not in Docker,** which cannot see your browser. Other browsers are not supported, because `yt-dlp` often cannot read them on Windows.

## 🔁 Practising

Switch on **Loop**, and the bar above the player has everything for the part you are learning:

- **Save loop** keeps those bars with a name, on all your devices.
- **Speed trainer** changes the speed for you while your hands stay on the guitar. **Speed up** goes from, say, 60% to 100% in small steps. **Slow and fast** takes turns between two speeds. Set how many rounds each speed gets. With **Count-in** on, you hear each new tempo first.
- **It opens where you stopped,** with that loop and speed. **Start over** takes you back to the beginning.
- **Your practice,** linked above your songs, shows how long you played on each of the last 28 days, and which songs.

Which way of speeding up is better? A [study with 60 students](https://doi.org/10.2307/3345868) found no significant difference between a steady increase, taking turns, and full speed from the start. So pick the one you like.

### Your streak

A day counts once a song has played for a minute. A day off is not a failure, so it does not cost you the streak:

- **Two rest days** are used by themselves. One comes back after every 5 days you play.
- **A streak of a week or more can come back** if it ends: play on 3 days in a row, before you have missed more than 7 days.
- **Share** makes a picture with the number and your last 7 days. It is made in your browser and has no name, no songs and no address in it.
- **No reminders.** And **Hide streak** takes it away everywhere in that browser.

The idea is from Duolingo, and [the design](docs/superpowers/specs/2026-12-26-streak-design.md) says what we took and what we changed. A streak can help you to come back. Nothing we read shows that it makes anybody play better.

## 🎯 Tuner

**Tuner** in the menu listens through the microphone, finds out which string you pluck, and tells you to tighten or loosen it. A string that stays within 5 cents gets a tick.

- It knows the same tunings as the rest of the app. "Tune your guitar to this song", under the tuning of a song, opens it with the right one.
- If a string is far off, press its button first, so that it is not taken for its neighbour.
- The sound stays in your browser. Nothing is recorded or sent.
- Browsers only allow the microphone on `https` pages and on `localhost`.

## 💾 Backups

Everything is in one folder on one disk: accounts, songs, edits and audio. This makes a copy, also while Plucksight is running:

```bash
bun scripts/backup.ts
```

It lands in `backups`, in a folder of its own with the date. Name another place to put it there, for example on a USB drive: `bun scripts/backup.ts E:\fretsight`. Add `--no-audio` for a small one with only the tabs. Its songs ask for the recording again after a restore.

To go back, stop Plucksight and name the backup:

```bash
bun scripts/restore.ts backups/plucksight-2026-12-25-073512
```

- **Nothing is deleted.** What was there before is moved to a folder called `before-restore-…` in `data`. Delete it when you no longer need it.
- **Checked first.** A damaged or incomplete backup, or one from a newer version, is refused before anything changes. So is a restore while Plucksight is running.
- **Keep your `.env` file too, but in another place.** It is not in the backup, because the two together open every saved AI key. Without its `SECRETS_KEY`, those keys have to be entered again. Everything else works.
- **Treat a backup like a password.** It holds everybody's songs and password hashes. It holds no sign-ins, so everybody signs in again after a restore.
- **It brings back everything as it was,** also old passwords. Only what Plucky has cost stays counted, because OpenAI bills it all the same.
- **Nothing happens by itself.** Make a backup before an update, and keep one on another disk.

<details>
<summary><b>With Docker</b></summary>

Make a backup, and copy it out of Docker:

```bash
docker compose exec app bun apps/api/src/cli.ts backup /data/backups
```

```bash
docker compose cp app:/data/backups/. ./backups
```

To restore one, stop the app, put in the name of the backup, and start it again:

```bash
docker compose stop app
```

```bash
docker compose run --rm app bun apps/api/src/cli.ts restore /data/backups/plucksight-2026-12-25-073512
```

```bash
docker compose up -d
```

On a new computer, start Plucksight once with `docker compose up -d`. Then copy the backups in, and hand them to the app's user, before you restore as above:

```bash
docker compose cp ./backups/. app:/data/backups
```

```bash
docker compose run --rm --user root --cap-add CHOWN --cap-add DAC_READ_SEARCH app chown -R bun:bun /data/backups
```

</details>

## 🤝 Free, private and fair

This app helps you to learn songs you love. Musicians wrote those songs, so we want to do right by them and by you.

**What you can count on**
- **It is free, and it stays free.** No paid plan, no subscription, no ads. Host it yourself for as long as you like.
- **Your tabs are yours alone.** There is no public library, and nobody can browse or search what you play.
- **Your data is not for sale.** No trackers and no analytics. The app says which other service gets what, before you use it.

**What we ask of you**
- **Bring music that you may use:** your own recordings, or songs that you got legally.
- **Keep the tabs to yourself.** They are for your own practice, not to publish, sell or pass on.
- **Do not make money with this app.** [The licence](LICENSE) lets you use, change and share it for anything that is not commercial.

**Plucksight is for self-hosting only.** We run no server that you can sign up for, so your songs never come to us. It is made for you and a few people you know, not for strangers: accounts cannot be deleted in the app, and there is no way to complain. If you let others in, [read this first](docs/legal/self-hosting.md).

**Your rights are concerned?** Write to [copyright@plucksight.app](mailto:copyright@plucksight.app) about anything in this repository. We cannot see or remove what people have on their own computers.

**Is this open source?** We say "free to self-host, source on GitHub". The strict meaning of open source includes commercial use, and the licence does not allow that. You can read all of the code, change it and host it yourself for free. Versions from before 26 December 2026 were MIT, and copies of those stay MIT.

**Was this called Fretsight?** Yes, until 26 December 2026. The repository, the database file and some names in the code still say so. Your songs, settings and saved keys carry over.

## 🔒 Non-negotiables

1. **Tabs are private.** A song opens only for the person who added it. There are no public links and no public pages.
2. **Your songs are yours.** Every query is scoped to its owner, and nothing is cached across users. One exception: to manage storage, the admin sees the title, artist and size of songs that have audio, and can delete that audio. Never the tab.
3. **Audio expires.** Uploads and stems are deleted after 7 days by default. Your tabs and edits stay. The admin's own audio is kept, and so is that of everyone the admin switches on in Settings.
4. **Suggested, never detected.** Pitch alone cannot prove a tuning or capo, so the app never claims it can.
5. **Uploads are hostile until proven otherwise.** Files are size-limited, renamed, checked by content, and opened with a locked-down ffmpeg. No shell is ever involved.
6. **Invite only.** Nobody can sign up without a one-time code.

## ❓ FAQ / troubleshooting

<details>
<summary><b>Do I need a GPU?</b></summary>

No, but it is much faster. It depends on how you install Plucksight:

- **Path 1, the ready-made Docker images:** CPU only.
- **Path 2, without Docker:** uses an NVIDIA card (CUDA) on Windows and Linux, or Metal on Apple Silicon, by itself. Without one it uses the CPU.
- **Path 3, Docker images you build yourself:** CPU, or an NVIDIA card with `DEVICE=cuda` and `compose.gpu.yaml`.
</details>

<details>
<summary><b>Does it run on Windows without Docker or WSL?</b></summary>

Yes. [CI](https://github.com/jondmarien/fretsight/actions/workflows/ci.yml) runs every test suite on Windows as well as Linux: the web app, the API, the worker, the browser tests, and the real models.
</details>

<details>
<summary><b>I forgot my password.</b></summary>

There is no email reset. Whoever runs the server can set a new one, and it signs the account out everywhere:

```bash
bun apps/api/src/cli.ts reset-password you@example.com
```

In Docker, put `docker compose exec app` in front of it.
</details>

<details>
<summary><b>Can I put it behind a reverse proxy?</b></summary>

Yes. Set `PUBLIC_URL` to the address people open, use HTTPS, set `TRUST_PROXY=true` so rate limits see real addresses, and allow requests to take up to 3 minutes, because the coach can think for a while. If strangers can get an account, also set `PUBLIC_SERVER=true`: every upload then asks for a promise about the rights, and the server refuses to start with YouTube downloads or lyrics switched on. If other people upload files, prefer Docker: it keeps the part that opens them away from your secrets.
</details>

<details>
<summary><b>What about Intel Macs?</b></summary>

Not for the ML pipeline. Demucs ties Intel Macs to a very old PyTorch. Fixture mode should still work, but nobody has tried it.
</details>

<details>
<summary><b>Can I paste a Spotify, Apple Music or Tidal link?</b></summary>

No, and that is on purpose. Their audio is DRM-protected. Use a file or a mic recording.
</details>

<details>
<summary><b>The tab is too hard for me. Can it be made easier?</b></summary>

Yes, in three ways. **Simplified** above the tab has an easier fingerpicking and a strumming version of every song, without a key. **Other shapes** swaps a hard chord for an easier one. And the [coach](#the-coach-edits-the-tab-not-just-the-chat) rewrites the bars you name the way you ask for, which needs an OpenAI key or an AI of your own.
</details>

<details>
<summary><b>How do I share it with a few friends?</b></summary>

With a private network such as [Tailscale](https://tailscale.com), which is [free for up to 6 people](https://tailscale.com/pricing). Nothing is open to the internet, and you get an https address, which browsers want before they allow the microphone. Your computer has to be on, and it works on your friends' songs too. We have not tried this ourselves yet.

1. Install Tailscale on your computer. Your friends install it as well, and you [share that one computer](https://tailscale.com/docs/features/sharing) with them.
2. Start Plucksight, then run this. It prints your address, like `https://my-pc.example.ts.net`:

   ```bash
   tailscale serve --bg 8787
   ```

3. In `.env`, set `PUBLIC_URL` to that address and `TRUST_PROXY=true`. Start Plucksight again, and open it at that address yourself too.
4. Send each friend an invite from the **Invite** page.
</details>

<details>
<summary><b>The tab is wrong. Now what?</b></summary>

Click the chord or note and change it, or try another tuning from the suggestions. Dense mixes are the hardest case, and solo guitar works best.
</details>

<details>
<summary><b>Why did my audio disappear?</b></summary>

It reached its expiry date. Attach the file again to rebuild the play-along tracks. Your edits are not touched. Change `MEDIA_TTL_HOURS` to keep everybody's audio longer, or let the admin switch you on under "Audio storage" in Settings. A song of 4 minutes takes about 25 MB. Everybody but the admin can have 1 GB of audio, about 40 such songs, and cannot add more until there is room again. Change that with `MAX_AUDIO_MB_PER_USER`. The admin can also delete the audio of single songs there to save space. The song then says so.
</details>

## 📈 Status & roadmap

**First version.** Everything on this page is built, and CI tests it on Windows and Linux. It is young, so expect rough edges.

Used for real on Windows with an NVIDIA GPU. Not tried yet: Apple GPUs, playback from a real YouTube embed, Firefox, Safari, real phones, and the tuner with a real guitar.

- [x] **A demo to try in the browser,** with the demo song. No account and no uploads. It is built, and goes online at plucksight.app next.
- [ ] **Desktop app.** One download that installs the rest itself. The plan is [here](docs/superpowers/plans/2026-12-24-web-mvp.md).
- [ ] **Triplets, hammer-ons, slides and bends.** Rhythm is written in sixteenths, and playing techniques are not detected yet.
- [ ] **Accuracy with a full band,** measured and improved.
- [ ] **Android app** on the same backend.

## 📚 Docs

| Doc | What |
| --- | --- |
| [Design](docs/superpowers/specs/2026-12-24-fretsight-design.md) | How the pieces fit, and the rules they follow |
| [Plan](docs/superpowers/plans/2026-12-24-web-mvp.md) | What is being built, task by task |
| [Research](docs/research/2026-12-24-stack.md) | Model benchmarks, licences, GPU prices, sources |
| [Speed](docs/research/2026-12-26-speed.md) | Where the time goes, what made it faster and what did not |

---

<div align="center">

**Built by Jon (chrono)** · [chron0.tech](https://chron0.tech) · *hear it, see it, play it*

Tabs rendered by [alphaTab](https://alphatab.net) · [PolyForm Noncommercial](LICENSE) · [Notices of others](apps/web/public/third-party-notices.txt)

**Share the 15-second demo** · [Vertical (9:16)](docs/assets/demo/plucksight-vertical.mp4?raw=true) · [Horizontal (16:9)](docs/assets/demo/plucksight-horizontal.mp4?raw=true)

<a href="docs/assets/demo/plucksight.png"><img alt="Plucksight — Hear a song. See how to play it. A cabin glows above the four chords of Porch Light." src="docs/assets/demo/plucksight.png" width="880" /></a>

</div>
