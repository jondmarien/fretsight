# Handoff, 2026-12-24

Paused on purpose, at Jon's request (usage limit). Everything is committed on `feat/web-mvp`. No PR is open yet.

**Read first:** [design](docs/superpowers/specs/2026-12-24-fretsight-design.md) · [plan](docs/superpowers/plans/2026-12-24-web-mvp.md) ·
[research](docs/research/2026-12-24-stack.md)

## Where things stand
Tests were run just before the pause, on Linux only.

| Part | State | Tests |
|---|---|---|
| `packages/schema`, `packages/score` | Done | 177 pass |
| `apps/api` | Built. Its independent check had started but was stopped | 174 pass |
| `apps/worker` | Code complete by the look of it, but its agents were stopped before reporting. **Not independently checked** | 680 pass, 11 real-model tests not run |
| `apps/web` | All screens exist, builds. Stopped before its report. **Not looked at in a browser by the coordinator, not checked** | 97 pass |
| Type checks, ruff, ty | Clean | |
| `bun run lint:all` | **Fails:** 3 errors and 16 warnings, all in `apps/web` | |
| `scripts/`, Docker, CI | Written, **never run** (Compose config validates) | |
| End-to-end tests, Windows | Nothing run yet | |

The parts have never been run together.

## Next steps, in order
1. Fix the web lint errors. Decide on formatting for Markdown and `docs/` (`bun fmt --check .` still flags them, and CI runs it). Read `apps/worker` and `apps/web` against the plan and list what is missing.
2. Run it all: `bun scripts/setup.ts --fixture`, `bun scripts/invite.ts`, `bun scripts/start.ts`. Check that setting names match between
   `scripts/start.ts`, `compose.yaml`, `apps/worker/.../settings.py` and `apps/api/src/config.ts`. Then one real song with `PIPELINE=real`.
3. Write the Playwright tests (plan task 7; `e2e/` has only a manifest). Get CI green on Windows and Linux. Build both Docker images.
4. Independent checks of worker core, worker music, API and web: find real defects, prove each with a failing test, fix.
5. Astra (plan task 7b). Contracts first, then API, worker, web.
6. Accuracy harness on GuitarSet: loader and chord conversion exist in `fretsight_worker/evaluation`, the scoring command does not.
7. Security review, then update the README on `main` (real screenshots, Astra is now a core feature, status list), PR marked ready for review, **ping Jon**.
8. Separate PR: desktop app (plan task 8).

## Known issues
- `apps/worker/.../models/astra.py`, the `Reviewer` protocol and the `astra` extra are from the old design. Only the API may call OpenAI now: remove them.
- `SECRETS_KEY`, `OPENAI_API_KEY` and `ASTRA_MONTHLY_BUDGET_USD` are in `.env.example` and Compose, but the API does not read them yet.
- When a model library fails to load, the worker says "check its internet connection". Misleading: separate download errors from load errors.
- No password reset. A CLI command is enough.
- `packages/score`: no triplets (sixteenth grid), bends are always a full step.
- A stale edit returns 409 with an extra `revision` field that `ApiErrorSchema` does not describe.

## Decisions Jon made
- yt-dlp on by default. Non-commercial model weights are fine. Invite-only, self-hosted.
- **Windows is a must**, native as well as Docker.
- Astra is central. **Only the API holds keys.** Users can add their own; the server's key serves only the admin and people the admin allows.
- README in the style of his own repos: `ai-ugc-pipeline`, `cert-study`, `orca-discord-presence`. No em-dashes.
- At most 5 workflows at once. Open the PR ready for review, not as a draft, then ping him.

## Money
**$1.06 of a hard $5 OpenAI limit is spent.** Details and scripts: [`docs/research/astra-experiment`](docs/research/astra-experiment). The key is saved as a
network secret on Jon's cloud environment, so code only needs a placeholder key.

## Setting up a new cloud session
- Bun must be 1.5.0; the image may ship 1.4.5.
- Before `uv`: `export UV_SYSTEM_CERTS=1; unset UV_NATIVE_TLS`.
- GuitarSet has to be downloaded again (`guitarset.download`, 700 MB).
- `gh repo` commands are limited to this repository.
