#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
exec 9>backups/.backup.lock
flock -n 9 || { echo 'Another backup or restore is running.' >&2; exit 1; }
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
target="backups/$stamp"
mkdir "$target"
docker compose stop app
trap 'docker compose start app >/dev/null' EXIT
docker compose exec -T db pg_dump -U journal -d journal --format=custom > "$target/database.dump.pending"
docker compose run --rm --no-deps --entrypoint tar app -C /data/media -cf - . > "$target/media.tar.pending"
mv "$target/database.dump.pending" "$target/database.dump"
mv "$target/media.tar.pending" "$target/media.tar"
(cd "$target" && sha256sum database.dump media.tar > SHA256SUMS)
printf 'Completed: %s\n' "$target"
