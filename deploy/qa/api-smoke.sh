#!/usr/bin/env bash
# End-to-end API checks for M1 against a THROWAWAY instance (never the live DB):
#   bash deploy/qa/api-smoke.sh http://127.0.0.1:3900 <platform-email> <platform-password>
# Covers: platform login + store creation, forced password change, RBAC, anti-escalation, store isolation,
# module dependencies, branch gating, CSRF, lockout, session revocation, logo upload/serving, audit chain.
set -uo pipefail
B=${1:?base url}; PE=${2:?email}; PP=${3:?password}
T=$(mktemp -d); trap 'rm -rf $T' EXIT
pass=0; fail=0
ok() { pass=$((pass+1)); echo "  ok   $1"; }
bad() { fail=$((fail+1)); echo "  FAIL $1  -> $2"; }
# req <jar> <method> <path> [json] ; sets $CODE and $BODY
req() { local jar=$1 m=$2 p=$3 d=${4:-}; local args=(-s -o $T/body -w '%{http_code}' -b $T/$jar -c $T/$jar -X $m "$B$p" -H "Origin: $B");
  [ -n "$d" ] && args+=(-H 'Content-Type: application/json' --data "$d"); CODE=$(curl "${args[@]}"); BODY=$(cat $T/body); }
expect() { [ "$CODE" = "$2" ] && ok "$1 ($CODE)" || bad "$1" "HTTP $CODE $(echo "$BODY" | head -c 200)"; }
j() { echo "$BODY" | jq -r "$1"; }

echo "== platform"
req p POST /api/v1/platform/auth/login "{\"email\":\"$PE\",\"password\":\"wrong-password\"}"; expect "platform bad password rejected" 401
req p POST /api/v1/platform/auth/login "{\"email\":\"$PE\",\"password\":\"$PP\"}"; expect "platform login" 200
req p GET /api/v1/platform/catalog; expect "catalog" 200; [ "$(j '.templates|length')" -ge 12 ] && ok "12+ business templates" || bad "templates" "$(j '.templates|length')"
mk() { req p POST /api/v1/platform/tenants "{\"template\":\"$1\",\"name\":\"$2\",\"slug\":\"$3\",\"branch\":{\"name\":\"الفرع الرئيسي\",\"city\":\"القاهرة\"},\"owner\":{\"name\":\"مالك $2\",\"username\":\"owner\"}}"; }
mk SUPERMARKET "ماركت QA" qa-market; expect "create supermarket store" 201; MKT=$(j .tenant.id); MPW=$(j .temp_password)
mk SALON "صالون QA" qa-salon; expect "create salon store" 201; SAL=$(j .tenant.id); SPW=$(j .temp_password)
mk GROCERY "مكرر" QA-MARKET; expect "duplicate store link rejected" 409
req p GET "/api/v1/platform/slug-check?slug=admin"; [ "$(j .reason)" = reserved ] && ok "reserved slug refused" || bad "reserved slug" "$BODY"

echo "== store owner: first login"
req m POST /api/v1/auth/login "{\"store\":\"qa-market\",\"username\":\"owner\",\"password\":\"$MPW\"}"; expect "owner login with temp password" 200
[ "$(j .must_change_password)" = true ] && ok "must change temp password" || bad "must_change" "$BODY"
req m GET /api/v1/overview; expect "blocked until password changed" 403
req m POST /api/v1/auth/password "{\"current\":\"$MPW\",\"next\":\"Owner-Pass-2026\"}"; expect "owner changes password" 200
req m GET /api/v1/me; expect "me" 200
[ "$(j '.permissions|length')" -ge 60 ] && ok "owner has all permissions ($(j '.permissions|length'))" || bad "owner perms" "$(j '.permissions|length')"
j '.modules|join(",")' | grep -q weights && ok "supermarket has weights module" || bad "modules" "$(j '.modules')"
req m GET /api/v1/roles; expect "roles" 200
CASHIER_ROLE=$(j '.[]|select(.code=="cashier").id'); MANAGER_ROLE=$(j '.[]|select(.code=="manager").id'); OWNER_ROLE=$(j '.[]|select(.code=="owner").id')

