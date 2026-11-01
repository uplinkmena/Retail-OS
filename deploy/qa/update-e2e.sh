#!/usr/bin/env bash
# The updater against the real program and a real PostgreSQL (deploy/qa/update-e2e.ts), on web01, in throwaway containers.
# Never touches live: its own network, its own PostgreSQL with a random password, removed at the end either way.
#   IMG=uplink-retail-os:candidate bash deploy/qa/update-e2e.sh      (build the candidate image from this tree first)
set -euo pipefail
cd "$(dirname "$0")/../.."
IMG=${IMG:-uplink-retail-os:candidate}
NET=upd-e2e-net PG=upd-e2e-pg
PW=$(head -c 32 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 24)
cleanup() { docker rm -f "$PG" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker network create "$NET" >/dev/null
docker run -d --name "$PG" --network "$NET" -e POSTGRES_PASSWORD="$PW" postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do docker exec "$PG" pg_isready -U postgres -q && break; sleep 1; done
docker run --rm --network "$NET" -u root -e PGHOST="$PG" -e PGSUPERPW="$PW" -v "$PWD:/src" -v retail-dev-api-nm:/src/node_modules \
  --entrypoint sh "$IMG" -c 'cd /src && ./node_modules/.bin/tsx deploy/qa/update-e2e.ts'
