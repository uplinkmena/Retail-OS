#!/usr/bin/env bash
# Online activation, end to end, in throwaway containers (nothing live, nothing on the TEST database):
#   a candidate UPLINKO Control (fresh database) on network act-net; the Windows program (EDITION=desktop) on act-net AND on its own
#   database network. The operator makes a customer and a licence on Control; the program activates with the serial over act-net;
#   then the program is cut off from act-net (the line is gone), restarted like a PC switched off and on, and used: it must not care.
# Needs, on web01: this tree at /root/ros-candidate and the UPLINKO Control tree with its /desktop/activate door at /root/ucc-work.
set -uo pipefail
NET=act-net DBNET=act-dbnet W=/root/act-int
FAILED=0
cleanup() { docker rm -f act-ucc act-ucc-db act-ucc-redis act-ros act-ros-db act-ros2 act-ros2-db >/dev/null 2>&1; docker network rm $NET $DBNET >/dev/null 2>&1; rm -rf $W; }
trap 'cleanup; echo "failed=$FAILED"; echo ACT_DONE' EXIT
cleanup; mkdir -p $W; chmod 700 $W
ok() { if [ "$1" = 1 ]; then echo "ok   $2"; else echo "FAIL $2"; FAILED=1; fi; }
jget() { python3 -c "import json,sys
try: d=json.load(sys.stdin)
except Exception: d={}
print($1)"; }

echo "== images"
docker build -q -t uplink-control-center:candidate-updates /root/ucc-work >/dev/null || { echo "control build failed"; exit 1; }
docker build -q --network host -t uplink-retail-os:candidate /root/ros-candidate >/dev/null || { echo "retail build failed"; exit 1; }
docker network create --internal $NET >/dev/null; docker network create --internal $DBNET >/dev/null
APW="$(head -c 24 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 20)Aa9"

echo "== UPLINKO Control, fresh"
docker run -d --name act-ucc-db --network $NET -e POSTGRES_PASSWORD=cand -e POSTGRES_DB=cand --tmpfs /var/lib/postgresql/data:rw,size=512m postgres:16-alpine >/dev/null
docker run -d --name act-ucc-redis --network $NET redis:7-alpine >/dev/null
for _ in $(seq 1 40); do docker exec act-ucc-db pg_isready -q -U postgres && break; sleep 1; done
docker run -d --name act-ucc --network $NET --tmpfs /data/keys -e PORT=3000 -e PUBLIC_URL=http://act-ucc:3000 \
  -e DATABASE_URL=postgres://postgres:cand@act-ucc-db:5432/cand -e REDIS_URL=redis://act-ucc-redis:6379 -e JWT_SECRET="$(head -c 32 /dev/urandom | base64)" \
  -e KEYS_DIR=/data/keys -e BOOTSTRAP_ADMIN_EMAIL=admin@uplink.local -e BOOTSTRAP_ADMIN_PASSWORD="$APW" uplink-control-center:candidate-updates >/dev/null
for _ in $(seq 1 60); do docker exec act-ucc curl -fsS http://localhost:3000/health >/dev/null 2>&1 && break; sleep 1; done
cc() { docker exec act-ucc curl -sS -b /tmp/c.txt -c /tmp/c.txt -H 'content-type: application/json' "$@"; }
docker exec -e APW="$APW" act-ucc sh -c 'curl -sS -c /tmp/c.txt -H "content-type: application/json" -d "{\"email\":\"admin@uplink.local\",\"password\":\"$APW\"}" http://localhost:3000/api/v1/auth/login' >/dev/null

echo "== the operator: a customer and a licence for Retail OS, one machine"
SYS=$(cc -d '{"slug":"retail-os","name":"UPLINKO Retail OS"}' http://localhost:3000/api/v1/systems | jget "d.get('id','')")
TEN=$(cc -d '{"name":"محمصة الخديو","contact_phone":"01011112222"}' http://localhost:3000/api/v1/tenants | jget "d.get('id','')")
LIC=$(cc -d "{\"tenant_id\":\"$TEN\",\"system_id\":\"$SYS\",\"type\":\"annual\",\"max_activations\":1}" http://localhost:3000/api/v1/licenses)
KEY=$(echo "$LIC" | jget "d.get('license_key','')"); LCODE=$(echo "$LIC" | jget "d.get('code','')")
ok "$([ -n "$KEY" ] && echo 1 || echo 0)" "a licence $LCODE with its serial (shown once)"
OTHERSYS=$(cc -d '{"slug":"sadaqa","name":"منصة صدقة"}' http://localhost:3000/api/v1/systems | jget "d.get('id','')")
OKEY=$(cc -d "{\"tenant_id\":\"$TEN\",\"system_id\":\"$OTHERSYS\",\"type\":\"annual\"}" http://localhost:3000/api/v1/licenses | jget "d.get('license_key','')")
docker exec act-ucc curl -s http://localhost:3000/.well-known/uplink-license-keys.json > $W/control-keys.json
ok "$(jget "1 if d.get('keys') else 0" < $W/control-keys.json)" "the program carries Control's public keys (as the real build does)"

start_ros() { # name dbname
  docker run -d --name "$2" --network $DBNET -e POSTGRES_USER=retail -e POSTGRES_PASSWORD=cand -e POSTGRES_DB=retail_os --tmpfs /var/lib/postgresql/data:rw,size=512m postgres:16-alpine >/dev/null
  for _ in $(seq 1 40); do docker exec "$2" pg_isready -q -U retail && break; sleep 1; done
  docker exec "$2" psql -U retail -d retail_os -qc "CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS pg_trgm;"
  docker create --name "$1" --network $DBNET --tmpfs /data:rw,uid=1000,gid=1000 -v $W/control-keys.json:/keys/control-keys.json:ro \
    -e EDITION=desktop -e DATABASE_URL="postgres://retail:cand@$2:5432/retail_os" -e REDIS_URL=memory -e JWT_SECRET=act-jwt-secret-0123456789abcdef0123 \
    -e MEDIA_DIR=/data/media -e BACKUP_DIR=/data/backups -e UPDATES_DIR=/data/updates -e CONTROL_URL=http://act-ucc:3000 -e CONTROL_KEYS_FILE=/keys/control-keys.json \
    -e PUBLIC_URL=http://127.0.0.1:3000 uplink-retail-os:candidate >/dev/null
  docker network connect $NET "$1"
  docker start "$1" >/dev/null
  local s=starting; for _ in $(seq 1 60); do s=$(docker inspect -f "{{.State.Health.Status}}" "$1"); [ "$s" = healthy ] && break; sleep 2; done; echo "   $1: $s"
}
# the setup door answers only on the PC itself, so it is called from inside
ros() { docker exec "$1" curl -sS -H 'content-type: application/json' "${@:2}"; }

echo "== the Windows program, first run"
start_ros act-ros act-ros-db
S=$(ros act-ros http://127.0.0.1:3000/api/v1/setup)
ok "$(echo "$S" | jget "1 if d.get('needed') and d.get('online') and not d.get('activated') else 0")" "first run: not activated, and online activation is offered"
R=$(ros act-ros -d '{"key":"not a serial"}' http://127.0.0.1:3000/api/v1/setup/activate)
ok "$(echo "$R" | jget "1 if 'مكتوب غلط' in (d.get('message_ar') or '') else 0")" "a mistyped serial is named as such: $(echo "$R" | jget "d.get('message_ar')")"
R=$(ros act-ros -d '{"key":"ABCDE-FGHJK-MNPQR-STVWX"}' http://127.0.0.1:3000/api/v1/setup/activate)
ok "$(echo "$R" | jget "1 if 'مش موجود' in (d.get('message_ar') or '') else 0")" "a serial that does not exist: $(echo "$R" | jget "d.get('message_ar')")"
R=$(ros act-ros -d "{\"key\":\"$OKEY\"}" http://127.0.0.1:3000/api/v1/setup/activate)
ok "$(echo "$R" | jget "1 if 'مش موجود' in (d.get('message_ar') or '') else 0")" "a real serial of another product opens nothing"
LOWER=$(echo "$KEY" | tr 'A-Z' 'a-z' | tr -d '-')
R=$(ros act-ros -d "{\"key\":\"$LOWER\"}" http://127.0.0.1:3000/api/v1/setup/activate)
ok "$(echo "$R" | jget "1 if d.get('activated') and d.get('customer')=='محمصة الخديو' else 0")" "the serial (typed in small letters, no dashes) activates it: $(echo "$R" | jget "d.get('customer') or d.get('message_ar')")"
N=$(docker exec act-ucc-db psql -U postgres -d cand -Atc "SELECT count(*) FROM installations i JOIN licenses l ON l.id=i.license_id WHERE l.code='$LCODE' AND i.status='active'")
ok "$([ "$N" = 1 ] && echo 1 || echo 0)" "Control holds this PC under the licence (installations: $N)"

echo "== a second PC with the same one-machine serial"
start_ros act-ros2 act-ros2-db
R=$(ros act-ros2 -d "{\"key\":\"$KEY\"}" http://127.0.0.1:3000/api/v1/setup/activate)
ok "$(echo "$R" | jget "1 if 'خانات التفعيل' in (d.get('message_ar') or '') else 0")" "refused, with the count: $(echo "$R" | jget "d.get('message_ar')")"
docker rm -f act-ros2 act-ros2-db >/dev/null 2>&1

echo "== the line is gone: no Control, and the PC is switched off and on"
docker network disconnect $NET act-ros
R=$(docker exec act-ros sh -c 'curl -s -m 4 -o /dev/null -w "%{http_code}" http://act-ucc:3000/health || echo none')
ok "$([ "$R" != 200 ] && echo 1 || echo 0)" "the PC cannot reach Control any more ($R)"
docker restart act-ros >/dev/null
s=starting; for _ in $(seq 1 60); do s=$(docker inspect -f "{{.State.Health.Status}}" act-ros); [ "$s" = healthy ] && break; sleep 2; done
ok "$([ "$s" = healthy ] && echo 1 || echo 0)" "it starts again with no line"
H=$(ros act-ros http://127.0.0.1:3000/health)
ok "$(echo "$H" | jget "1 if (d.get('license') or {}).get('status')=='ok' else 0")" "the licence is in force with no line: $(echo "$H" | jget "d.get('license')")"
R=$(ros act-ros -d '{"template":"ROASTERY","name":"محمصة الخديو","owner_name":"محمد","phone":"01011112222","password":"Owner-Pass-2026"}' http://127.0.0.1:3000/api/v1/setup/store)
ok "$(echo "$R" | jget "1 if d.get('username') else 0")" "the shop opens with no line"
LOGIN=$(docker exec act-ros sh -c 'curl -sS -c /tmp/j -H "content-type: application/json" -H "Origin: http://127.0.0.1:3000" -d "{\"store\":\"shop\",\"username\":\"01011112222\",\"password\":\"Owner-Pass-2026\"}" http://127.0.0.1:3000/api/v1/auth/login')
ok "$(echo "$LOGIN" | jget "1 if d.get('user') or d.get('ok') or d.get('must_change_password') is not None else 0")" "the owner signs in with no line"
ME=$(docker exec act-ros sh -c 'curl -sS -b /tmp/j http://127.0.0.1:3000/api/v1/me')
ok "$(echo "$ME" | jget "1 if d.get('edition')=='desktop' and (d.get('tenant') or {}).get('name') else 0")" "and works: $(echo "$ME" | jget "(d.get('tenant') or {}).get('name')")"
R=$(ros act-ros -d "{\"code\":\"$KEY\"}" http://127.0.0.1:3000/api/v1/auth/reset/verify)
ok "$(echo "$R" | jget "1 if d.get('ok') and d.get('users') else 0")" "«نسيت كلمة السر؟» accepts the serial with no line"
docker logs act-ros 2>&1 | grep -iE "error|fatal" | grep -viE "update|control|fetch|ECONNREFUSED|ENOTFOUND|EAI_AGAIN" | head -5