echo "== staff"
req m POST /api/v1/users "{\"name\":\"كاشير واحد\",\"username\":\"cashier1\",\"role_ids\":[\"$CASHIER_ROLE\"],\"all_branches\":true}"; expect "owner adds cashier" 201; CID=$(j .user.id); CPW=$(j .temp_password)
req m POST /api/v1/users "{\"name\":\"مدير\",\"username\":\"manager1\",\"password\":\"Manager-Pass-1\",\"role_ids\":[\"$MANAGER_ROLE\"],\"all_branches\":true}"; expect "owner adds manager with own password" 201; MID=$(j .user.id)
[ "$(j .temp_password)" = null ] && ok "no temp password echoed when one was set" || bad "temp pw" "$BODY"
req m POST /api/v1/users "{\"name\":\"Dup Name\",\"username\":\"CASHIER1\",\"role_ids\":[\"$CASHIER_ROLE\"],\"all_branches\":true}"; expect "duplicate username (case-insensitive) rejected" 409
req m GET "/api/v1/users?q=cashier"; [ "$(j .total)" = 1 ] && ok "search staff" || bad "search" "$BODY"
echo "$BODY" | grep -q password_hash && bad "password hash leaked" "users list" || ok "password hash never returned"
req m PUT /api/v1/users/$CID "{\"name\":\"كاشير أول\",\"username\":\"cashier.one\",\"role_ids\":[\"$CASHIER_ROLE\"],\"all_branches\":true}"; expect "owner renames cashier username" 200

echo "== cashier limits"
req c POST /api/v1/auth/login "{\"store\":\"qa-market\",\"username\":\"cashier.one\",\"password\":\"$CPW\"}"; expect "cashier login (new username)" 200
req c POST /api/v1/auth/password "{\"current\":\"$CPW\",\"next\":\"Cashier-Pass-1\"}"; expect "cashier sets password" 200
req c GET /api/v1/users; expect "cashier cannot list staff" 403
req c POST /api/v1/users "{\"name\":\"Hacker\",\"username\":\"hacker\",\"role_ids\":[\"$OWNER_ROLE\"],\"all_branches\":true}"; expect "cashier cannot create staff" 403
req c PUT /api/v1/modules/delivery '{"enabled":false}'; expect "cashier cannot change modules" 403

echo "== manager anti-escalation"
req g POST /api/v1/auth/login '{"store":"qa-market","username":"manager1","password":"Manager-Pass-1"}'; expect "manager login" 200
req g POST /api/v1/auth/password '{"current":"Manager-Pass-1","next":"Manager-Pass-2"}'; expect "manager changes forced password" 200
req g POST /api/v1/users "{\"name\":\"Owner Two\",\"username\":\"owner2\",\"role_ids\":[\"$OWNER_ROLE\"],\"all_branches\":true}"; expect "manager cannot grant owner role" 403
req g POST /api/v1/roles '{"name":"super","permissions":["modules.manage","role.manage"]}'; expect "manager cannot create role with perms they lack" 403
req g POST /api/v1/users/$(req m GET /api/v1/me >/dev/null; j .user.id)/password '{}'; expect "manager cannot reset owner password" 403
req g POST /api/v1/users "{\"name\":\"كاشير 2\",\"username\":\"cashier2\",\"role_ids\":[\"$CASHIER_ROLE\"],\"all_branches\":true}"; expect "manager can add a cashier" 201

