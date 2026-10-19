#!/usr/bin/env bash
# Moves a shop to a newer version without asking it to trust anybody: a backup is taken first, the image
# that is running now is kept under :previous, and if the new one does not come up healthy the old one is
# put back. A shop that cannot sell is a shop that is losing money, so the fallback is not optional.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '%s\n' "$*"; }
die() { printf '\n[x] %s\n' "$*" >&2; exit 1; }
[ -f .env ] || die "مفيش تركيب هنا. شغّل ./install.sh الأول."
set -a; . ./.env; set +a
PORT="${PORT:-8080}"

stamp="$(date +%Y%m%d-%H%M%S)"
mkdir -p data/backups
say "[1/4] نسخة احتياطية قبل أي حاجة…"
docker compose exec -T db pg_dump -U retail -d trendora_cloud -Fc > "data/backups/before-update-$stamp.dump" \
  || die "النسخة الاحتياطية فشلت — والتحديث مابيكملش من غيرها."
say "      data/backups/before-update-$stamp.dump ($(du -h "data/backups/before-update-$stamp.dump" | cut -f1))"

say "[2/4] بيحتفظ بالنسخة الشغالة دلوقتي…"
cur="$(docker compose images -q app 2>/dev/null | head -1)"
[ -n "$cur" ] && docker tag "$cur" trendora-cloud:previous

say "[3/4] بيبني الجديد ويشغّله…"
docker compose build >/dev/null
docker compose up -d >/dev/null

say "[4/4] بيستنى يقول إنه جاهز…"
ok=""
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ -z "$ok" ]; then
  say ""
  say "النسخة الجديدة ماردّتش — بيرجّع القديمة."
  docker compose logs --tail 40 app || true
  if [ -n "$cur" ]; then
    TC_VERSION=previous docker compose up -d --no-build >/dev/null || true
    say "رجعت النسخة القديمة. النسخة الاحتياطية في data/backups/before-update-$stamp.dump"
  fi
  die "التحديث ماكملش."
fi

v="$(curl -fsS "http://127.0.0.1:$PORT/health" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')"
say ""
say "تمام. النظام شغال على نسخة $v."
