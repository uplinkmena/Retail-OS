#!/usr/bin/env bash
# Update UPLINK Retail OS on web01: pull code, rebuild image, redeploy the Portainer stack.
# Keeps the previous image as uplink-retail-os:previous for rollback. Does not touch .env, media or the database.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "[1/4] git pull"; timeout 90 git pull --ff-only
echo "[2/4] keep previous image"; docker image inspect uplink-retail-os:latest >/dev/null 2>&1 && docker tag uplink-retail-os:latest uplink-retail-os:previous || true
echo "[3/4] docker build"; docker build --network host -t uplink-retail-os:latest . 2>&1 | tail -2
echo "[4/4] redeploy stack via Portainer"; bash deploy/portainer.sh update
for i in $(seq 1 30); do s=$(docker inspect -f '{{.State.Health.Status}}' retail-os 2>/dev/null || true); [ "$s" = healthy ] && break; sleep 2; done
docker ps --filter name=retail-os --format "table {{.Names}}\t{{.Status}}"
docker exec retail-os curl -fsS http://localhost:3000/health; echo
# rollback: docker tag uplink-retail-os:previous uplink-retail-os:latest && bash deploy/portainer.sh update
