<div align="center">

# 🎸 Fretsight

### Hear a song. *See how to play it.*

Give it a YouTube link, an audio or video file, or a mic recording. It works out the chords, writes strumming and fingerpicking tabs, suggests a tuning and capo, and plays along with you in time. Self-hosted, and it runs on a normal CPU.

[![Status: in development](https://img.shields.io/badge/status-in_development-ff9f1c)](#-status--roadmap)
[![Runtime: Bun 1.5](https://img.shields.io/badge/runtime-Bun_1.5-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![Python 3.12](https://img.shields.io/badge/worker-Python_3.12-3776ab?logo=python&logoColor=white)](https://www.python.org)
[![React 19](https://img.shields.io/badge/UI-React_19-61dafb?logo=react&logoColor=black)](https://react.dev)
[![Hono 5](https://img.shields.io/badge/API-Hono_5-e36002?logo=hono&logoColor=white)](https://hono.dev)
[![alphaTab](https://img.shields.io/badge/tabs-alphaTab_1.9-4a5568)](https://alphatab.net)
[![Platforms](https://img.shields.io/badge/runs_on-Windows_%C2%B7_Linux_%C2%B7_Apple_Silicon-2b6cb0)](#-quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

[Quick Start](#-quick-start) · [How It Works](#-how-it-works) · [The Repo](#-whats-in-this-repo) · [Song Anatomy](#-anatomy-of-a-song) · [Models](#%EF%B8%8F-hardware--models) · [The Rules](#-non-negotiables) · [FAQ](#-faq--troubleshooting) · [Status](#-status--roadmap)

</div>

> [!IMPORTANT]
> **Fretsight is being built right now, on the [`feat/web-mvp`](https://github.com/jondmarien/fretsight/tree/feat/web-mvp) branch.** This page describes the first release. Until that branch is merged, the quick start will not give you a working app. [Status](#-status--roadmap) says what exists today.

---

## 💡 What is this?

Fretsight is a practice tool for guitarists, built for one person plus friends and family. You bring a song, and it gives you one screen with everything you need to play it:

- 🎼 **Chords and tabs together.** A chord grid that follows the music, plus a tab in three versions: the original transcription, a simpler fingerpicking part, and a strumming part.
- 🎧 **Real play-along.** Switch between the original, the version without vocals, and the version without guitar, without losing your place. Slow it down, loop a section, add a count-in or a metronome.
- 🎚️ **Any six-string tuning.** Standard, Drop D, DADGAD, open tunings, or your own. Change the tuning or capo and the tab is fingered again to fit.
- ✏️ **Everything is editable.** Fix a chord, move a note to another string, nudge the sync. Share a read-only link that shows the music and never the audio.

> **Treat the tab as a strong first draft, not the truth.** Even when every note is known, published methods pick the same string and fret as the real player only [58 to 72% of the time](https://arxiv.org/abs/2506.14223). That is why the editor and the simplified versions matter as much as the transcription.

## 📋 Table of contents

- [How it works](#-how-it-works)
- [Quick start](#-quick-start)
- [What's in this repo](#-whats-in-this-repo)
- [Anatomy of a song](#-anatomy-of-a-song)
- [Hardware & models](#%EF%B8%8F-hardware--models)
- [YouTube links](#-youtube-links)
- [Non-negotiables](#-non-negotiables)
- [FAQ / troubleshooting](#-faq--troubleshooting)
- [Status & roadmap](#-status--roadmap)
- [Docs](#-docs)

## 🔭 How it works

The API owns the accounts, the database and the files. A separate Python worker asks it for jobs, does the listening, and sends back one JSON document per song. The browser draws that document with alphaTab.

```mermaid
flowchart TB
    IN(["🎵 YouTube link · audio file · video file · mic"])
    API["🌐 API: Bun + Hono<br/>accounts · jobs · sharing"]
    DB[("🗄️ SQLite + media on disk<br/>audio deleted after 7 days")]
    subgraph WORKER["🐍 Python worker: CPU, CUDA or Metal"]
        direction TB
        SEP["Separate<br/><i>Demucs</i>"] --> BEAT["Beats and bars<br/><i>Beat This!</i>"]
        BEAT --> CHORD["Chords<br/><i>lv-chordia</i>"]
        CHORD --> NOTE["Notes<br/><i>Basic Pitch</i>"]
        NOTE --> FRET["Strings, frets, tuning and capo<br/><i>our own search</i>"]
        FRET --> ARR["Original + simplified versions"]
    end
    SONG[("📄 Song JSON<br/><b>single source of truth</b>")]
    WEB["🎸 Web app: React + alphaTab<br/>play along · edit · practise"]
    SHARE["🔗 Share link<br/>tabs and chords only"]
    IN --> API
    API <--> DB
    API -- "worker asks for a job" --> WORKER
    WORKER --> SONG --> API
    API --> WEB
    API --> SHARE
```

The same picture in plain ASCII:

```
  YouTube link / audio / video / mic
                 │
                 ▼
        ┌──── API (Bun) ────┐ ◄──────► SQLite + media (audio expires)
        │                   │
        │   jobs over HTTP  │
        ▼                   │
  ┌── worker (Python) ─────────────────────────────────────────────┐
  │ separate ► beats ► chords ► notes ► strings + frets ► arrange  │
  └───────────────────────────┬────────────────────────────────────┘
                              ▼
                 song JSON (source of truth)
                              │
               ┌──────────────┴──────────────┐
               ▼                             ▼
     web app: play, edit, practise    share link: tabs only
```

The worker only needs an address and a token. It can sit on the same PC, or on a different machine with a better GPU.

## 🚀 Quick start

You need [Bun 1.5](https://bun.sh), [uv](https://docs.astral.sh/uv/) and [ffmpeg](https://ffmpeg.org). On Windows:

```powershell
winget install --id Oven-sh.Bun -e
winget install --id astral-sh.uv -e
winget install --id Gyan.FFmpeg -e
```

### Path 1: run it on your computer

The same commands work on Windows, Linux and Apple Silicon.

```bash
git clone https://github.com/jondmarien/fretsight
cd fretsight
bun scripts/setup.ts     # installs everything, writes .env with new secrets
bun scripts/invite.ts    # prints a one-time invite code for your account
bun scripts/start.ts     # starts the app on http://localhost:8787
```

Setup picks the NVIDIA build when it finds a driver, and the CPU build otherwise. Force one with `--cuda` or `--cpu`. The first song also downloads the models, once.

### Path 2: Docker Compose

```bash
bun scripts/setup.ts --fixture     # only for the .env file, or copy .env.example and fill it in
docker compose up --build -d
docker compose exec app bun apps/api/src/cli.ts invite
```

If you used `--fixture`, set `PIPELINE=real` in `.env` first. For an NVIDIA GPU, set `DEVICE=cuda` in `.env` and add `-f compose.yaml -f compose.gpu.yaml` after `docker compose`.

### Path 3: work on the code

```bash
bun scripts/setup.ts --fixture     # no ML downloads
bun run dev                        # hot reload
```

Fixture mode swaps the models for a fast fake that still produces a song, tabs and audio. The whole app runs in seconds, which is also how the browser tests work.

## 📁 What's in this repo

| Path | What it is |
| --- | --- |
| [`apps/web`](apps/web) | The React app: player, tabs, editor, share page |
| [`apps/api`](apps/api) | Bun and Hono server: accounts, uploads, jobs, sharing |
| [`apps/worker`](apps/worker) | Python worker: the whole audio pipeline |
| [`packages/schema`](packages/schema) | The song format and API contracts. The Python models are generated from it |
| [`packages/score`](packages/score) | Turns a song into alphaTex, applies edits, builds the public share view |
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

## 🖥️ Hardware & models

A 4-minute song should take about **2 to 3 minutes on a 4-core CPU**. That is extrapolated from one-minute synthetic clips, not timed on full songs.

| Stage | Default | Weights licence | Alternatives |
| --- | --- | --- | --- |
| Separation | Demucs `htdemucs_6s` | Unclear, probably non-commercial | Modal GPU, or none |
| Beats | Beat This! | MIT | librosa |
| Chords | lv-chordia | MIT | chroma templates |
| Notes | Basic Pitch (ONNX) | Apache-2.0 | |
| Strings and frets | Our own search | MIT | |
| Second opinion | Off | | GPT-6.3 Astra, about $0.21 a song |

> [!WARNING]
> **The code here is MIT, but the default separation model probably is not free for commercial use.** Its author says the licence is ["not clear"](https://github.com/adefossez/demucs#license) and likely non-commercial. Weights are downloaded when you run the app and are never part of this repo. Swap that stage before you make money with it.

When is a CPU not enough? When several people queue songs at once, or you want a heavier model. [The research notes](https://github.com/jondmarien/fretsight/blob/feat/web-mvp/docs/research/2026-12-24-stack.md) compare Modal, RunPod, Cloud Run and others, at roughly 2 cents a song.

## 📺 YouTube links

A YouTube embed plays a video but gives an app no audio to analyse. So by default Fretsight downloads the audio with `yt-dlp`.

**That conflicts with YouTube's terms of service**, which bar downloading. It is on because this is a private, self-hosted tool, and you decide whether to use it. Set `YTDLP_ENABLED=false` to turn it off, and do that for anything public. A YouTube link then shows the video and asks you for an audio file.

YouTube often blocks downloads from cloud servers. A home connection works better.

## 🔒 Non-negotiables

1. **Share links never carry audio.** They show tabs, chords, tuning, capo and sections. The public page is built from an allow-list, field by field.
2. **Your songs are yours.** Every query is scoped to its owner, and nothing is cached across users.
3. **Audio expires.** Uploads and stems are deleted after 7 days by default. Your tabs and edits stay.
4. **Suggested, never detected.** Pitch alone cannot prove a tuning or capo, so the app never claims it can.
5. **Uploads are hostile until proven otherwise.** Files are size-limited, renamed, checked by content, and opened with a locked-down ffmpeg. No shell is ever involved.
6. **Invite only.** Nobody can sign up without a one-time code.

## ❓ FAQ / troubleshooting

<details>
<summary><b>Do I need a GPU?</b></summary>

No. CPU is the default. A GPU is used by itself when there is one: CUDA on Windows and Linux, Metal on Apple Silicon.
</details>

<details>
<summary><b>Does it run on Windows without Docker or WSL?</b></summary>

It is built to, and CI runs every test suite on Windows as well as Linux, including the real models. Results will be linked here once that has run.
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
<summary><b>The tab is wrong. Now what?</b></summary>

Click the chord or note and change it, or try another tuning from the suggestions. Dense mixes are the hardest case, and solo guitar works best.
</details>

<details>
<summary><b>Why did my audio disappear?</b></summary>

It reached its expiry date. Attach the file again to rebuild the play-along tracks. Your edits are not touched. Change `MEDIA_TTL_HOURS` to keep audio longer.
</details>

## 📈 Status & roadmap

**In development.** Nothing is released yet.

- [x] Stack research, design and plan
- [x] Shared song format and API contracts
- [ ] API, worker, score engine and web app *(in progress on `feat/web-mvp`)*
- [ ] Browser tests, and CI on Windows and Linux
- [ ] Measured accuracy on real guitar recordings
- [ ] Security review
- [ ] Screenshots on this page
- [ ] Later: Android app on the same backend

## 📚 Docs

| Doc | What |
| --- | --- |
| [Design](docs/superpowers/specs/2026-12-24-fretsight-design.md) | How the pieces fit, and the rules they follow |
| [Plan](https://github.com/jondmarien/fretsight/blob/feat/web-mvp/docs/superpowers/plans/2026-12-24-web-mvp.md) | What is being built, task by task |
| [Research](https://github.com/jondmarien/fretsight/blob/feat/web-mvp/docs/research/2026-12-24-stack.md) | Model benchmarks, licences, GPU prices, sources |

---

<div align="center">

**Built by Jon (chrono)** · [chron0.tech](https://chron0.tech) · *hear it, see it, play it*

Tabs rendered by [alphaTab](https://alphatab.net) · [MIT](LICENSE)

</div>
