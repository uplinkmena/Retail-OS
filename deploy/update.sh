#!/usr/bin/env bash
# Update Trendora Cloud on web01: pull code, rebuild image, redeploy the Portainer stack.
# Takes a verified DB backup first, keeps the previous image as trendora-cloud:previous for rollback.
# Does not touch .env or media; schema changes are applied by additive migrations at start-up.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "[1/5] git pull"; timeout 90 git pull --ff-only
echo "[2/5] database backup (deploy stops if it fails)"; bash deploy/backup-db.sh
echo "[3/5] keep previous image"; docker image inspect trendora-cloud:latest >/dev/null 2>&1 && docker tag trendora-cloud:latest trendora-cloud:previous || true
echo "[4/5] docker build"; docker build --network host -t trendora-cloud:latest . 2>&1 | tail -2
echo "[5/5] redeploy stack via Portainer"; bash deploy/portainer.sh update
for i in $(seq 1 30); do s=$(docker inspect -f '{{.State.Health.Status}}' trendora-cloud 2>/dev/null || true); [ "$s" = healthy ] && break; sleep 2; done
docker ps --filter name=trendora-cloud --format "table {{.Names}}\t{{.Status}}"
docker exec trendora-cloud curl -fsS http://localhost:3000/health; echo
# rollback: docker tag trendora-cloud:previous trendora-cloud:latest && bash deploy/portainer.sh update