echo "== session revocation"
req m POST /api/v1/users/$CID/status '{"status":"disabled"}'; expect "owner disables cashier" 200
req c GET /api/v1/me; expect "disabled cashier session ends" 401
req c POST /api/v1/auth/login '{"store":"qa-market","username":"cashier.one","password":"Cashier-Pass-1"}'; expect "disabled cashier cannot log in" 401
req m POST /api/v1/users/$CID/status '{"status":"active"}'; expect "owner re-enables cashier" 200
req m POST /api/v1/users/$CID/password '{}'; expect "owner resets cashier password" 200; NPW=$(j .temp_password)
[ ${#NPW} -ge 10 ] && ok "temp password shown once (${#NPW} chars)" || bad "reset" "$BODY"
OWNER_ID=$(req m GET /api/v1/me >/dev/null; j .user.id)
req m POST /api/v1/users/$OWNER_ID/status '{"status":"disabled"}'; expect "owner cannot disable self" 409
req m DELETE /api/v1/users/$OWNER_ID; expect "owner cannot delete self" 409

echo "== branches & modules"
req m POST /api/v1/branches '{"name":"فرع المعادي","city":"القاهرة","phone":"0225550000","address":"شارع 9"}'; expect "supermarket adds second branch" 201; BR2=$(j .id)
req m PUT /api/v1/modules/online_store '{"enabled":false}'; expect "disabling a module others depend on is refused" 409
[ "$(j .error)" = has_dependents ] && ok "dependents listed: $(j '.details.dependents|join(",")')" || bad "deps" "$BODY"
req m PUT /api/v1/modules/online_store '{"enabled":false,"cascade":true}'; expect "cascade disable" 200
req m PUT /api/v1/modules/delivery '{"enabled":true}'; expect "enable delivery pulls dependencies back" 200
echo "$BODY" | jq -r '.changed|join(",")' | grep -q online_store && ok "online_store re-enabled as dependency" || bad "deps on" "$(j .changed)"
req m PUT /api/v1/modules/catalog '{"enabled":false}'; expect "core module cannot be disabled" 409

echo "== isolation between stores"
req s POST /api/v1/auth/login "{\"store\":\"qa-salon\",\"username\":\"owner\",\"password\":\"$SPW\"}"; expect "salon owner login" 200
req s POST /api/v1/auth/password "{\"current\":\"$SPW\",\"next\":\"Salon-Pass-2026\"}"; expect "salon owner password" 200
req s GET /api/v1/users/$CID; expect "salon cannot read supermarket staff by id" 404
req s PUT /api/v1/users/$CID "{\"name\":\"Hijack\",\"username\":\"hijacker\",\"role_ids\":[\"$CASHIER_ROLE\"],\"all_branches\":true}"; expect "salon cannot edit supermarket staff" 404
req s PUT /api/v1/branches/$BR2 '{"name":"hijack"}'; expect "salon cannot edit supermarket branch" 404
req s GET /api/v1/users; [ "$(j .total)" = 1 ] && ok "salon sees only its own staff" || bad "salon users" "$(j .total)"
req s POST /api/v1/branches '{"name":"فرع 2"}'; expect "salon without multi-branch module cannot add a second branch" 403
req s POST /api/v1/templates/apply '{"code":"BARBER"}'; expect "salon switches template to barber" 200

echo "== csrf, media, lockout"
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m -X POST "$B/api/v1/branches" -H 'Origin: https://evil.example' -H 'Content-Type: application/json' --data '{"name":"csrf"}'); BODY=$(cat $T/body); expect "cross-site POST rejected" 403
python3 -c "import zlib,struct,sys
w=h=64; raw=b''.join(b'\\x00'+bytes([200,160,40]*w) for _ in range(h))
c=lambda t,d: struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
sys.stdout.buffer.write(b'\\x89PNG\\r\\n\\x1a\\n'+c(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+c(b'IDAT',zlib.compress(raw))+c(b'IEND',b''))" > $T/logo.png
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m -X POST "$B/api/v1/settings/branding/logo" -H "Origin: $B" -H 'Content-Type: image/png' --data-binary @$T/logo.png); BODY=$(cat $T/body); expect "logo upload" 200
LOGO=$(j .logo_url); CODE=$(curl -s -o /dev/null -w '%{http_code}|%{content_type}' "$B$LOGO"); [ "$CODE" = "200|image/webp" ] && ok "logo served as webp" || bad "logo serve" "$CODE"
printf 'not really an image' > $T/fake.png
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m -X POST "$B/api/v1/settings/branding/logo" -H "Origin: $B" -H 'Content-Type: image/png' --data-binary @$T/fake.png); BODY=$(cat $T/body); expect "fake image rejected" 415
for i in 1 2 3 4 5; do req x POST /api/v1/auth/login '{"store":"qa-market","username":"cashier2","password":"wrong-pass"}'; done
req x POST /api/v1/auth/login '{"store":"qa-market","username":"cashier2","password":"wrong-pass"}'; expect "account locked after 5 failures" 429
req x POST /api/v1/auth/login '{"store":"nope-store","username":"owner","password":"whatever1"}'; expect "unknown store gives the same generic error" 401

echo "== audit"
req m GET /api/v1/audit/verify; [ "$(j .ok)" = true ] && ok "audit chain intact ($(j .checked) rows)" || bad "audit" "$BODY"
req m GET "/api/v1/audit?action=user."; [ "$(j .total)" -ge 5 ] && ok "user actions audited ($(j .total))" || bad "audit users" "$(j .total)"
req m GET "/api/v1/audit?result=denied"; [ "$(j .total)" -ge 5 ] && ok "denied logins audited ($(j .total))" || bad "audit denied" "$(j .total)"

echo "== platform controls"
req p POST /api/v1/platform/tenants/$MKT/status '{"status":"suspended","reason":"QA suspend test"}'; expect "platform suspends store" 200
req m GET /api/v1/me; expect "suspended store staff blocked" 403
req p POST /api/v1/platform/tenants/$MKT/status '{"status":"active","reason":"QA reactivate"}'; expect "platform reactivates store" 200
req m GET /api/v1/me; expect "store works again" 200
req p POST /api/v1/platform/tenants/$MKT/owner-password "{\"user_id\":\"$OWNER_ID\",\"reason\":\"QA forgot password\"}"; expect "platform resets owner password (support)" 200
req m GET /api/v1/me; expect "owner session ended after support reset" 401

echo
echo "RESULT: $pass passed, $fail failed"
[ $fail -eq 0 ]
