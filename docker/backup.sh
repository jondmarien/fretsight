#!/bin/sh
# Makes a backup inside Docker and keeps the newest 14. Recordings are left out: a public server deletes
# them after a week anyway, and without them a backup is small. For a nightly timer, see docs/deploy.
set -eu
cd "$(dirname "$0")/.."
docker compose exec -T app bun apps/api/src/cli.ts backup /data/backups --no-audio
# The names hold the date, so sorting by name is sorting by age.
docker compose exec -T app sh -c \
  'ls -1d /data/backups/plucksight-* | sort | head -n -14 | xargs -r rm -rf --'
