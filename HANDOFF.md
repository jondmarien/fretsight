# Handoff, 2026-12-24, 12:40 UTC

Stopped because Jon's **weekly** usage limit gave a warning, and Jon asked to stop near the limit. It resets on 2026-12-26 at 07:00 UTC (2 AM in Ontario).
Everything is pushed to `feat/web-mvp`. **No PR is open yet.** When it is ready: open it as ready for review, not draft, and ping Jon.

**Read first:** [design](docs/superpowers/specs/2026-12-24-fretsight-design.md) · [plan](docs/superpowers/plans/2026-12-24-web-mvp.md) ·
[research and measurements](docs/research/2026-12-24-stack.md)

## Where things stand
All six packages are finished against the plan, checked by a second agent, and Astra is built in the API, worker and web app.

| Check (Linux) | Result |
|---|---|
| `bun test` | 732 pass (385 API, 347 schema, score and web) |
| Worker `pytest` | 826 pass, 24 real-model tests not part of that run |
| Types, lint, ruff, ty | Clean |
| Playwright, fixture worker | 12 of 13 pass, see step 1 |
| Docker | Both images were built and took a song through in fixture mode, **before** the latest code. Rebuild them |
| Windows, CI | **Never run.** CI only runs on a pull request or on `main` |
| Astra with the real model | **Never run** in the product. Only the earlier experiment was |
| Real models through the whole app | The worker agent ran one song. Repeat it with the final code |

## Next steps, in order
1. **Fixture mode must check files.** A text file renamed to `.mp3` becomes the demo song. Run the real ingest step in fixture mode; that fixes
   the last browser test (`e2e/tests/sources.spec.ts`).
2. **Paid Astra test, one file first:** `bun apps/api/scripts/interpret-eval.ts --live --max-usd 0.15 --out <folder>
   "docs/research/astra-experiment/evidence/03_Rock3-148-C_comp.json"`, then all ten (expected $0.25 to $0.35). Score with
   `docs/research/astra-experiment/score.py`. It must beat the 0.4 confidence filter (note F1 0.810) or it does not ship. Then ask the coach two or three real
   questions. Correct the cost text in `apps/web/src/components/settings/astra-facts.tsx`.
3. **Capos are suggested too eagerly** (38% of standard-tuning takes). Tune the penalties in `music/suggest.py` on some players, check on others.
4. **Retuning loses notes for good.** Notes dropped at capo 11 do not come back at capo 0. Keep the analysis from before the first retuning in the API,
   and rearrange from that with the user's edits applied.
5. **A retried job can pay Astra up to three times.** Store the answer per song and evidence hash.
6. Hand check: `findUnplayable` in `packages/score` allows a barre across an open string that must ring. The right check exists in
   `apps/api/src/astra/coach/hand.ts`; move it there. Consider a limit for jumps between beats.
7. Run a real song natively with `PIPELINE=real`, rebuild both Docker images.
8. README on `main`: use `docs/readme/*.png`, describe Astra as a core feature, bring-your-own key, measured accuracy, `reset-password`, `TRUST_PROXY`, and that a
   reverse proxy must allow 180 s. The coach answer in the screenshots is an **invented example**: say so, or retake it with a real one.
9. Open the PR, get CI green on Windows and Linux, run a final security review of the whole diff, fix, mark it ready, ping Jon.
10. Separate PR: desktop app (plan task 8).

## Known limits, accepted for now
- No triplets. No detection of hammer-ons, slides or bends. Solos are often placed in another position than the player's.
- No disk quota per user, and one allowed user can use up the shared Astra budget.
- Prompt injection through song titles is limited, not solved. The worst case is bad advice or a proposal the user must still accept.
- Guitab is not included: Python 3.11 in its instructions, standard tuning only.
- Never tried: CUDA, Metal, Modal, real YouTube playback, Firefox, Safari, real phones.

## Decisions Jon made
- yt-dlp on by default. Non-commercial model weights are fine. Invite-only, self-hosted. **Windows is a must.**
- Astra is central. **Only the API holds keys.** Users add their own; the server's key serves only the admin and people the admin allows.
- README in the style of `ai-ugc-pipeline`, `cert-study`, `orca-discord-presence`. No em-dashes.
- At most 5 workflows at once. Stop near the usage limit and leave a handoff.

## Money
**About $1.06 of a hard $5 OpenAI limit is spent** ([details](docs/research/astra-experiment)). `--max-usd` covers one run only, so add up yourself. The key is a
network secret on Jon's cloud environment and is added to every request to `api.openai.com`: tell agents never to call it.

## Setting up a new cloud session
- Bun must be 1.5.0; the image may ship 1.4.5. Before `uv`: `export UV_SYSTEM_CERTS=1; unset UV_NATIVE_TLS`.
- ML packages: `cd apps/worker && uv sync --extra cpu --extra youtube --extra eval`. Then use `uv run --no-sync`.
- GuitarSet: `python -m fretsight_worker.evaluation <folder> --download --takes 60`. Listening takes about 10 minutes, scoring 20 seconds.
- Docker here needs base images that trust the sandbox certificate. The Dockerfiles themselves are fine.
- GitHub refuses pushes with anything shaped like a real key, even in tests.
