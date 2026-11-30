#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
if [[ $# != 2 || "$2" != '--replace-current-data' ]]; then
  echo 'Usage: bash scripts/restore.sh backups/TIMESTAMP --replace-current-data' >&2
  echo 'Restores database and attachments together; replaces the current database. Make a fresh backup first.' >&2
  exit 1
fi
target="$(realpath "$1")"
test -f "$target/database.dump" && test -f "$target/media.tar" && test -f "$target/SHA256SUMS"
(cd "$target" && sha256sum -c SHA256SUMS)
mkdir -p backups
exec 9>backups/.backup.lock
flock -n 9 || { echo 'Another backup or restore is running.' >&2; exit 1; }
docker compose stop app
# Intentionally keep the application stopped on failure so a partial restore is never served.
docker compose exec -T db pg_restore -U journal -d journal --clean --if-exists --no-owner --exit-on-error < "$target/database.dump"
docker compose run --rm --no-deps --entrypoint tar app -C /data/media -xf - < "$target/media.tar"
# Existing unmatched files are private and will be collected by orphan cleanup.
docker compose start app
echo 'Database and media restored. Check the application health and play a recording.'
