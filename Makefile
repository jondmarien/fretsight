# Short names for the commands of this repository. `make` lists them.
#
# Windows runs these in cmd and everything else in sh, so a line may only use what both know: programs,
# `cd` and `&&`. Anything longer belongs in a script in `scripts/`.

# Without --no-sync, uv would first change the installed packages, such as the CUDA build of PyTorch.
WORKER := cd apps/worker && uv run --no-sync
DOCKER_APP := docker compose exec app bun apps/api/src/cli.ts

# What the user gives, just as it was typed. `scripts/pass.ts` hands it on.
override export TO := $(value TO)
override export FROM := $(value FROM)
override export EMAIL := $(value EMAIL)

.DEFAULT_GOAL := help

##@ Run the app
.PHONY: setup setup-cpu setup-cuda start dev invite reset-password

setup: ## Install everything once, and write .env with new secrets
	bun scripts/setup.ts

setup-cpu: ## The same, without the NVIDIA build
	bun scripts/setup.ts --cpu

setup-cuda: ## The same, with the NVIDIA build
	bun scripts/setup.ts --cuda

start: ## Start the app on http://localhost:8787
	bun scripts/start.ts

dev: ## Start it with hot reload on http://localhost:5173
	bun scripts/start.ts --dev

invite: ## Print a one-time invite code
	bun scripts/invite.ts

reset-password: ## Print a new password for an account: EMAIL=you@example.com
	bun scripts/pass.ts EMAIL apps/api/src/cli.ts reset-password

##@ Backups
.PHONY: backup backup-small restore

backup: ## Back up accounts, songs and audio, to backups or TO=folder
	bun scripts/pass.ts TO scripts/backup.ts

backup-small: ## The same, without the audio
	bun scripts/pass.ts TO scripts/backup.ts --no-audio

restore: ## Go back to a backup, with the app stopped: FROM=backups/name
	bun scripts/pass.ts FROM scripts/restore.ts

##@ Check the code
.PHONY: check lint format format-check typecheck build

check: format-check lint typecheck test build ## Format, lint, types, unit tests and build, as before a push

format: ## Format all code
	bun fmt .
	$(WORKER) ruff format .

format-check: ## Say what is not formatted, and change nothing
	bun run fmt:check
	$(WORKER) ruff format --check .

lint: ## Look for mistakes in the code
	bun run lint:all
	$(WORKER) ruff check .

typecheck: ## Check the types
	bun run typecheck
	$(WORKER) ty check src

build: ## Build the web app
	bun run build

##@ Test
.PHONY: test test-unit test-worker test-models test-e2e test-e2e-setup

test: test-unit test-worker ## Unit tests of the web app, the server and the worker

test-unit: ## Only those of the web app and the server
	bun run test:unit

test-worker: ## Only those of the worker
	$(WORKER) pytest -q

test-models: ## The worker with the real models, which takes minutes
	$(WORKER) pytest -q -m ml

test-e2e-setup: ## Get the browser for the tests below, once
	cd e2e && bun --bun playwright install chromium

test-e2e: build ## Browser tests, beside a running app if there is one: ONLY=lyrics for some
	cd e2e && bun --bun playwright test --trace off $(ONLY)

##@ Work on it
.PHONY: setup-fixture contracts

setup-fixture: ## Set up with a fake model. Your own app would then only make the demo song
	bun scripts/setup.ts --fixture

contracts: ## Generate the Python types again after a change in packages/schema
	bun run gen:contracts

##@ Docker
.PHONY: docker-up docker-gpu docker-down docker-logs docker-invite docker-backup

docker-up: ## Build and start the app in Docker
	docker compose up --build -d

docker-gpu: ## The same on an NVIDIA card, with DEVICE=cuda in .env
	docker compose -f compose.yaml -f compose.gpu.yaml up --build -d

docker-down: ## Stop it. Songs and accounts stay
	docker compose down

docker-logs: ## Follow what it says
	docker compose logs --follow --tail 100

docker-invite: ## Print a one-time invite code
	$(DOCKER_APP) invite

docker-backup: ## Back up inside Docker. See the README for copying it out
	$(DOCKER_APP) backup /data/backups

##@ Help
.PHONY: help

help: ## Show this list
	@bun scripts/help.ts
