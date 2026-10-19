#!/usr/bin/env bash
# Consistent backup of the Trendora Cloud database (custom format), verified before it is reported.
# Every store table has FORCE row-level security, so a plain pg_dump as the app role fails
# ("query would be affected by row-level security policy"). The dump runs with the app's own
# platform bypass (app.bypass_rls) and --enable-row-security, which returns every row.
#   bash deploy/backup-db.sh            -> /root/backups/trendora-cloud-db-<timestamp>.dump (600)
set -euo pipefail
cd "$(dirname "$0")/.."
TS=$(date +%Y%m%d-%H%M%S)
OUT=/root/backups/trendora-cloud-db-$TS.dump
mkdir -p /root/backups
URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2-)
docker run --rm --network host -e PGOPTIONS="-c app.bypass_rls=on" -v /root/backups:/b postgres:16-alpine \
  pg_dump --enable-row-security -Fc -f "/b/$(basename "$OUT")" "$URL"
chmod 600 "$OUT"
TABLES=$(docker run --rm -v /root/backups:/b:ro postgres:16-alpine pg_restore -l "/b/$(basename "$OUT")" | grep -c 'TABLE DATA' || true)
[ "$TABLES" -ge 20 ] || { echo "backup looks incomplete ($TABLES tables): $OUT"; exit 1; }
echo "backup ok: $OUT ($(stat -c %s "$OUT") bytes, $TABLES tables)"
