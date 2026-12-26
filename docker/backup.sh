#!/bin/sh
# For a nightly timer, see docs/deploy. Makes a backup in a folder of its own, apart from those that
# somebody made by hand. Recordings are left out: a public server deletes them after a week anyway, and
# without them a backup is small. It deletes nothing, so look now and then how many there are.
set -eu
cd "$(dirname "$0")/.."
docker compose exec -T app bun apps/api/src/cli.ts backup /data/backups/nightly --no-audio
