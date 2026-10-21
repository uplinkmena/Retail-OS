#!/usr/bin/env bash
# The first run on a shop's own machine. One command, and it refuses to do it twice.
#
# What it does: checks docker, makes the secrets nobody should have to invent, writes .env with them,
# builds and starts the three containers, waits until the app says it is healthy, and prints the address
# and the one password that opens it — once, and into a file the owner is told to keep.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '%s\n' "$*"; }
die() { printf '\n[x] %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || die "محتاج Docker متركّب على الجهاز ده. نزّله من https://docs.docker.com/get-docker/ وبعدين شغّل الأمر ده تاني."
docker compose version >/dev/null 2>&1 || die "نسخة Docker دي قديمة — محتاج docker compose."
docker info >/dev/null 2>&1 || die "Docker مش شغال دلوقتي. شغّله الأول."

# A second install would write new secrets over a shop that already has data behind the old ones.
[ -f .env ] && die "في تركيب موجود هنا خلاص (.env). لو عايز تحدّثه استخدم ./update.sh، ولو عايز تبدأ من الأول امسح المجلد data و .env بإيدك."

rand() { openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
pass() { openssl rand -base64 18 2>/dev/null | tr -d '/+=' | head -c 16 || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

PORT="${PORT:-8080}"
EMAIL="${OWNER_EMAIL:-owner@shop.local}"
OWNER_PASS="$(pass)"
# the address the phones and the tills will type: this machine on the shop's own network
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "${IP:-}" ] || IP="localhost"

# the flash-drive mount only exists where those folders do
COMPOSE_FILE="docker-compose.yml"
if [ -d /media ] || [ -d /run/media ]; then COMPOSE_FILE="docker-compose.yml:compose.removable.yml"; fi

umask 077
cat > .env <<ENV
# UPLINKO Retail OS — إعدادات النسخة المحلية. الملف ده فيه أسرار: مايتبعتش لحد ومايترفعش على النت.
PORT=$PORT
PUBLIC_URL=http://$IP:$PORT
COMPOSE_FILE=$COMPOSE_FILE
TZ=${TZ:-Africa/Cairo}
DB_PASSWORD=$(rand)
JWT_SECRET=$(rand)
SECRET_KEY=$(rand)
BOOTSTRAP_PLATFORM_EMAIL=$EMAIL
BOOTSTRAP_PLATFORM_PASSWORD=$OWNER_PASS
ENV
chmod 600 .env
mkdir -p data/media data/backups data/db data/redis
# The app runs as uid 1000 inside its container, and a bind mount keeps whatever the host says it owns —
# so a folder this machine made for root is a folder the app cannot write a photo or a backup into. On
# Docker Desktop ownership is virtualised and chown has nothing to do, which is why a failure here is a
# warning and not the end: what settles it is the health check a few lines down.
chmod 755 data data/media data/backups
chown -R 1000:1000 data/media data/backups 2>/dev/null || true


say ""
say "[1/3] بيبني النسخة… (المرة الأولى بتاخد شوية)"
docker compose build >/dev/null

say "[2/3] بيشغّل…"
docker compose up -d >/dev/null

say "[3/3] بيستنى النظام يقول إنه جاهز…"
ok=""
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ -z "$ok" ]; then
  body="$(curl -s "http://127.0.0.1:$PORT/health" 2>/dev/null || true)"
  case "$body" in
    *'"media":false'*) die "النظام قايم بس مش قادر يكتب في مجلد الصور — شغّل الأمر ده وبعدين ./install.sh تاني:  sudo chown -R 1000:1000 \"$PWD/data/media\" \"$PWD/data/backups\"" ;;
    *'"db":false'*) docker compose logs --tail 30 db; die "قاعدة البيانات ماردّتش. الرسايل فوق بتقول السبب." ;;
  esac
  docker compose logs --tail 40 app
  die "النظام ماردّش. الرسايل فوق بتقول السبب."
fi

cat > owner-credentials.txt <<TXT
UPLINKO Retail OS — دخول المالك
العنوان : http://$IP:$PORT
الإيميل  : $EMAIL
الباسورد : $OWNER_PASS

غيّر الباسورد ده من جوه النظام، والورقة دي احتفظ بيها في مكان أمان.
TXT
chmod 600 owner-credentials.txt

say ""
say "تمام. النظام شغال."
say "  العنوان : http://$IP:$PORT"
say "  الإيميل  : $EMAIL"
say "  الباسورد : $OWNER_PASS"
say ""
say "الباسورد ده اتكتب كمان في owner-credentials.txt جنب الملف ده — غيّره من جوه النظام واحتفظ بالورقة."
say "النسخ الاحتياطي: افتح «إعدادات المنصة» وشغّل النسخة اليومية، وحطّ فلاشة عليها ملف اسمه UPLINK-BACKUP.txt عشان تتاخد عليها كمان."
case "$COMPOSE_FILE" in
  *removable*) ;;
  *) say "ملاحظة: الجهاز ده مافيهوش /media، فالنسخة على الفلاشة مش مفعّلة هنا — النسخة على القرص والنسخة السحابية شغالين عادي." ;;
esac
