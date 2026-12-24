# Handoff

The web MVP is complete in [pull request 2](https://github.com/jondmarien/fretsight/pull/2). This page is for whoever picks up the next piece.

**Read first:** [design](docs/superpowers/specs/2026-12-24-fretsight-design.md) · [research and measurements](docs/research/2026-12-24-stack.md)

## Next
1. **Desktop app** with `bun build --compile`: [plan, task 8](docs/superpowers/plans/2026-12-24-web-mvp.md). Separate pull request.
2. Accuracy with a full band. GuitarSet is solo guitar, so this needs another data set and the separation step.
3. Triplets, then hammer-ons, slides and bends.
4. Try what nobody has tried yet: NVIDIA and Apple GPUs, a real YouTube embed, Firefox, Safari, real phones, Modal.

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
About **$1.73 of a hard $5** OpenAI limit is spent ([details](docs/research/astra-experiment)). The key is a network secret on Jon's cloud environment and is added to every
request to `api.openai.com`: tell agents never to call it.

## Setting up a new cloud session
- Bun must be 1.5.0; the image may ship 1.4.5. Before `uv`: `export UV_SYSTEM_CERTS=1; unset UV_NATIVE_TLS`.
- ML packages: `cd apps/worker && uv sync --extra cpu --extra youtube --extra eval`. Then use `uv run --no-sync`.
- GuitarSet: `python -m fretsight_worker.evaluation <folder> --download --takes 60`. Listening takes about 10 minutes, scoring 20 seconds.
- Docker here needs base images that trust the sandbox certificate. The Dockerfiles themselves are fine.
