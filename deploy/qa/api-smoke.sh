#!/usr/bin/env bash
# End-to-end API checks for M1 against a THROWAWAY instance (never the live DB):
#   bash deploy/qa/api-smoke.sh http://127.0.0.1:3900 <platform-email> <platform-password>
#   (the 4th argument is the stand-in UPLINK WA from deploy/qa/wa-stub.js; nothing is ever sent to a real phone)
# Covers: platform login + store creation, forced password change, RBAC, anti-escalation, store isolation,
# module dependencies, branch gating, CSRF, lockout, session revocation, logo upload/serving, audit chain,
# the catalogue, stock, the till and the drawer, WhatsApp end to end, and the service side of a shop:
# the diary and its free times, the walk-in queue, packages, repairs, warranties, used devices bought in,
# instalments and returns to a supplier.
set -uo pipefail
B=${1:?base url}; PE=${2:?email}; PP=${3:?password}; WA=${4:-http://retail-qa-wa:3000}
T=$(mktemp -d); trap 'rm -rf $T' EXIT
pass=0; fail=0
ok() { pass=$((pass+1)); echo "  ok   $1"; }
bad() { fail=$((fail+1)); echo "  FAIL $1  -> $2"; }
# req <jar> <method> <path> [json] ; sets $CODE and $BODY
req() { local jar=$1 m=$2 p=$3 d=${4:-}; local args=(-s -o $T/body -w '%{http_code}' -b $T/$jar -c $T/$jar -X $m "$B$p" -H "Origin: $B");
  [ -n "$d" ] && args+=(-H 'Content-Type: application/json' --data "$d"); CODE=$(curl "${args[@]}"); BODY=$(cat $T/body); }
expect() { [ "$CODE" = "$2" ] && ok "$1 ($CODE)" || bad "$1" "HTTP $CODE $(echo "$BODY" | head -c 200)"; }
j() { echo "$BODY" | jq -r "$1"; }
# chk <jq filter> <label> : the filter must be true for the check to pass (numbers come back as strings from pg)
chk() { echo "$BODY" | jq -e "$1" >/dev/null 2>&1 && ok "$2" || bad "$2" "$(echo "$BODY" | head -c 200)"; }
# A date N days from now, written the way the API wants it. busybox date has no "-d +2 days", so the day is
# counted from the epoch, which every date on every image understands.
day_ahead() { date -u -d "@$(( $(date -u +%s) + $1 * 86400 ))" +%F; }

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

echo "== catalogue (M2)"
req m POST /api/v1/auth/login '{"store":"qa-market","username":"owner","password":"Owner-Pass-2026"}' >/dev/null
req m GET /api/v1/catalog/meta; expect "catalogue meta" 200
PIECE=$(j '.units[]|select(.code=="piece").id'); KG=$(j '.units[]|select(.code=="kg").id'); CARTON=$(j '.units[]|select(.code=="carton").id'); CAT1=$(j '.categories[0].id')
[ -n "$PIECE" ] && [ -n "$KG" ] && [ -n "$CARTON" ] && ok "template units seeded (piece, kg, carton)" || bad "units" "$BODY"
G1=5901234123457
req m POST /api/v1/products "{\"name\":\"زيت عباد الشمس 800 مل\",\"base_unit_id\":\"$PIECE\",\"category_id\":\"$CAT1\",\"variants\":[{\"price\":89,\"cost\":74,\"barcodes\":[\"$G1\"]}],\"units\":[{\"unit_id\":\"$CARTON\",\"factor\":12,\"price\":1020,\"barcode\":\"96385074\"}]}"; expect "create product with barcode and carton" 201; P1=$(j .id); V1=$(j '.variants[0].id')
[ "$(j .sku)" != null ] && ok "auto SKU $(j .sku)" || bad "sku" "$BODY"
req m POST /api/v1/products "{\"name\":\"مكرر\",\"base_unit_id\":\"$PIECE\",\"variants\":[{\"price\":1,\"barcodes\":[\"$G1\"]}]}"; expect "same barcode twice in one store refused" 409
req m GET "/api/v1/products?q=$G1"; [ "$(j '.items[0].id')" = "$P1" ] && ok "search by barcode" || bad "search" "$BODY"
req m GET "/api/v1/catalog/scan?code=$G1"; [ "$(j .match)" = barcode ] && ok "scan: product barcode" || bad "scan" "$BODY"
req m GET "/api/v1/catalog/scan?code=96385074"; [ "$(j .match)" = pack ] && [ "$(j .quantity)" = 12 ] && [ "$(j .line_total)" = 1020 ] && ok "scan: carton barcode = 12 pieces for 1020" || bad "pack scan" "$BODY"
req m POST /api/v1/products "{\"kind\":\"service\",\"name\":\"تركيب\",\"base_unit_id\":\"$PIECE\",\"variants\":[{\"price\":50}]}"; expect "supermarket without services module cannot add a service" 403
req m PUT /api/v1/catalog/settings '{"share_global":true,"scale":{"enabled":true,"prefixes":["21"],"plu_length":5,"value_length":5,"mode":"weight"},"product_fields":[{"key":"origin","label":"بلد المنشأ","type":"text","required":false}]}'; expect "catalogue settings: scale barcodes on" 200
req m POST /api/v1/products "{\"name\":\"جبنة بيضاء\",\"base_unit_id\":\"$KG\",\"sold_by_weight\":true,\"scale_plu\":\"123\",\"attributes\":{\"origin\":\"مصر\"},\"variants\":[{\"price\":160}]}"; expect "weighed product with scale PLU" 201
SC=$(python3 -c "b='21'+'00123'+'00450';s=sum(int(d)*(3 if i%2 else 1) for i,d in enumerate(b));print(b+str((10-s%10)%10))")
req m GET "/api/v1/catalog/scan?code=$SC"; [ "$(j .match)" = scale ] && [ "$(j .quantity)" = 0.45 ] && [ "$(j .line_total)" = 72 ] && ok "scale barcode $SC = 0.450 kg = 72.00" || bad "scale" "$BODY"
req m PUT /api/v1/products/$P1 "{\"name\":\"زيت عباد الشمس 800 مل\",\"base_unit_id\":\"$PIECE\",\"category_id\":\"$CAT1\",\"variants\":[{\"id\":\"$V1\",\"price\":95,\"cost\":74,\"barcodes\":[\"$G1\"]}],\"units\":[{\"unit_id\":\"$CARTON\",\"factor\":12,\"price\":1080,\"barcode\":\"96385074\"}]}"; expect "price change" 200
[ "$(j '.price_history[0].field')" = price ] && ok "price history recorded" || bad "history" "$BODY"
req m GET /api/v1/labels/pending; echo "$BODY" | jq -e ".[]|select(.variant_id==\"$V1\")" >/dev/null && ok "changed price waits for a new shelf label" || bad "labels pending" "$BODY"
req m POST /api/v1/labels/items "{\"variant_ids\":[\"$V1\"]}"; [ "$(j '.items[0].barcode')" = "$G1" ] && ok "label data" || bad "label items" "$BODY"
req m POST /api/v1/labels/printed "{\"variant_ids\":[\"$V1\"]}"; expect "labels marked printed" 200
req m GET /api/v1/labels/pending; echo "$BODY" | jq -e ".[]|select(.variant_id==\"$V1\")" >/dev/null && bad "still pending" "$BODY" || ok "no longer pending after printing"

CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m -X POST "$B/api/v1/products/$P1/images" -H "Origin: $B" -H 'Content-Type: image/png' --data-binary @$T/logo.png); BODY=$(cat $T/body); expect "product photo upload" 200
[ "$(j '.submitted_to_catalog[0]')" = "$G1" ] && ok "photo offered to the UPLINK catalogue (real barcode)" || bad "contribution" "$BODY"
PIMG=$(j .product.image_url); CODE=$(curl -s -o /dev/null -w '%{http_code}' "$B$PIMG"); [ "$CODE" = 200 ] && ok "product photo served" || bad "photo serve" "$CODE"
req c POST /api/v1/auth/login "{\"store\":\"qa-market\",\"username\":\"cashier.one\",\"password\":\"$NPW\"}" >/dev/null
req c POST /api/v1/auth/password "{\"current\":\"$NPW\",\"next\":\"Cashier-Pass-9\"}" >/dev/null
req c POST /api/v1/products "{\"name\":\"x1\",\"base_unit_id\":\"$PIECE\",\"variants\":[{\"price\":1}]}"; expect "cashier cannot create products" 403
req c GET "/api/v1/products?q=$G1"; [ "$(j '.items[0].cost')" = null ] && ok "cashier does not see cost" || bad "cost leak" "$BODY"
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/c -X POST "$B/api/v1/products/$P1/images" -H "Origin: $B" -H 'Content-Type: image/png' --data-binary @$T/logo.png); BODY=$(cat $T/body); expect "cashier CAN add a product photo" 200

req p GET /api/v1/platform/catalog/contributions; KID=$(echo "$BODY" | jq -r ".items[]|select(.barcode==\"$G1\").id"); [ -n "$KID" ] && ok "UPLINK sees the pending photo" || bad "contributions" "$BODY"
PENDING_IMG=$(echo "$BODY" | jq -r ".items[]|select(.barcode==\"$G1\").image_url")
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$B$PENDING_IMG"); [ "$CODE" = 404 ] && ok "pending catalogue photo is hidden from the public" || bad "pending public" "$CODE"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -b $T/p "$B$PENDING_IMG"); [ "$CODE" = 200 ] && ok "…but visible to the UPLINK reviewer" || bad "reviewer" "$CODE"
req s GET /api/v1/catalog/meta; SPIECE=$(j '.units[]|select(.code=="piece").id')
req s POST /api/v1/products "{\"name\":\"زيت\",\"base_unit_id\":\"$SPIECE\",\"variants\":[{\"price\":99,\"barcodes\":[\"$G1\"]}]}"; expect "second store adds the same barcode" 201; SP=$(j .id)
[ "$(j .image_url)" = null ] && ok "no photo before UPLINK approval" || bad "leak before approval" "$BODY"
req s GET "/api/v1/catalog/lookup?barcode=$G1"; [ "$(j .global)" = null ] && ok "catalogue empty before approval" || bad "lookup" "$BODY"
req p POST /api/v1/platform/catalog/contributions/$KID/approve '{"name":"زيت عباد الشمس 800 مل"}'; expect "UPLINK approves" 200
[ "$(j .stores_updated)" -ge 1 ] && ok "photo pushed to $(j .stores_updated) store(s)" || bad "approve" "$BODY"
req s GET /api/v1/products/$SP; [ "$(j .image_url)" != null ] && [ "$(j '.media[0].source')" = global ] && ok "second store now shows the catalogue photo" || bad "backfill" "$BODY"
[ "$(j '.variants[0].price')" = "99.00" ] && ok "second store keeps its own price (99, not 95)" || bad "price" "$(j '.variants[0].price')"
req s GET "/api/v1/catalog/lookup?barcode=$G1"; [ "$(j .global.name)" = "زيت عباد الشمس 800 مل" ] && ok "lookup suggests name + photo" || bad "lookup after" "$BODY"
echo "$BODY" | grep -q '"price"' && bad "catalogue exposes a price" "$BODY" || ok "catalogue answer carries no price"
req s GET /api/v1/products/$P1; expect "salon cannot open supermarket product" 404
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/s -X POST "$B/api/v1/products/$P1/images" -H "Origin: $B" -H 'Content-Type: image/png' --data-binary @$T/logo.png); BODY=$(cat $T/body); expect "salon cannot upload to supermarket product" 404
req s POST /api/v1/products "{\"kind\":\"service\",\"name\":\"قص شعر\",\"base_unit_id\":\"$SPIECE\",\"duration_minutes\":30,\"variants\":[{\"price\":120}]}"; expect "barber (services on) adds a service" 201

printf 'الاسم,الباركود,السعر,التكلفة,التصنيف,الوحدة\nأرز مصري 1 كجم,4006381333931,38,31.5,أرز ومكرونة,قطعة\nسكر 1 كجم,,36,,أرز ومكرونة,قطعة\n"زيت عباد الشمس 800 مل",%s,97,,,\n' "$G1" > $T/import.csv
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m -X POST "$B/api/v1/products/import?dry_run=1" -H "Origin: $B" -H 'Content-Type: text/csv' --data-binary @$T/import.csv); BODY=$(cat $T/body); expect "CSV import dry run" 200
[ "$(j .created)" = 2 ] && [ "$(j .updated)" = 1 ] && [ "$(j '.errors|length')" = 0 ] && ok "dry run: 2 new, 1 update, 0 errors" || bad "dry" "$BODY"
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m -X POST "$B/api/v1/products/import?dry_run=0" -H "Origin: $B" -H 'Content-Type: text/csv' --data-binary @$T/import.csv); BODY=$(cat $T/body); expect "CSV import" 200
req m GET "/api/v1/products?q=$(python3 -c 'import urllib.parse;print(urllib.parse.quote("سكر"))')"; [ "$(j .total)" -ge 1 ] && ok "imported product searchable" || bad "import search" "$BODY"
req m GET "/api/v1/catalog/scan?code=$G1"; [ "$(j .unit_price)" = 97 ] && ok "import updated the existing price (97)" || bad "import update" "$BODY"
CODE=$(curl -s -o $T/body -w '%{http_code}' -b $T/m "$B/api/v1/products/export.csv"); head -c 200 $T/body | grep -q "barcode" && [ "$CODE" = 200 ] && ok "CSV export" || bad "export" "$CODE"

echo "== inventory: balances and the ledger"
req m GET /api/v1/inventory/meta; expect "inventory meta" 200; WH1=$(j '.warehouses[0].id')
req m POST /api/v1/warehouses '{"code":"WH-2","name":"مخزن مركزي","kind":"central"}'; expect "create a central warehouse" 201; WH2=$(j .id)
req c POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":5,\"unit_cost\":10}]}"; expect "cashier cannot adjust stock" 403
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"reason\":\"فاتورة مورد QA\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":20,\"unit_cost\":12}]}"; expect "receive 20 pieces at 12" 201
req m GET /api/v1/inventory/stock/$V1; chk '[.levels[]|select((.on_hand|tonumber)==20)]|length == 1' "balance is 20"
chk '[.levels[]|select((.avg_cost//0|tonumber)==12)]|length >= 1' "average cost is 12"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":20,\"unit_cost\":8}]}"; expect "receive 20 more at 8" 201
req m GET /api/v1/inventory/stock/$V1; chk '[.levels[]|select((.avg_cost//0|tonumber)==10)]|length >= 1' "weighted average becomes 10"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"damage\",\"reason\":\"اتكسر في النقل\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":5}]}"; expect "write off 5 damaged" 201
chk '.value|tonumber == 50' "damage valued at the average (50)"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"loss\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":999}]}"; expect "cannot issue more than is on hand" 409
req m GET "/api/v1/inventory/moves?variant_id=$V1"; chk '.items[0].balance_after|tonumber == 35' "ledger shows the running balance (35)"
chk '[.items[]|select(.reason=="damage")]|length == 1' "the damage move is in the ledger"
req m GET "/api/v1/inventory/stock?state=in&warehouse_id=$WH1"; chk '.items|length >= 1' "stock list filters by warehouse"
req m PUT /api/v1/inventory/stock/$V1/reorder "{\"warehouse_id\":\"$WH1\",\"reorder_point\":40,\"reorder_qty\":60}"; expect "set a reorder point" 200
req m GET "/api/v1/inventory/alerts?warehouse_id=$WH1"; chk '.counts.low >= 1' "item below its reorder point shows as running low"
req m GET "/api/v1/inventory/stock?state=low&warehouse_id=$WH1"; chk '.items|length >= 1' "running-low filter"

echo "== inventory: reservations"
req m POST /api/v1/inventory/reservations "{\"warehouse_id\":\"$WH1\",\"variant_id\":\"$V1\",\"qty\":5,\"customer_label\":\"أم محمد\"}"; expect "reserve 5 for a customer" 201; RES=$(j .id)
req m GET "/api/v1/inventory/stock?warehouse_id=$WH1"; chk '[.items[]|select(.reserved|tonumber==5)]|length == 1' "reserved quantity is held"
chk '[.items[]|select(.available|tonumber==30)]|length == 1' "available drops to 30 while on hand stays 35"
req m POST /api/v1/inventory/reservations "{\"warehouse_id\":\"$WH1\",\"variant_id\":\"$V1\",\"qty\":999}"; expect "cannot reserve more than is free" 409
req m DELETE /api/v1/inventory/reservations/$RES; expect "release the reservation" 200

echo "== inventory: transfer between warehouses"
req m POST /api/v1/inventory/transfers "{\"from_warehouse_id\":\"$WH1\",\"to_warehouse_id\":\"$WH2\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":10}],\"send\":true}"; expect "send a transfer" 201; TRF=$(j .id)
req m GET /api/v1/inventory/stock/$V1; chk '[.levels[]|select(.on_hand|tonumber==25)]|length == 1' "source warehouse drops to 25"
chk '[.levels[]|select(.incoming|tonumber==10)]|length == 1' "destination shows 10 incoming, not on hand"
req m POST /api/v1/inventory/transfers "{\"from_warehouse_id\":\"$WH1\",\"to_warehouse_id\":\"$WH1\",\"lines\":[{\"variant_id\":\"$V1\",\"qty\":1}]}"; expect "cannot transfer to the same warehouse" 400
req m GET /api/v1/inventory/transfers/$TRF; TL=$(j '.lines[0].id')
req m POST /api/v1/inventory/transfers/$TRF/receive "{\"lines\":[{\"line_id\":\"$TL\",\"qty_received\":8}]}"; expect "receive 8 of the 10 sent" 200
req m GET /api/v1/inventory/stock/$V1; chk '[.levels[]|select(.on_hand|tonumber==8)]|length == 1' "destination receives 8"
chk '[.levels[]|select(.incoming|tonumber>0)]|length == 0' "nothing stays marked incoming"
req m GET /api/v1/inventory/transfers/$TRF; chk '(.lines[0].qty_sent|tonumber) - (.lines[0].qty_received|tonumber) == 2' "the 2 that never arrived stay on the line"

echo "== inventory: stock count"
req m POST /api/v1/inventory/counts "{\"warehouse_id\":\"$WH2\",\"name\":\"جرد QA\",\"scope\":\"full\"}"; expect "open a count" 201; CNT=$(j .id)
req m POST /api/v1/inventory/counts "{\"warehouse_id\":\"$WH2\",\"scope\":\"full\"}"; expect "only one open count per warehouse" 409
req m POST /api/v1/inventory/counts/$CNT/scan "{\"code\":\"$G1\",\"qty\":6,\"mode\":\"set\"}"; expect "count by scanning a barcode" 200
chk '.counted|tonumber == 6' "scan sets the counted quantity"
req m POST /api/v1/inventory/counts/$CNT/scan '{"code":"96385074","qty":1,"mode":"add"}'; chk '.counted|tonumber == 18' "a carton barcode counts 12 pieces"
req m POST /api/v1/inventory/counts/$CNT/scan "{\"code\":\"$G1\",\"qty\":7,\"mode\":\"set\"}"; expect "correct the count to 7" 200
req m POST /api/v1/inventory/counts/$CNT/post; expect "post the count" 200
chk '.diff_qty|tonumber == -1' "the difference is 8 → 7"
req m GET /api/v1/inventory/stock/$V1; chk '[.levels[]|select(.on_hand|tonumber==7)]|length == 1' "the shelf now says 7"
req m GET "/api/v1/inventory/moves?variant_id=$V1&reason=count"; chk '.items|length == 1' "the count wrote one ledger row"

echo "== inventory: batches and expiry"
req m POST /api/v1/products "{\"name\":\"لبن كامل الدسم\",\"base_unit_id\":\"$PIECE\",\"track_expiry\":true,\"variants\":[{\"price\":40,\"cost\":30,\"barcodes\":[\"5449000000996\"]}]}"; expect "create a product with an expiry date" 201; EV=$(j '.variants[0].id')
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$EV\",\"qty\":5,\"unit_cost\":30}]}"; expect "expiry item needs a batch or a date" 400
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$EV\",\"qty\":10,\"unit_cost\":30,\"batch_no\":\"L-MAR\",\"expires_on\":\"2027-03-01\"},{\"variant_id\":\"$EV\",\"qty\":10,\"unit_cost\":31,\"batch_no\":\"L-JAN\",\"expires_on\":\"2027-01-01\"}]}"; expect "receive two batches" 201
req m GET "/api/v1/inventory/batches?state=all"; chk '[.items[]|select(.batch_no=="L-JAN")]|length == 1' "batches are listed"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"consume\",\"lines\":[{\"variant_id\":\"$EV\",\"qty\":12}]}"; expect "issue 12 pieces" 201
req m GET "/api/v1/inventory/batches?state=all"; chk '[.items[]|select(.batch_no=="L-JAN")]|length == 0' "FEFO emptied the batch that expires first"
chk '[.items[]|select(.batch_no=="L-MAR" and (.qty|tonumber)==8)]|length == 1' "the later batch keeps 8"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$EV\",\"qty\":6,\"unit_cost\":30,\"batch_no\":\"L-OLD\",\"expires_on\":\"2020-01-01\"}]}"; expect "receive an already expired batch" 201
req m GET "/api/v1/inventory/batches?state=expired"; chk '[.items[]|select(.batch_no=="L-OLD")]|length == 1' "expired batches are flagged"; EB=$(j '.items[]|select(.batch_no=="L-OLD").id')
req m POST /api/v1/inventory/batches/write-off "{\"batch_ids\":[\"$EB\"],\"reason\":\"QA expiry\"}"; expect "write off the expired batch" 200
chk '.qty|tonumber == 6' "6 pieces written off"
req m GET "/api/v1/inventory/batches?state=expired"; chk '[.items[]|select(.batch_no=="L-OLD")]|length == 0' "the expired batch is empty afterwards"
req s GET /api/v1/inventory/stock; expect "a store with no inventory module is refused at the door" 403

echo "== inventory: serials / IMEI"
mk ELECTRONICS "موبايلات QA" qa-mobiles; expect "create electronics store" 201; EPW=$(j .temp_password)
req e POST /api/v1/auth/login '{"store":"qa-mobiles","username":"owner","password":"'"$EPW"'"}'; expect "electronics owner login" 200
req e POST /api/v1/auth/password "{\"current\":\"$EPW\",\"next\":\"Mobiles-Pass-1\"}"; expect "electronics owner sets a password" 200
req e GET /api/v1/catalog/meta; EPIECE=$(j '.units[]|select(.code=="piece").id')
req e POST /api/v1/products "{\"name\":\"موبايل QA\",\"base_unit_id\":\"$EPIECE\",\"serial_kind\":\"imei\",\"variants\":[{\"price\":18000,\"cost\":15000}]}"; expect "create a product tracked by IMEI" 201; MV=$(j '.variants[0].id')
req e GET /api/v1/inventory/meta; EWH=$(j '.warehouses[0].id')
req e GET /api/v1/inventory/batches; expect "a store that tracks serials but not expiry is refused batches" 403
req e POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$EWH\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$MV\",\"qty\":2,\"unit_cost\":15000,\"serials\":[\"356938035643809\",\"356938035643810\"]}]}"; expect "receive two phones by IMEI" 201
req e GET "/api/v1/inventory/serials?q=356938035643809"; chk '.items[0].status == "in_stock"' "the IMEI is in stock"; SER=$(j '.items[0].id')
req e POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$EWH\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$MV\",\"qty\":1,\"unit_cost\":15000,\"serials\":[\"356938035643809\"]}]}"; expect "the same IMEI cannot be received twice" 409
req e POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$EWH\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$MV\",\"qty\":2,\"unit_cost\":15000,\"serials\":[\"111111111111111\"]}]}"; expect "quantity must match the number of IMEIs" 400
req e GET /api/v1/inventory/serials/$SER; chk '.moves|length == 1' "the piece has its own history"
req e POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$EWH\",\"kind\":\"damage\",\"reason\":\"وقع من العميل\",\"lines\":[{\"variant_id\":\"$MV\",\"qty\":1,\"serials\":[\"356938035643810\"]}]}"; expect "write off one phone by IMEI" 201
req e GET "/api/v1/inventory/serials?status=scrapped"; chk '[.items[]|select(.serial=="356938035643810")]|length == 1' "the written-off phone leaves stock"
req e GET /api/v1/inventory/stock/$MV; chk '[.levels[]|select(.on_hand|tonumber==1)]|length == 1' "one phone left"
req m GET "/api/v1/inventory/serials?q=356938035643809"; chk '(.items|length) == 0' "another store never sees these IMEIs"

echo "== till: registers and the drawer"
req m GET /api/v1/branches; BR=$(j '.branches[0].id')
req m POST /api/v1/registers "{\"branch_id\":\"$BR\",\"warehouse_id\":\"$WH1\",\"code\":\"K1\",\"name\":\"كاشير ١\"}"; expect "create register" 201; REG1=$(j .id)
req m POST /api/v1/registers "{\"branch_id\":\"$BR\",\"warehouse_id\":\"$WH1\",\"code\":\"K2\",\"name\":\"كاشير ٢\"}"; expect "create a second register" 201; REG2=$(j .id)
req m POST /api/v1/registers "{\"branch_id\":\"$BR\",\"code\":\"k1\",\"name\":\"مكرر\"}"; expect "duplicate register code rejected" 409
req m GET /api/v1/pos/boot; expect "till boots" 200; chk '.registers|length >= 2' "the till sees its registers"
chk '.layout == "scan"' "the supermarket look opens the scan-first till"
req m POST /api/v1/products "{\"name\":\"شيبسي كبير\",\"base_unit_id\":\"$PIECE\",\"variants\":[{\"price\":10,\"cost\":6,\"barcodes\":[\"6221031001234\"]}]}"; expect "create a till test product" 201; TV=$(j '.variants[0].id')
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":100,\"unit_cost\":6}]}"; expect "stock it up" 201
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":1}],\"payments\":[{\"method\":\"cash\",\"amount\":10}]}"; expect "no drawer open, no selling" 409
req m POST /api/v1/pos/shifts "{\"register_id\":\"$REG1\",\"opening_float\":500}"; expect "open a shift" 201; SH1=$(j .id)
req m POST /api/v1/pos/shifts "{\"register_id\":\"$REG1\",\"opening_float\":100}"; expect "one open shift per register" 409

echo "== till: selling"
req m GET "/api/v1/pos/scan?code=6221031001234&register_id=$REG1"; expect "scan a barcode" 200
chk '.unit_price == 10 and .qty == 1' "the scan carries the price and the quantity"
chk '.available == 100' "and what is left on the shelf"
req m GET "/api/v1/pos/scan?code=6221031009999&register_id=$REG1"; expect "an unknown barcode says so" 404
req m POST /api/v1/pos/price "{\"lines\":[{\"variant_id\":\"$TV\",\"qty\":3}],\"discount_pct\":10}"; expect "price preview" 200
chk '.total == 27 and .discount_total == 3' "the preview is the same arithmetic the sale uses"
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":3}],\"payments\":[{\"method\":\"cash\",\"amount\":50}]}"; expect "sell three for 30, paid with 50" 201
chk '.total == 30 and .change_given == 20' "change is worked out for the cashier"; INV1=$(j .id); INVCODE=$(j .code)
req m GET /api/v1/inventory/stock/$TV; chk '[.levels[]|select(.on_hand|tonumber == 97)]|length == 1' "the shelf went down by three"
req m GET "/api/v1/inventory/moves?variant_id=$TV&reason=sale"; chk '(.items|length) == 1 and (.items[0].qty|tonumber) == -3' "the sale is in the stock ledger"
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":1}],\"payments\":[{\"method\":\"cash\",\"amount\":5}]}"; expect "short payment refused" 400
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":999}],\"payments\":[{\"method\":\"cash\",\"amount\":9990}]}"; expect "selling more than the shelf holds refused" 409

echo "== till: discounts need a manager past the limit"
req m PUT /api/v1/pos/settings '{"max_discount_pct":10,"price_override":true,"require_shift":true,"park_hours":24,"receipt_footer":"الاستبدال خلال ١٤ يوم بالفاتورة","layout":"auto"}'; expect "set the discount limit to 10%" 200
req c POST /api/v1/pos/shifts "{\"register_id\":\"$REG2\",\"opening_float\":200}"; expect "cashier opens their own drawer" 201; SH2=$(j .id)
req c POST /api/v1/pos/sales "{\"register_id\":\"$REG2\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":2}],\"discount_pct\":5,\"payments\":[{\"method\":\"cash\",\"amount\":19}]}"; expect "cashier may discount inside the limit" 201
req c POST /api/v1/pos/sales "{\"register_id\":\"$REG2\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":2}],\"discount_pct\":40,\"payments\":[{\"method\":\"cash\",\"amount\":12}]}"; expect "cashier cannot discount past the limit" 403
req c POST /api/v1/pos/authorize '{"username":"owner","password":"wrong","actions":["pos.discount_override"]}'; expect "a wrong manager password authorises nothing" 401
req c POST /api/v1/pos/authorize '{"username":"owner","password":"Owner-Pass-2026","actions":["pos.discount_override"]}'; expect "the manager types their password" 200; AUTH=$(j .token)
req c POST /api/v1/pos/sales "{\"register_id\":\"$REG2\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":2}],\"discount_pct\":40,\"authorization\":\"$AUTH\",\"payments\":[{\"method\":\"cash\",\"amount\":12}]}"; expect "with the manager standing there, it goes through" 201
chk '.total == 12' "40% off two tens is twelve"
req c POST /api/v1/pos/sales "{\"register_id\":\"$REG2\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":1,\"unit_price\":1}],\"payments\":[{\"method\":\"cash\",\"amount\":1}]}"; expect "a cashier cannot type over a price" 403

echo "== till: parking, customers and the credit book"
req c POST /api/v1/pos/park "{\"register_id\":\"$REG2\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":4}],\"label\":\"الست أم محمد\"}"; expect "park a basket" 201; PARK=$(j .id)
req c GET /api/v1/pos/boot; chk '[.parked[]|select(.park_label == "الست أم محمد")]|length == 1' "the parked basket is waiting"
req c GET /api/v1/pos/parked/$PARK; chk '.lines|length == 1' "it can be opened again"
req m GET /api/v1/inventory/stock/$TV; chk '[.levels[]|select((.on_hand|tonumber) == 93)]|length == 1' "parking moved no stock"
req c POST /api/v1/pos/sales "{\"register_id\":\"$REG2\",\"sale_id\":\"$PARK\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":4}],\"payments\":[{\"method\":\"cash\",\"amount\":40}]}"; expect "finish the parked basket" 201
req m POST /api/v1/customers '{"name":"الحاج سيد","phone":"01000000077","credit_limit":300,"tags":[],"status":"active"}'; expect "create a customer" 201; CUST=$(j .id)
req m POST /api/v1/customers '{"name":"مكرر","phone":"01000000077","credit_limit":0,"tags":[],"status":"active"}'; expect "one phone, one customer" 409
req c POST /api/v1/pos/sales "{\"register_id\":\"$REG2\",\"customer_id\":\"$CUST\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":5}],\"payments\":[{\"method\":\"credit\",\"amount\":50}]}"; expect "a cashier cannot sell on credit" 403
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$CUST\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":5}],\"payments\":[{\"method\":\"cash\",\"amount\":20},{\"method\":\"credit\",\"amount\":30}]}"; expect "half cash, half on the account" 201
chk '.credit_total == 30' "thirty went on his account"
req m GET /api/v1/customers/$CUST; chk '.customer.balance == "30.00"' "his balance says so"
chk '[.ledger[]|select(.kind == "sale")]|length == 1' "and the credit book has the entry"
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$CUST\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":40}],\"payments\":[{\"method\":\"credit\",\"amount\":400}]}"; expect "the credit limit holds" 409
req m POST /api/v1/customers/$CUST/payments '{"amount":30,"method":"cash","note":"سدد"}'; expect "collect what he owes" 201
chk '.balance == 0' "the account is clear"
req m POST /api/v1/customers/$CUST/payments '{"amount":10,"method":"cash"}'; expect "cannot collect more than is owed" 400

echo "== till: returns and voids"
req m GET "/api/v1/pos/sales/lookup?code=$INVCODE"; expect "find the sale to return against" 200; RLINE=$(j '.lines[0].id')
req c POST /api/v1/pos/returns "{\"register_id\":\"$REG2\",\"original_sale_id\":\"$INV1\",\"lines\":[{\"line_id\":\"$RLINE\",\"qty\":1}],\"refunds\":[{\"method\":\"cash\",\"amount\":10}]}"; expect "a cashier cannot take returns" 403
req m POST /api/v1/pos/returns "{\"register_id\":\"$REG1\",\"original_sale_id\":\"$INV1\",\"lines\":[{\"line_id\":\"$RLINE\",\"qty\":1}],\"refunds\":[{\"method\":\"cash\",\"amount\":10}]}"; expect "take one back" 201
chk '.code | test("^RET-")' "it gets its own return number"
req m POST /api/v1/pos/returns "{\"register_id\":\"$REG1\",\"original_sale_id\":\"$INV1\",\"lines\":[{\"line_id\":\"$RLINE\",\"qty\":1}],\"refunds\":[{\"method\":\"cash\",\"amount\":99}]}"; expect "the refund has to match what came back" 400
req m POST /api/v1/pos/sales/$INV1/void "{\"register_id\":\"$REG1\",\"reason\":\"محاولة إلغاء بعد مرتجع\"}"; expect "a sale with a return on it cannot be voided" 409
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":2}],\"payments\":[{\"method\":\"cash\",\"amount\":20}]}"; expect "another sale to cancel" 201; INV2=$(j .id)
req c POST /api/v1/pos/sales/$INV2/void "{\"register_id\":\"$REG2\",\"reason\":\"اتسجلت بالغلط\"}"; expect "a cashier cannot void" 403
req m POST /api/v1/pos/sales/$INV2/void "{\"register_id\":\"$REG1\",\"reason\":\"اتسجلت بالغلط\"}"; expect "the owner voids it" 200
req m GET /api/v1/sales/$INV2; chk '.sale.status == "voided"' "and it reads as cancelled"
req m GET /api/v1/pos/sales/$INV1/receipt; expect "the receipt data" 200
chk '.store.name != null and (.lines|length) >= 1 and .footer == "الاستبدال خلال ١٤ يوم بالفاتورة"' "the receipt carries the store, the lines and the footer line"

echo "== till: closing the drawer"
req m GET /api/v1/pos/shifts/$SH1; expect "the shift so far" 200
chk '.totals.expected_cash != null' "the drawer says what it should hold"
req m POST /api/v1/pos/shifts/$SH1/movements '{"kind":"expense","amount":25,"reason":"مياه للفرع"}'; expect "take money out for an expense" 201
req m POST /api/v1/pos/shifts/$SH1/movements '{"kind":"out","amount":999999,"reason":"محاولة"}'; expect "cannot take out more than the drawer holds" 409
req m GET /api/v1/pos/shifts/$SH1; EXPECTED=$(j .totals.expected_cash)
req m POST /api/v1/pos/shifts/$SH1/close "{\"counted_cash\":$EXPECTED}"; expect "count the drawer and close" 200
chk '(.variance|tonumber) == 0' "counted what was expected, so no difference"
req m POST /api/v1/pos/shifts/$SH1/close "{\"counted_cash\":10}"; expect "a closed drawer stays closed" 409
req c GET /api/v1/pos/shifts/$SH1; expect "a cashier cannot read someone else's drawer" 403
req m GET "/api/v1/sales?limit=5"; expect "the sales list" 200; chk '.total >= 5' "every invoice is listed"
req s GET /api/v1/pos/boot; expect "the barber's till boots as well" 200; chk '(.registers|length) == 0' "but it has no register set up yet"

echo "== whatsapp: linking the store's own number"
req m GET /api/v1/whatsapp; expect "the whatsapp page opens before anything is linked" 200
chk '.connection == null' "no number linked yet"
chk '(.events|length) >= 12' "every message the system can send is listed"
chk '[.events[]|select(.key == "credit_charge")][0].enabled == false' "the one that repeats the receipt starts switched off"
chk '[.events[]|select(.key == "sale_receipt")][0].enabled == true' "the receipt starts switched on"
req c GET /api/v1/whatsapp; expect "a cashier cannot open the whatsapp settings" 403
req m PUT /api/v1/whatsapp/connection "{\"api_key\":\"sk_live_definitely_not_valid\",\"base_url\":\"$WA\"}"; expect "a key UPLINK WA refuses is never saved" 400
req m GET /api/v1/whatsapp; chk '.connection == null' "and nothing was written"
req m PUT /api/v1/whatsapp/connection "{\"api_key\":\"sk_test_qa_key_12345\",\"base_url\":\"$WA\",\"sender_phone\":\"01055555555\"}"; expect "link the store's own number" 200
chk '.connection.status == "connected"' "the link reads as connected"
echo "$BODY" | grep -q sk_test_qa_key_12345 && bad "the key came back in the answer" "PUT /whatsapp/connection" || ok "the key is never returned"
req m GET /api/v1/whatsapp; chk '.connection.api_key_hint | test("^sk_test_")' "only the first and last characters of the key are shown"
echo "$BODY" | grep -q webhook_secret && bad "the webhook secret leaked" "GET /whatsapp" || ok "the webhook secret stays on the server"
req m POST /api/v1/whatsapp/verify; expect "check the connection again" 200; chk '.ok == true' "and it answers"
chk '(.issues|length) == 0' "and the account behind the key is allowed to send"

echo "== whatsapp: a key that opens the door but an account that may not send"
req m PUT /api/v1/whatsapp/connection "{\"api_key\":\"sk_test_notready_account\",\"base_url\":\"$WA\"}"; expect "a key for an account with no sending service still links" 200
chk '[.connection.issues[].code] | index("service_not_enabled") != null' "but the screen says the service is not switched on over there"
chk '[.connection.issues[].code] | index("subscription_expired") != null' "and that there is no subscription behind it"
req m POST /api/v1/whatsapp/test '{"phone":"01055555555"}'; expect "a test is refused up front instead of failing quietly later" 409
chk '.message_ar | test("مش مفعّلة")' "and it says what to switch on in UPLINK WA"
req m PUT /api/v1/whatsapp/connection "{\"api_key\":\"sk_test_qa_key_12345\",\"base_url\":\"$WA\",\"sender_phone\":\"01055555555\"}"; expect "back to the working key" 200
chk '(.connection.issues|length) == 0' "and the warning is gone"

echo "== whatsapp: wording"
req m PUT /api/v1/whatsapp/templates/sale_receipt '{"body":"{{store}} — {{nope}}","enabled":true}'; expect "a variable the event never fills is refused" 400
req m PUT /api/v1/whatsapp/templates/sale_receipt '{"body":"فاتورة {{code}} من {{store}}\nالإجمالي {{total}} {{currency}}\nالخصم {{discount}} {{currency}}","enabled":true}'; expect "edit the receipt wording" 200
req m POST /api/v1/whatsapp/preview '{"event":"sale_receipt"}'; expect "preview the wording with sample values" 200
chk '.text | test("ماركت QA")' "the preview carries the store's own name"
req c PUT /api/v1/whatsapp/templates/sale_receipt '{"body":"x","enabled":true}'; expect "a cashier cannot rewrite a template" 403
req m POST /api/v1/whatsapp/templates/sale_receipt/reset; expect "put the original wording back" 200
req m PUT /api/v1/whatsapp/templates/sale_receipt '{"body":"فاتورة {{code}} من {{store}}\nالإجمالي {{total}} {{currency}}\nالخصم {{discount}} {{currency}}","enabled":true}'; expect "edit it again for the send test" 200

echo "== whatsapp: settings"
req m PUT /api/v1/whatsapp/settings '{"owner_phones":["01012345678"],"quiet":{"enabled":false,"from":"22:00","to":"09:00"},"daily_report":{"enabled":false,"time":"21:00"},"alerts":{"low_stock":true,"expiry":true,"shift_variance":true}}'; expect "save the messaging settings" 200
chk '.settings.owner_phones[0] == "+201012345678"' "the owner number is stored the way whatsapp addresses it"
req m PUT /api/v1/whatsapp/settings '{"owner_phones":["01012345678"],"quiet":{"enabled":true,"from":"22:00","to":"22:00"},"daily_report":{"enabled":false,"time":"21:00"},"alerts":{"low_stock":true,"expiry":true,"shift_variance":true}}'; expect "quiet hours that begin and end together are refused" 400
req m PUT /api/v1/whatsapp/settings '{"owner_phones":["مش رقم"],"quiet":{"enabled":false,"from":"22:00","to":"09:00"},"daily_report":{"enabled":false,"time":"21:00"},"alerts":{"low_stock":true,"expiry":true,"shift_variance":true}}'; expect "a phone that is not a phone is refused" 400

echo "== whatsapp: a sale sends its receipt"
req m POST /api/v1/pos/shifts "{\"register_id\":\"$REG1\",\"opening_float\":300}"; expect "open a drawer again for the receipt test" 201; SH3=$(j .id)
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$CUST\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":2}],\"payments\":[{\"method\":\"cash\",\"amount\":20}]}"; expect "sell to a customer who has a mobile number" 201; WSALE=$(j .id)
wait_status() { for _ in $(seq 1 30); do req m GET "/api/v1/whatsapp/messages?event=$1&limit=1"; [ "$(j '.items[0].status')" = "$2" ] && { ok "$3"; return 0; }; sleep 1; done; bad "$3" "$(echo "$BODY" | head -c 200)"; }
wait_status sale_receipt sent "the receipt actually left the building"
chk '.items[0].to_phone == "+201000000077"' "it went to his number in international form"
chk '.items[0].body | test("فاتورة INV-")' "with the wording the store wrote"
chk '(.items[0].body | test("الخصم")) == false' "and no empty discount line on a sale without a discount"
req m GET "/api/v1/whatsapp/messages?event=sale_receipt&limit=1"; WMSG=$(j '.items[0].id')
req c GET "/api/v1/whatsapp/messages?limit=1"; expect "a cashier cannot read the message log" 403

echo "== whatsapp: a number whatsapp refuses fails once, not five times"
req m POST /api/v1/customers '{"name":"رقم غلط","phone":"01099999999","credit_limit":0,"tags":[],"status":"active"}'; expect "a customer whose number will be refused" 201; BADC=$(j .id)
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$BADC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":1}],\"payments\":[{\"method\":\"cash\",\"amount\":10}]}"; expect "sell to them anyway" 201
for _ in $(seq 1 30); do req m GET "/api/v1/whatsapp/messages?status=failed&limit=1"; [ "$(j '.items[0].error_code')" = invalid_phone ] && break; sleep 1; done
chk '.items[0].error_code == "invalid_phone"' "the failure is recorded with the provider's own reason"
chk '.items[0].attempts == 1' "and it was not retried five times for a number that will never work"
FAILED=$(j '.items[0].id')
req m GET /api/v1/notifications; expect "the notification centre" 200
chk '[.items[]|select(.kind == "message_failed")]|length >= 1' "the store is told inside the app that a message did not arrive"
req m POST /api/v1/whatsapp/messages/$FAILED/retry; expect "a failed message can be sent again by hand" 200
req m POST /api/v1/whatsapp/messages/$WMSG/retry; expect "a message that already went out cannot be re-sent" 409
req m POST /api/v1/notifications/read '{"all":true}'; expect "mark the notifications read" 200
req m GET /api/v1/notifications; chk '.unread == 0' "and the bell goes quiet"

echo "== whatsapp: sending one on purpose"
req m POST /api/v1/whatsapp/send "{\"event\":\"order_ready\",\"sale_id\":\"$WSALE\",\"note\":\"تحت أمرك\",\"preview\":true}"; expect "read the message before sending it" 200
chk '.body | test("تحت أمرك")' "the note the clerk typed is in it"
chk '.to == "+201000000077"' "and it is addressed to the customer on the invoice"
req m POST /api/v1/whatsapp/send "{\"event\":\"order_ready\",\"sale_id\":\"$WSALE\",\"note\":\"تحت أمرك\"}"; expect "send «your order is ready»" 200
req m POST /api/v1/whatsapp/send "{\"event\":\"sale_return\",\"sale_id\":\"$WSALE\"}"; expect "a message the system owns cannot be sent by hand" 409
req c POST /api/v1/whatsapp/send "{\"event\":\"order_ready\",\"sale_id\":\"$WSALE\"}"; expect "a cashier cannot send messages by hand" 403
req m POST /api/v1/whatsapp/test '{"phone":"01055555555"}'; expect "send a test message" 200
req m POST /api/v1/whatsapp/test '{"phone":"-- -- --"}'; expect "a test to something that is not a number goes nowhere" 409

echo "== whatsapp: the owner's own report"
req m GET /api/v1/whatsapp/report; expect "today's report as the owner will read it" 200
chk '.figures.invoices >= 1 and (.text | test("المبيعات"))' "it counts today's invoices and reads like a report"
req m POST /api/v1/whatsapp/report/send '{}'; expect "send it now" 200
req m POST /api/v1/whatsapp/report/send '{}'; expect "the same day never goes out twice" 409

echo "== whatsapp: the open door is shut"
req x POST /api/v1/wa/webhook/$MKT '{"event":"message.sent","data":{"message_id":"x"}}'; expect "an unsigned delivery receipt is refused" 401
req x POST /api/v1/wa/webhook/00000000-0000-0000-0000-000000000000 '{"event":"message.sent"}'; expect "a receipt for a store that never linked anything is refused" 404
req s GET /api/v1/whatsapp; expect "the salon has its own whatsapp page" 200
chk '.connection == null' "one store's linked number is never another store's"
req s GET "/api/v1/whatsapp/messages?limit=5"; chk '.total == 0' "and it sees none of the market's messages"

echo "== whatsapp: unlinking"
req m DELETE /api/v1/whatsapp/connection; expect "unlink the number" 200
req m GET /api/v1/whatsapp; chk '.connection == null' "and the store is back to having none"
req m POST /api/v1/whatsapp/test '{"phone":"01055555555"}'; expect "with nothing linked, nothing is queued" 409

echo "== orders: what the shop sets up"
# the customer signs in with a code from the shop's own whatsapp, so the link goes back up first
req m PUT /api/v1/whatsapp/connection "{\"api_key\":\"sk_test_qa_key_12345\",\"base_url\":\"$WA\",\"sender_phone\":\"01055555555\"}"; expect "the shop's whatsapp is linked again" 200
req m PUT /api/v1/modules/pickup '{"enabled":true}'; expect "collection is switched on" 200
req m GET /api/v1/orders/meta; expect "the board's own lists" 200; ORDWH=$(j '.branches[0].warehouse_id')
chk '.branches[0].warehouse_name != null' "each branch says which shelf its orders come out of"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$ORDWH\",\"kind\":\"receive\",\"reason\":\"بضاعة للطلبات\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":60,\"unit_cost\":6}],\"post\":true}"; expect "receive stock onto that shelf" 201
req m PUT /api/v1/settings/orders '{"accepting":true,"min_order":20,"pickup_minutes":30,"delivery_minutes":45,"auto_confirm":false}'; expect "set how orders are taken" 200
req m POST /api/v1/delivery-zones '{"name":"المعادي","fee":20,"min_order":50,"free_over":300,"eta_minutes":45,"sort":0,"status":"active"}'; expect "add a delivery area" 201; ZONE=$(j .id)
req c POST /api/v1/delivery-zones '{"name":"محاولة","fee":5,"min_order":0,"sort":0,"status":"active"}'; expect "a cashier cannot invent areas" 403
req m GET /api/v1/delivery-zones; chk '(.items|length) == 1' "the area is listed"

echo "== orders: the shop front the customer sees"
req x GET /api/v1/shop/qa-market; expect "the shop opens by its own link, with no account" 200
chk '.name == "ماركت QA" and .delivery == true and (.zones|length) == 1' "with its own name, its areas and what it does"
echo "$BODY" | grep -q settings && bad "store settings leaked to the public" "GET /shop" || ok "nothing private is on the shop front"
req x GET /api/v1/shop/qa-salon; expect "a store without online ordering has no shop front" 404
req x GET /api/v1/shop/nope-nope; expect "an unknown link is just not found" 404
req x GET /api/v1/shop/qa-market/manifest.webmanifest; expect "the phone can install it as the shop's own app" 200
chk '.name == "ماركت QA" and (.start_url | test("/s/qa-market"))' "and the icon opens that shop"
req x GET "/api/v1/shop/qa-market/catalog?limit=5"; expect "the shelf" 200
chk '(.items|length) >= 1 and (.items[0]|has("in_stock"))' "with prices and whether each thing is actually there"
req x POST /api/v1/shop/qa-market/price "{\"type\":\"pickup\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":3}]}"; expect "the basket is priced by the server" 200
chk '.total == 30 and .delivery_fee == 0' "collection costs what the goods cost"
req x POST /api/v1/shop/qa-market/price "{\"type\":\"delivery\",\"zone_id\":\"$ZONE\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":3}]}"; expect "below the area minimum it is refused here, not at the door" 400
req x POST /api/v1/shop/qa-market/price "{\"type\":\"delivery\",\"zone_id\":\"$ZONE\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":6}]}"; expect "a basket that clears the minimum" 200
chk '.delivery_fee == 20 and .total == 80' "the trip is added from the store's own table"
req x POST /api/v1/shop/qa-market/orders "{\"type\":\"pickup\",\"branch_id\":\"$BR\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":3}]}"; expect "a stranger cannot order" 401

echo "== orders: the customer signs in on their own phone"
req k POST /api/v1/shop/qa-market/login/start '{"phone":"not a phone"}'; expect "a number that is not a number" 400
req k POST /api/v1/shop/qa-market/login/start '{"phone":"01099887766","name":"منى العميلة"}'; expect "ask for a code" 200; PEND=$(j .pending_id)
chk '.phone == "+201099887766"' "addressed the way whatsapp addresses it"
req k POST /api/v1/shop/qa-market/login/verify "{\"pending_id\":\"$PEND\",\"code\":\"000000\"}"; expect "a wrong code opens nothing" 400
req k POST /api/v1/shop/qa-market/login/verify "{\"pending_id\":\"$PEND\",\"code\":\"123456\"}"; expect "the right code signs her in" 200; SHOPPER=$(j .customer.id)
req k GET /api/v1/shop/qa-market/me; expect "her own page" 200
chk '.customer.phone == "+201099887766"' "the account is the number she proved"
req k POST /api/v1/shop/qa-market/addresses '{"street":"شارع ٩ المعادي","building":"12","floor":"3","landmark":"جنب الصيدلية","zone_id":"'"$ZONE"'"}'; expect "she saves an address" 201; ADDR=$(j .id)

echo "== orders: she orders, the shop works it, she gets it"
req k POST /api/v1/shop/qa-market/orders "{\"type\":\"delivery\",\"branch_id\":\"$BR\",\"address_id\":\"$ADDR\",\"note\":\"من غير أكياس\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":6}]}"; expect "she places a delivery order" 201; ORD=$(j .order.id); ORDCODE=$(j .order.code)
chk '(.order.total|tonumber) == 80 and (.order.delivery_fee|tonumber) == 20' "priced by the server, not by her phone"
chk '.order.status == "placed"' "and it starts as a new order"
req k GET /api/v1/shop/qa-market/orders/$ORD; chk '.order.address.landmark == "جنب الصيدلية"' "the address is copied onto it"
echo "$BODY" | grep -q staff_note && bad "an internal note reached the customer" "GET order" || ok "the shop's own notes stay in the shop"
req m GET "/api/v1/orders?status=open"; expect "the counter sees it" 200; chk '[.items[]|select(.code == "'"$ORDCODE"'")]|length == 1' "on the board"
req m POST /api/v1/orders/$ORD/status '{"status":"ready"}'; expect "the board will not skip a step" 409
req m POST /api/v1/orders/$ORD/status '{"status":"confirmed"}'; expect "the shop confirms it" 200
req m GET /api/v1/inventory/stock/$TV; chk '[.levels[]|select(.warehouse_id == "'"$ORDWH"'")][0].reserved == "6.0000"' "confirming holds the goods for her"
req m POST /api/v1/orders/$ORD/status '{"status":"ready"}'; expect "it is ready" 200
req m POST /api/v1/orders/$ORD/status '{"status":"out_for_delivery"}'; expect "it cannot leave without a driver" 409
req m GET /api/v1/roles; DRIVER_ROLE=$(j '.[]|select(.code=="delivery_agent").id')
[ -n "$DRIVER_ROLE" ] && ok "the delivery-agent role exists out of the box" || bad "delivery agent role" "$BODY"
req m POST /api/v1/users "{\"name\":\"محمود المندوب\",\"username\":\"driver1\",\"password\":\"Driver-Pass-1\",\"role_ids\":[\"$CASHIER_ROLE\"],\"all_branches\":true}"; expect "add someone to drive" 201; DRV=$(j .user.id)
req m POST /api/v1/orders/$ORD/assign "{\"driver_id\":\"$DRV\"}"; expect "assign him" 200
req m POST /api/v1/orders/$ORD/status '{"status":"out_for_delivery"}'; expect "and out it goes" 200
req m POST /api/v1/orders/$ORD/complete '{"payments":[{"method":"cash","amount":100}]}'; expect "he hands it over at the door" 200
chk '.sale.code | test("^INV-")' "which writes a real invoice"
chk '.sale.change_given == 20' "with the change worked out"
req m GET /api/v1/inventory/stock/$TV; chk '[.levels[]|select(.warehouse_id == "'"$ORDWH"'")][0].reserved == "0.0000"' "the hold is gone"
req m GET /api/v1/orders/$ORD; chk '.order.status == "completed" and .order.sale_id != null' "and the order points at its invoice"
chk '[.events[]|.status] as $s | ($s[0] == "placed") and ($s[-1] == "completed") and (($s|index("out_for_delivery")) != null)' "the timeline kept every step, in order"
chk '[.events[]|select(.note != null and (.note|test("المندوب")))]|length == 1' "including who it was given to"

echo "== orders: the driver's own screen and his cash"
req d POST /api/v1/auth/login '{"store":"qa-market","username":"driver1","password":"Driver-Pass-1"}'; expect "the driver logs in" 200
req d POST /api/v1/auth/password '{"current":"Driver-Pass-1","next":"Driver-Pass-2"}'; expect "and sets his password" 200
req d GET /api/v1/driver/runs; expect "without the delivery permission there is no driver screen" 403
req m PUT /api/v1/users/$DRV "{\"name\":\"محمود المندوب\",\"username\":\"driver1\",\"role_ids\":[\"$DRIVER_ROLE\"],\"all_branches\":true}"; expect "give him the delivery-agent role" 200
req d GET /api/v1/me; expect "changing what he may do ends his session" 401
req d POST /api/v1/auth/login '{"store":"qa-market","username":"driver1","password":"Driver-Pass-2"}'; expect "he logs in again" 200
req d GET /api/v1/driver/runs; expect "now he has a screen" 200
req d GET /api/v1/driver/cash; chk '.balance == 80' "the cash he took at the door is on his name, whoever pressed the button"
req d POST /api/v1/driver/cash/handover '{"amount":500}'; expect "he cannot hand in more than he is holding" 409
req d POST /api/v1/driver/cash/handover "{\"amount\":80,\"register_id\":\"$REG1\"}"; expect "he hands it in to an open drawer" 201
req d GET /api/v1/driver/cash; chk '.balance == 0' "and his name is clear"
req m GET /api/v1/pos/shifts/$SH3; chk '(.totals.cash_in|tonumber) >= 80' "the drawer counts it as money that came in"
req d GET /api/v1/orders; expect "he can read the board" 200
req d POST /api/v1/orders/$ORD/status '{"status":"confirmed"}'; expect "but he cannot work an order himself" 403

echo "== orders: collection, the code, and «أنا وصلت»"
req k POST /api/v1/shop/qa-market/orders "{\"type\":\"pickup\",\"branch_id\":\"$BR\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":3}]}"; expect "she orders a collection" 201; PICK=$(j .order.id)
req k POST /api/v1/shop/qa-market/orders/$PICK/arrived; expect "she cannot be outside before it is confirmed" 409
req m POST /api/v1/orders/$PICK/status '{"status":"confirmed"}'; expect "the shop confirms it" 200
req k POST /api/v1/shop/qa-market/orders/$PICK/arrived; expect "she presses «أنا وصلت»" 200
req m GET /api/v1/orders/$PICK; chk '.order.arrived_at != null' "and the counter can see she is at the door"
req m POST /api/v1/orders/$PICK/status '{"status":"ready"}'; expect "it is ready" 200; PCODE=$(j .pickup_code)
[ -n "$PCODE" ] && ok "a collection gets a code to read out" || bad "pickup code" "$BODY"
req m POST /api/v1/orders/$PICK/complete "{\"payments\":[{\"method\":\"cash\",\"amount\":30}],\"register_id\":\"$REG1\",\"pickup_code\":\"0000\"}"; expect "the wrong code hands over nothing" 400
req m POST /api/v1/orders/$PICK/complete "{\"payments\":[{\"method\":\"cash\",\"amount\":30}],\"register_id\":\"$REG1\",\"pickup_code\":\"$PCODE\"}"; expect "the right code hands it over" 200
req k GET /api/v1/shop/qa-market/orders/$PICK; chk '.order.status == "completed"' "and she sees it done"
req k POST /api/v1/shop/qa-market/orders/$PICK/reorder; expect "she can order the same again" 200
chk '(.lines|length) == 1' "with the same basket"
req k POST /api/v1/shop/qa-market/orders/$PICK/cancel '{}'; expect "but she cannot cancel something already handed over" 409

echo "== orders: what belongs to whom"
req k GET /api/v1/shop/qa-market/orders; expect "she sees her own orders" 200; chk '.total == 2' "both of them"
req s POST /api/v1/shop/qa-market/login/start '{"phone":"01055443322"}'; expect "another customer asks for a code" 200; PEND2=$(j .pending_id)
req s POST /api/v1/shop/qa-market/login/verify "{\"pending_id\":\"$PEND2\",\"code\":\"123456\"}"; expect "and signs in" 200
req s GET /api/v1/shop/qa-market/orders/$ORD; expect "he cannot read her order" 404
req s GET /api/v1/shop/qa-market/orders; chk '.total == 0' "and his own list is his own"
req s POST /api/v1/shop/qa-market/logout; expect "he signs out" 200
req s GET /api/v1/shop/qa-market/me; expect "and the door closes behind him" 401

echo "== loyalty: the shop sets its own rules"
req m PUT /api/v1/modules/loyalty '{"enabled":true}'; expect "points are switched on" 200
req m PUT /api/v1/modules/promotions '{"enabled":true}'; expect "coupons are switched on" 200
req m PUT /api/v1/modules/referrals '{"enabled":true}'; expect "invites are switched on" 200
req m PUT /api/v1/modules/reviews '{"enabled":true}'; expect "reviews are switched on" 200
req m PUT /api/v1/modules/customer_requests '{"enabled":true}'; expect "the request centre is switched on" 200
req m PUT /api/v1/modules/back_in_stock '{"enabled":true}'; expect "the waiting list is switched on" 200
LOY='{"enabled":true,"earn_per_currency":1,"point_value":0.1,"min_redeem":50,"max_redeem_pct":50,"expiry_months":12,"tiers":[{"key":"bronze","name":"برونزي","min_points":0,"earn_multiplier":1,"discount_pct":0},{"key":"silver","name":"فضي","min_points":100,"earn_multiplier":1,"discount_pct":5}],"referral":{"enabled":true,"referrer_points":200,"referee_points":100,"min_first_order":50}}'
req c PUT /api/v1/settings/loyalty "$LOY"; expect "a cashier cannot rewrite the programme" 403
req m PUT /api/v1/settings/loyalty "$LOY"; expect "the owner sets how points are earned and spent" 200
req m PUT /api/v1/settings/loyalty '{"enabled":true,"earn_per_currency":1,"point_value":0.1,"min_redeem":50,"max_redeem_pct":50,"expiry_months":12,"tiers":[{"key":"bronze","name":"برونزي","min_points":0,"earn_multiplier":1,"discount_pct":0},{"key":"bronze","name":"مكرر","min_points":5,"earn_multiplier":1,"discount_pct":0}],"referral":{"enabled":true,"referrer_points":1,"referee_points":1,"min_first_order":0}}'; expect "two tiers cannot share one code" 400
req m GET /api/v1/loyalty; expect "the programme's own page" 200
chk '.settings.enabled == true and (.tiers|length) == 2' "with its rules and its tiers"

echo "== loyalty: a sale pays points, and points pay for a sale"
req m POST /api/v1/customers '{"name":"هدى الوفية","phone":"01033221100","tags":[],"credit_limit":0,"status":"active"}'; expect "a customer worth knowing" 201; LOYC=$(j .id)
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":20}],\"payments\":[{\"method\":\"cash\",\"amount\":200}]}"; expect "she buys" 201; LSALE=$(j .id)
req m GET /api/v1/customers/$LOYC/points; expect "her points page" 200
chk '(.customer.points|tonumber) == 200' "the invoice paid her points"
chk '.customer.tier_name == "فضي"' "and moved her up a tier"
chk '[.entries[]|select(.kind=="earn")]|length == 1' "written once in a ledger"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}]}"; expect "the till asks what this basket really costs" 200
chk '.allowance.tier.pct == 5 and (.allowance.total|tonumber) == 5' "her tier comes off without anyone deciding it"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}],\"redeem_points\":20}"; expect "below the minimum redemption" 400
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}],\"redeem_points\":9999}"; expect "more points than she owns" 409
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}],\"redeem_points\":100}"; expect "points with nobody to take them from" 400
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}],\"redeem_points\":100,\"payments\":[{\"method\":\"cash\",\"amount\":100}]}"; expect "she pays partly with points" 201; RSALE=$(j .id)
chk '(.total|tonumber) == 85' "the tier and the points both came off the same basket"
req m GET /api/v1/customers/$LOYC/points; chk '(.customer.points|tonumber) == 185' "spent points leave, earned points arrive"
chk '[.entries[]|select(.kind=="redeem")]|length == 1' "and the spending is a line anyone can read"
req m POST /api/v1/pos/sales/$RSALE/void "{\"register_id\":\"$REG1\",\"reason\":\"QA: طلعت غلط\"}"; expect "the invoice is voided" 200
req m GET /api/v1/customers/$LOYC/points; chk '(.customer.points|tonumber) == 200' "which gives her points back exactly"

echo "== loyalty: coupons are a promise with a ceiling and a date"
req m POST /api/v1/coupons '{"code":"QA WELCOME","kind":"percent","value":10,"channels":["pos"]}'; expect "a code with a space in it" 400
req c POST /api/v1/coupons '{"code":"CASHIER","kind":"percent","value":90,"channels":["pos"]}'; expect "a cashier cannot mint coupons" 403
req m POST /api/v1/coupons '{"code":"QAWELCOME","name":"ترحيب","kind":"percent","value":10,"max_discount":8,"min_order":50,"usage_limit":2,"per_customer_limit":1,"channels":["pos","online"],"status":"active"}'; expect "the shop makes a coupon" 201; CPN=$(j .id)
req m POST /api/v1/coupons '{"code":"qawelcome","kind":"amount","value":5,"channels":["pos"]}'; expect "the same code twice, in any case" 409
req m POST /api/v1/coupons/check "{\"code\":\"QAWELCOME\",\"goods\":30}"; expect "under the coupon's minimum" 400
req m POST /api/v1/coupons/check "{\"code\":\"NOPE\",\"goods\":300}"; expect "a code nobody made" 404
req m POST /api/v1/coupons/check "{\"code\":\"QAWELCOME\",\"goods\":300}"; expect "a basket that clears it" 200
chk '(.discount|tonumber) == 8' "the ceiling holds the percentage down"
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}],\"coupon_code\":\"QAWELCOME\",\"payments\":[{\"method\":\"cash\",\"amount\":100}]}"; expect "she uses it at the till" 201
chk '(.total|tonumber) == 87' "on top of the tier she already had"
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"customer_id\":\"$LOYC\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":10}],\"coupon_code\":\"QAWELCOME\",\"payments\":[{\"method\":\"cash\",\"amount\":100}]}"; expect "the same person cannot use it twice" 409
req m GET /api/v1/coupons/$CPN; chk '(.coupon.used_count|tonumber) == 1' "and every use is counted"
chk '(.uses|length) == 1 and .uses[0].sale_code != null' "with the invoice it was used on"

echo "== loyalty: gifts, invites and the customer's own voice"
req c POST /api/v1/customers/$LOYC/points '{"points":50,"reason":"QA اعتذار","notify":false}'; expect "a cashier cannot hand out points" 403
req m POST /api/v1/customers/$LOYC/points '{"points":50,"reason":"QA اعتذار عن تأخير","notify":false}'; expect "a manager can" 201
chk '(.balance|tonumber) >= 250' "and the balance moves"
req m POST /api/v1/customers/$LOYC/points '{"points":0,"reason":"QA لا شيء"}'; expect "a gift of nothing is refused" 400
req m POST /api/v1/customers/$LOYC/coupon '{"kind":"percent","value":15,"days":30,"reason":"QA هدية","notify":false}'; expect "a coupon made for one person" 201; GIFTCODE=$(j .code)
req s POST /api/v1/shop/qa-market/login/start '{"phone":"01055443322"}'; expect "the other customer signs in again" 200; PEND3=$(j .pending_id)
req s POST /api/v1/shop/qa-market/login/verify "{\"pending_id\":\"$PEND3\",\"code\":\"123456\"}"; expect "and is back on his phone" 200
req k POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$TV\",\"qty\":1}],\"payments\":[{\"method\":\"cash\",\"amount\":10}]}"; expect "a customer is not staff" 401
req k GET /api/v1/shop/qa-market/loyalty; expect "she reads her own points" 200
chk '.enabled == true and (.points|tonumber) >= 0' "balance, tier and what it is worth"
req k GET /api/v1/shop/qa-market/referral; expect "and gets her own invite code" 200; INVITE=$(j .code)
chk '(.code|length) >= 5' "a code worth sending"
req k POST /api/v1/shop/qa-market/referral/use "{\"code\":\"$INVITE\"}"; expect "she cannot invite herself" 400
req s POST /api/v1/shop/qa-market/referral/use "{\"code\":\"$INVITE\"}"; expect "but he can use hers" 200
req s POST /api/v1/shop/qa-market/referral/use "{\"code\":\"$INVITE\"}"; expect "once" 400
req m GET /api/v1/customers/$SHOPPER/points; chk '(.customer.points|tonumber) == 0' "and nobody is paid before a real purchase"

echo "== loyalty: reviews are read before they are shown"
req s POST /api/v1/shop/qa-market/reviews "{\"subject\":\"order\",\"order_id\":\"$ORD\",\"rating\":5}"; expect "he cannot rate an order that was hers" 404
req k POST /api/v1/shop/qa-market/reviews "{\"subject\":\"order\",\"order_id\":\"$ORD\",\"rating\":5,\"comment\":\"وصل بسرعة\"}"; expect "she rates her own" 201
chk '.status == "pending"' "and it waits for somebody to read it"
req k POST /api/v1/shop/qa-market/reviews "{\"subject\":\"order\",\"order_id\":\"$ORD\",\"rating\":1}"; expect "one order, one rating" 409
req k POST /api/v1/shop/qa-market/reviews '{"subject":"store","rating":9}'; expect "a rating out of range" 400
req x GET /api/v1/shop/qa-market/reviews; chk '.count == 0' "nothing is public yet"
req m GET "/api/v1/reviews?status=pending"; expect "the shop sees what is waiting" 200; REV=$(j '.items[0].id')
req m POST /api/v1/reviews/$REV/moderate '{"status":"published"}'; expect "and publishes it" 200
req m POST /api/v1/reviews/$REV/reply '{"reply":"شكرًا يا فندم 🌹"}'; expect "with a word back" 200
req x GET /api/v1/shop/qa-market/reviews; expect "now everyone can read it" 200
chk '.count == 1 and (.average|tonumber) == 5 and .items[0].reply != null' "the score, the words and the shop's answer"
chk '(.items[0].customer_name|test(" ")|not)' "a first name is enough"

echo "== loyalty: asking the shop for something, and waiting for it"
req k POST /api/v1/shop/qa-market/requests '{"kind":"product","subject":"عايزة عصير مانجا","body":"لو أمكن"}'; expect "she asks for something" 201; RQ=$(j .id)
req k GET /api/v1/shop/qa-market/requests; chk '(.items|length) == 1' "and can see what she asked"
req m GET "/api/v1/customer-requests?status=new"; expect "the shop has a list of it" 200
chk '[.items[]|select(.id == "'"$RQ"'")]|length == 1' "with her request on it"
req m POST /api/v1/customer-requests/$RQ/reply '{"reply":"هنجيبه الأسبوع الجاي","status":"answered"}'; expect "somebody answers her" 200
req k GET /api/v1/shop/qa-market/requests; chk '.items[0].reply != null and .items[0].status == "answered"' "and she reads the answer"
req k POST /api/v1/shop/qa-market/stock-alerts "{\"variant_id\":\"$TV\"}"; expect "she asks to be told when something is back" 201
req k GET /api/v1/shop/qa-market/stock-alerts; chk '(.items|length) == 1' "and it is on her list"
req k POST /api/v1/shop/qa-market/stock-alerts "{\"variant_id\":\"$TV\"}"; expect "asking twice adds nothing" 201
req k GET /api/v1/shop/qa-market/stock-alerts; chk '(.items|length) == 1' "still one line"
ALERT=$(j '.items[0].id')
req m GET /api/v1/stock-alerts; expect "the shop sees who is waiting" 200
req s DELETE /api/v1/shop/qa-market/stock-alerts/$ALERT; expect "nobody can take somebody else's off the list" 404
req k DELETE /api/v1/shop/qa-market/stock-alerts/$ALERT; expect "but she can take her own off" 200
req m PUT /api/v1/modules/loyalty '{"enabled":false}'; expect "the programme can be switched off" 200
req m GET /api/v1/loyalty; expect "and then its page is gone" 403
req m PUT /api/v1/modules/loyalty '{"enabled":true}'; expect "and back on" 200

echo "== supply: the people the shop buys from"
req m PUT /api/v1/modules/suppliers '{"enabled":false}'; expect "purchasing leans on suppliers, so suppliers cannot just vanish" 409
req m PUT /api/v1/modules/purchasing '{"enabled":false}'; expect "purchasing goes first" 200
req m PUT /api/v1/modules/suppliers '{"enabled":false}'; expect "and then a store can do without suppliers" 200
req m GET /api/v1/suppliers; expect "and the page is not there at all" 403
req m PUT /api/v1/modules/suppliers '{"enabled":true}'; expect "suppliers are switched on" 200
req m PUT /api/v1/modules/purchasing '{"enabled":true}'; expect "purchase orders are switched on" 200
req c POST /api/v1/suppliers '{"name":"مورد الكاشير","phone":"01000000001","terms":"cash"}'; expect "a cashier cannot add a supplier" 403
req m POST /api/v1/suppliers '{"name":"شركة النيل للتوزيع","phone":"01099001122","contact_name":"محمود","terms":"credit","credit_days":30,"lead_time_days":2,"min_order":500}'; expect "the shop adds a supplier" 201; SUP=$(j .id)
chk '.code | test("^SUP-[0-9]{6}$")' "with a code of its own"
req m POST /api/v1/suppliers/$SUP/reps '{"name":"محمود المندوب","phone":"01099001133","title":"مندوب مبيعات","is_primary":true}'; expect "and the rep who actually answers" 201
req m POST /api/v1/suppliers/$SUP/entries '{"kind":"opening","amount":500,"note":"رصيد افتتاحي QA"}'; expect "an opening balance from the old book" 201
chk '(.balance|tonumber) == 500' "the account starts where it really is"
req m POST /api/v1/suppliers/$SUP/payments '{"amount":200,"method":"transfer","reference":"QA-TRF-1","note":"دفعة"}'; expect "the shop pays some of it" 201
chk '(.balance|tonumber) == 300' "and the balance follows"
req m POST /api/v1/suppliers/$SUP/payments '{"amount":50,"method":"cash","from_drawer":true,"note":"كاش من الدرج"}'; expect "cash handed over out of the payer's own drawer" 201
chk '(.balance|tonumber) == 250' "comes off the account"
req m GET /api/v1/pos/shifts/$SH3; chk '[.movements[]|select(.kind=="expense" and (.amount|tonumber)==50)]|length == 1' "and the drawer knows it left"
req c POST /api/v1/suppliers/$SUP/payments '{"amount":50,"method":"cash","from_drawer":true}'; expect "a cashier cannot pay suppliers" 403
req m GET /api/v1/suppliers/$SUP/ledger; chk '[.items[]|select(.balance_after != null)]|length == 3' "every line carries the balance after it"
req m GET /api/v1/suppliers; chk '(.owed|tonumber) == 250' "the page adds up what is owed"

echo "== supply: a purchase order goes out, and comes back"
req m POST /api/v1/products "{\"name\":\"دقيق QA\",\"base_unit_id\":\"$PIECE\",\"variants\":[{\"price\":100,\"cost\":60}]}"; expect "something worth ordering" 201; FL=$(j '.variants[0].id'); FLP=$(j .id)
req m POST /api/v1/purchase-orders "{\"supplier_id\":\"$SUP\",\"warehouse_id\":\"$WH1\",\"expected_on\":\"2026-12-01\",\"note\":\"محتاجينها الصبح\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":10,\"unit_cost\":60},{\"variant_id\":\"$TV\",\"qty\":5,\"unit_cost\":6}]}"; expect "the buyer writes the order" 201; PO=$(j .order.id)
chk '(.order.total|tonumber) == 630 and .order.status == "draft"' "which adds itself up"
req m PUT /api/v1/purchase-orders/$PO/lines "{\"lines\":[{\"variant_id\":\"$FL\",\"qty\":10,\"unit_cost\":60},{\"variant_id\":\"$FL\",\"qty\":1}]}"; expect "the same item twice is refused" 400
req m POST /api/v1/purchase-orders/$PO/send '{}'; expect "it goes to the supplier" 200; PLINK=$(j .link)
chk '.messaged == true and .order.status == "sent"' "on the shop's own whatsapp"
PTOK=${PLINK##*/po/}
[ ${#PTOK} -ge 20 ] && ok "the link carries a key of its own (${#PTOK} chars)" || bad "portal token" "$PLINK"
req m GET /api/v1/purchase-orders/$PO; chk '.order.has_portal == true and (.order|has("portal_token_hash") == false)' "the key itself is never handed back out"
req m POST /api/v1/purchase-orders/$PO/send '{}'; expect "sending the same order twice by accident" 409

echo "== supply: the supplier's own door"
req v GET /api/v1/po/not-a-real-token-at-all; expect "a made-up link opens nothing" 404
req v GET /api/v1/po/$PTOK; expect "the supplier opens their order with no account" 200
chk '.order.code != null and (.lines|length) == 2 and .can_answer == true' "and sees exactly their own lines"
chk '(.order|has("warehouse_id") == false) and (.order|has("supplier_id") == false)' "and nothing about the shop's shelves"
echo "$BODY" | grep -q '"balance"' && bad "the supplier can see the shop's money" "portal" || ok "and nothing about the shop's money"
req m GET /api/v1/purchase-orders/$PO >/dev/null; PLINE=$(j ".lines[]|select(.variant_id==\"$FL\").id")
req v POST /api/v1/po/$PTOK/respond "{\"action\":\"amend\",\"by\":\"محمود\",\"note\":\"الشيبسي خلص\",\"lines\":[{\"id\":\"$PLINE\",\"qty_confirmed\":8}]}"; expect "they answer, in their own words" 200
req m GET /api/v1/purchase-orders/$PO; expect "the shop sees the answer" 200
chk '.order.status == "confirmed" and (.order.total|tonumber) == 630 and (.order.confirmed_total|tonumber) == 480' "what was asked for and what was promised stay two numbers"
chk '[.lines[]|select(.qty_confirmed != null)]|length == 2' "every line got an answer, even the silent one"
chk '[.events[]|select(.source=="supplier")]|length == 1' "and the answer is written down as theirs"

echo "== supply: the goods arriving"
req m POST /api/v1/purchase-orders/$PO/receive "{\"lines\":[{\"line_id\":\"$PLINE\",\"qty\":99}]}"; expect "more than was ordered is refused" 400
req m POST /api/v1/purchase-orders/$PO/receive "{\"lines\":[{\"line_id\":\"$PLINE\",\"qty\":6}],\"reference\":\"INV-QA-77\"}"; expect "six of them turn up" 200
chk '.order.status == "receiving" and (.received_value|tonumber) == 360' "which is part of the order, not all of it"
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select((.on_hand|tonumber)==6)]|length == 1' "and six of them are on the shelf"
req m GET /api/v1/suppliers/$SUP; chk '(.supplier.balance|tonumber) == 610' "and the bill is on the supplier's account"
chk '[.ledger[]|select(.kind=="bill")]|length == 1' "as one line anyone can read"
req m POST /api/v1/purchase-orders/$PO/cancel '{"reason":"QA: تجربة"}'; expect "an order with goods in it cannot be cancelled" 409
req m POST /api/v1/purchase-orders/$PO/close '{"reason":"الباقي مش جاي"}'; expect "it is short-closed instead" 200
chk '.order.status == "closed" and .order.has_portal == false' "and the supplier's door is shut behind it"
req v GET /api/v1/po/$PTOK; expect "so the old link no longer opens" 404
req m GET "/api/v1/purchase-suggestions?warehouse_id=$WH1"; expect "what the shelves are short of" 200

echo "== offers: what comes off a basket on its own"
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"reason\":\"بضاعة للعروض\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":60,\"unit_cost\":60}],\"post\":true}"; expect "enough on the shelf to sell" 201
req c POST /api/v1/promotions "{\"code\":\"CASHIEROFF\",\"name\":\"محاولة\",\"kind\":\"percent\",\"value\":90,\"scope\":\"all\"}"; expect "a cashier cannot invent an offer" 403
req m POST /api/v1/promotions "{\"code\":\"QABAD\",\"name\":\"ناقص\",\"kind\":\"buy_x_get_y\",\"scope\":\"all\"}"; expect "a half-written offer never reaches a basket" 400
req m POST /api/v1/promotions "{\"code\":\"QAPCT\",\"name\":\"خصم الافتتاح\",\"kind\":\"percent\",\"value\":10,\"scope\":\"variant\",\"scope_ids\":[\"$FL\"]}"; expect "ten percent off the flour" 201; PR1=$(j .id)
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":2}]}"; expect "the till asks what this basket costs" 200
chk '(.promotions_total|tonumber) == 20 and (.total|tonumber) == 180' "and the offer is already off it"
chk '(.promotions|length) == 1 and .promotions[0].text == "خصم الافتتاح"' "with the shop's own words for it"
req m PATCH /api/v1/promotions/$PR1 "{\"code\":\"QAPCT\",\"name\":\"خصم الافتتاح\",\"kind\":\"percent\",\"value\":10,\"scope\":\"variant\",\"scope_ids\":[\"$FL\"],\"status\":\"paused\"}"; expect "the shop can stop it" 200
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":2}]}"; chk '(.promotions_total|tonumber) == 0 and (.total|tonumber) == 200' "and then it is gone"

req m POST /api/v1/promotions "{\"code\":\"QABXGY\",\"name\":\"اشترِ ٢ خُد ١\",\"kind\":\"buy_x_get_y\",\"buy_qty\":2,\"get_qty\":1,\"scope\":\"variant\",\"scope_ids\":[\"$FL\"],\"usage_limit\":1}"; expect "buy two get one" 201; PR2=$(j .id)
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":2}]}"; chk '(.promotions_total|tonumber) == 0' "two is not three"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":3}]}"; chk '(.total|tonumber) == 200' "three is two paid for"
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":3}],\"payments\":[{\"method\":\"cash\",\"amount\":200}]}"; expect "and that is what is paid" 201; OSALE=$(j .id)
chk '(.total|tonumber) == 200' "at the till, not only in the quote"
req m GET /api/v1/promotions/$PR2; chk '.promotion.used_count == 1 and (.uses|length) == 1' "the shop can see who had it"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":3}]}"; chk '(.promotions_total|tonumber) == 0' "and a used-up offer stops"
req m POST /api/v1/pos/sales/$OSALE/void "{\"register_id\":\"$REG1\",\"reason\":\"QA: تجربة الإلغاء\"}"; expect "voiding the invoice" 200
req m GET /api/v1/promotions/$PR2; chk '.promotion.used_count == 0' "gives the offer back to the next customer"
req m DELETE /api/v1/promotions/$PR2; expect "an offer nobody has had can just go" 200

req m POST /api/v1/promotions "{\"code\":\"QABUN\",\"name\":\"٣ بـ ٢٥٠\",\"kind\":\"bundle\",\"bundle_qty\":3,\"bundle_price\":250,\"scope\":\"variant\",\"scope_ids\":[\"$FL\"]}"; expect "any three for two hundred and fifty" 201; PR3=$(j .id)
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":3}]}"; chk '(.total|tonumber) == 250 and (.promotions_total|tonumber) == 50' "and that is the price"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":4}]}"; chk '(.total|tonumber) == 350' "the fourth one is its own price"
req m PATCH /api/v1/promotions/$PR3 "{\"code\":\"QABUN\",\"name\":\"٣ بـ ٢٥٠\",\"kind\":\"bundle\",\"bundle_qty\":3,\"bundle_price\":250,\"scope\":\"variant\",\"scope_ids\":[\"$FL\"],\"status\":\"paused\"}"; expect "put away for the wholesale checks" 200

echo "== wholesale: the price a particular buyer pays"
req m GET /api/v1/price-lists; expect "without the module there are no lists" 403
req m PUT /api/v1/modules/wholesale '{"enabled":true}'; expect "wholesale is switched on" 200
req m POST /api/v1/price-lists '{"code":"QAW","name":"أسعار الجملة","kind":"wholesale","min_order":0,"status":"active"}'; expect "a wholesale list" 201; PL=$(j .id)
req m PUT /api/v1/price-lists/$PL/items "{\"items\":[{\"variant_id\":\"$FL\",\"min_qty\":1,\"price\":80},{\"variant_id\":\"$FL\",\"min_qty\":10,\"price\":70}]}"; expect "with a price and a quantity step" 200
req m POST /api/v1/customers "{\"name\":\"محل النور للجملة\",\"phone\":\"01066554433\",\"tags\":[],\"credit_limit\":0,\"status\":\"active\",\"kind\":\"wholesale\",\"price_list_id\":\"$PL\"}"; expect "a shop that buys by the carton" 201; WCUST=$(j .id)
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"customer_id\":\"$WCUST\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":5}]}"; expect "the till prices it for them" 200
chk '(.total|tonumber) == 400 and .price_list.code == "QAW"' "at the list price, and it says which list"
chk '(.lines[0].list_price|tonumber) == 100' "with the shelf price still shown beside it"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"customer_id\":\"$WCUST\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":10}]}"; chk '(.total|tonumber) == 700' "and cheaper again from ten up"
req m POST /api/v1/pos/price "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":10}]}"; chk '(.total|tonumber) == 1000' "while a walk-in pays the shelf price"
req m DELETE /api/v1/price-lists/$PL; expect "a list with customers on it cannot be deleted" 409

echo "== reps: the round on the street"
req m PUT /api/v1/modules/representatives '{"enabled":true}'; expect "field reps are switched on" 200
req m POST /api/v1/reps/assign "{\"rep_id\":\"$OWNER_ID\",\"customer_ids\":[\"$WCUST\"]}"; expect "the shop is put on a rep's round" 200
req m GET /api/v1/rep/day; expect "the rep's own board" 200
chk '.mine.customers == 1' "with the shops that belong to them"
req m GET /api/v1/rep/customers; chk '(.items|length) == 1 and .items[0].price_list_name == "أسعار الجملة"' "and the price each one buys at"
req m POST /api/v1/rep/visits "{\"customer_id\":\"$WCUST\",\"outcome\":\"no_order\",\"note\":\"قال يعدّي تاني أسبوع\"}"; expect "a visit that ended in nothing is still a visit" 201
req m POST /api/v1/rep/orders "{\"customer_id\":\"$WCUST\",\"branch_id\":\"$BR\",\"type\":\"pickup\",\"payment_method\":\"cash\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":2}]}"; expect "an order written at their counter" 201
chk '(.order.total|tonumber) == 160 and .order.channel == "rep"' "at the price the shop is on, through the same order engine"
req m GET /api/v1/rep/day; chk '.today.orders == 1 and .today.visits == 2' "and the day adds itself up"
req m GET /api/v1/reps; chk '[.items[]|select(.customers == 1)]|length >= 1' "the shop can see each rep's round"

echo "== supply: switched off is switched off"
req m PUT /api/v1/modules/purchasing '{"enabled":false}'; expect "purchasing can be switched off" 200
req m GET /api/v1/purchase-orders; expect "and then there are no purchase orders" 403
req m PUT /api/v1/modules/purchasing '{"enabled":true}'; expect "and back on" 200
req m GET /api/v1/purchase-orders; chk '(.items|length) >= 1' "with the same orders still there"

echo "== services: switching the service side on"
req m GET /api/v1/appointments; expect "without the module there is no diary" 403
req m PUT /api/v1/modules/appointments '{"enabled":true}'; expect "appointments are switched on" 200
chk '[.changed[]|select(.=="services")]|length == 1' "and service items come with them, because a booking needs something to book"
for M in queue memberships repairs warranty trade_in installments recurring_orders; do
  req m PUT /api/v1/modules/$M '{"enabled":true}'; expect "$M is switched on" 200
done
req m GET /api/v1/services/meta; expect "the service side has a shape" 200
chk '(.settings.slot_minutes|tonumber) > 0 and (.branches|length) >= 1' "with a slot size and the branches it runs in"
req m PUT /api/v1/settings/services '{"slot_minutes":30,"lead_minutes":0,"horizon_days":30,"buffer_minutes":0,"reminder_hours":6,"online_booking":true,"deposit_pct":20,"queue_notify_ahead":1}'; expect "the shop sets how its diary behaves" 200
chk '(.settings.deposit_pct|tonumber) == 20 and .settings.online_booking == true' "and it sticks"

echo "== services: an hour is a thing the shop sells"
req m POST /api/v1/products "{\"name\":\"قص شعر QA\",\"kind\":\"service\",\"base_unit_id\":\"$PIECE\",\"duration_minutes\":30,\"variants\":[{\"price\":100}]}"; expect "a service with a length and a price" 201; SVC=$(j .id); SVCV=$(j '.variants[0].id')
req m POST /api/v1/products "{\"name\":\"صبغة QA\",\"kind\":\"service\",\"base_unit_id\":\"$PIECE\",\"duration_minutes\":60,\"variants\":[{\"price\":300}]}"; expect "and a longer one" 201; SVC2=$(j .id)
req m PUT /api/v1/work-hours "{\"branch_id\":\"$BR\",\"days\":[{\"weekday\":0,\"from_time\":\"10:00\",\"to_time\":\"22:00\"},{\"weekday\":1,\"from_time\":\"10:00\",\"to_time\":\"22:00\"},{\"weekday\":2,\"from_time\":\"10:00\",\"to_time\":\"22:00\"},{\"weekday\":3,\"from_time\":\"10:00\",\"to_time\":\"22:00\"},{\"weekday\":4,\"from_time\":\"10:00\",\"to_time\":\"22:00\"},{\"weekday\":5,\"from_time\":\"10:00\",\"to_time\":\"22:00\"},{\"weekday\":6,\"from_time\":\"10:00\",\"to_time\":\"22:00\"}]}"; expect "the shop writes down when it is open" 200
req m PUT /api/v1/work-hours "{\"branch_id\":\"$BR\",\"days\":[{\"weekday\":0,\"from_time\":\"22:00\",\"to_time\":\"10:00\"}]}"; expect "a day that ends before it starts is refused" 400
req m PUT /api/v1/service-staff "{\"product_id\":\"$SVC\",\"staff\":[{\"user_id\":\"$OWNER_ID\",\"duration_minutes\":30}]}"; expect "and who does that service" 200
req m PUT /api/v1/service-staff "{\"product_id\":\"$FLP\",\"staff\":[{\"user_id\":\"$OWNER_ID\"}]}"; expect "a bag of flour is not a service" 400

echo "== services: the free times, and booking one"
D1=$(day_ahead 2)
req m GET "/api/v1/appointments/slots?branch_id=$BR&date=$D1&product_ids=$SVC"; expect "what is free that day" 200
chk '(.slots|length) >= 2 and (.duration_minutes|tonumber) == 30' "half-hour slots inside the working day"
SLOT=$(j '.slots[0].at'); SLOT2=$(j '.slots[1].at')
req m GET "/api/v1/appointments/slots?branch_id=$BR&date=$D1&product_ids=$SVC,$SVC2"; chk '(.duration_minutes|tonumber) == 90' "two services asked for together need both their times"
req m POST /api/v1/appointments "{\"branch_id\":\"$BR\",\"starts_at\":\"$SLOT\",\"product_ids\":[\"$SVC\"],\"staff_id\":\"$OWNER_ID\",\"customer_id\":\"$CUST\"}"; expect "the hour is booked" 201; APT=$(j .appointment.id)
chk '(.appointment.total|tonumber) == 100 and (.appointment.duration_minutes|tonumber) == 30' "at the price and length of the service"
chk '.appointment.code | test("^APT-[0-9]{6}$")' "with a number the customer can be told"
chk '[.events[]|select(.status=="booked")]|length == 1' "and a first line in its own history"
req m POST /api/v1/appointments "{\"branch_id\":\"$BR\",\"starts_at\":\"$SLOT\",\"product_ids\":[\"$SVC\"],\"staff_id\":\"$OWNER_ID\",\"customer_label\":\"حد تاني\"}"; expect "the same hour cannot be sold twice" 409
req m GET "/api/v1/appointments/slots?branch_id=$BR&date=$D1&product_ids=$SVC&staff_id=$OWNER_ID"; chk "[.slots[]|select(.at==\"$SLOT\")]|length == 0" "and it is gone from what is free"
req m GET "/api/v1/appointments/slots?branch_id=$BR&date=$D1&product_ids=$SVC&staff_id=$OWNER_ID&ignore=$APT"; chk "[.slots[]|select(.at==\"$SLOT\")]|length == 1" "unless you are moving that very booking"
req m POST /api/v1/appointments/$APT/reschedule "{\"starts_at\":\"$SLOT2\"}"; expect "moving it to another hour" 200
chk '[.events[]|select(.status=="rescheduled")]|length == 1' "is written down as a move, not a new booking"
req c POST /api/v1/appointments "{\"branch_id\":\"$BR\",\"starts_at\":\"$SLOT\",\"product_ids\":[\"$SVC\"]}"; expect "a cashier can look at the diary but not write in it" 403

echo "== services: the deposit that holds an hour"
req m POST /api/v1/appointments/$APT/deposit '{"amount":20,"from_drawer":true}'; expect "a deposit comes in at the counter" 201
chk '(.appointment.deposit_paid|tonumber) == 20' "and sits against the booking"
req m GET /api/v1/pos/shifts/$SH3; chk '[.movements[]|select(.kind=="in" and (.amount|tonumber)==20)]|length == 1' "in the drawer, today, not on an invoice"
req m POST /api/v1/appointments/$APT/status '{"status":"arrived"}'; expect "the customer turns up" 200
req m POST /api/v1/appointments/$APT/status '{"status":"done"}'; expect "and cannot be marked done before the work starts" 409
req m POST /api/v1/appointments/$APT/status '{"status":"in_progress"}'; expect "the work starts" 200
req m POST /api/v1/appointments/$APT/finish "{\"register_id\":\"$REG1\",\"payments\":[{\"method\":\"cash\",\"amount\":50}]}"; expect "fifty does not cover the eighty that is left" 400
req m POST /api/v1/appointments/$APT/finish "{\"register_id\":\"$REG1\",\"payments\":[{\"method\":\"cash\",\"amount\":80}]}"; expect "the rest is paid and the invoice closes" 200
chk '.appointment.status == "done" and (.sale.total|tonumber) == 100' "one invoice for the whole hundred"
req m GET /api/v1/sales/$(j .sale.id); chk '[.payments[]|select(.method=="deposit" and (.amount|tonumber)==20)]|length == 1' "with the deposit on it as money already taken"

echo "== services: the walk-in queue"
req m GET "/api/v1/queue?branch_id=$BR"; expect "the queue board" 200
chk '(.waiting|length) == 0' "which starts empty"
req m POST /api/v1/queue "{\"branch_id\":\"$BR\",\"customer_label\":\"عم رجب\",\"phone\":\"01000000088\",\"product_id\":\"$SVC\"}"; expect "somebody walks in" 201; TK1=$(j .id)
chk '(.number|tonumber) == 1 and (.est_minutes|tonumber) == 30' "and gets number one, with roughly how long it takes"
req m POST /api/v1/queue "{\"branch_id\":\"$BR\",\"customer_label\":\"أم هاني\"}"; expect "and the next one" 201; TK2=$(j .id)
chk '(.number|tonumber) == 2' "gets number two, in the order they came"
req c POST /api/v1/queue "{\"branch_id\":\"$BR\",\"customer_label\":\"حد\"}"; expect "a cashier cannot hand out numbers" 403
req m GET "/api/v1/queue?branch_id=$BR"; chk '(.waiting|length) == 2' "two people waiting"
req m POST /api/v1/queue/call "{\"branch_id\":\"$BR\"}"; expect "the next one is called" 200
chk '(.number|tonumber) == 1 and .status == "called"' "and it is the one who came first"
req m POST /api/v1/queue/$TK1/status '{"status":"serving"}'; expect "they sit down" 200
req m POST /api/v1/queue/$TK1/status '{"status":"done"}'; expect "and are finished with" 200
req m POST /api/v1/queue/$TK2/book "{\"starts_at\":\"$SLOT\",\"product_ids\":[\"$SVC\"],\"staff_id\":\"$OWNER_ID\"}"; expect "the other one agrees to come back later" 200
chk '.appointment.code != null and .appointment.source == "queue"' "so the ticket becomes a booking, and says where it came from"
req m GET "/api/v1/queue?branch_id=$BR"; chk '(.counts.waiting|tonumber) == 0 and (.counts.done|tonumber) == 2' "and nobody is left standing"
req m GET "/api/v1/day?branch_id=$BR"; expect "the day board pulls it together" 200
chk '(.totals|has("booked")) and (.queue|has("waiting"))' "the diary and the queue on one screen"

echo "== services: a package is paid for once and drawn down"
req m POST /api/v1/membership-plans "{\"code\":\"QAPKG\",\"name\":\"٤ جلسات قص\",\"kind\":\"sessions\",\"sessions\":4,\"price\":300,\"validity_days\":180,\"product_ids\":[\"$SVC\"]}"; expect "the shop writes a package on the wall" 201; PLAN=$(j .id)
req m POST /api/v1/membership-plans '{"code":"QABAD","name":"ناقصة","kind":"sessions","price":100}'; expect "a package with no sessions in it is refused" 400
req m POST /api/v1/memberships "{\"customer_id\":\"$CUST\",\"plan_id\":\"$PLAN\"}"; expect "a customer buys one" 201; MEM=$(j .membership.id)
chk '(.membership.sessions_total|tonumber) == 4 and (.membership.sessions_used|tonumber) == 0' "four in, none used"
chk '.membership.code | test("^MEM-[0-9]{6}$")' "with its own number"
chk '(.services|length) == 1' "and the services it may be spent on"
req m POST /api/v1/memberships/$MEM/use '{"sessions":1,"note":"QA: جلسة بإيدنا"}'; expect "one session is taken by hand" 201
chk '(.membership.sessions_used|tonumber) == 1 and (.uses|length) == 2 and .uses[0].kind == "use"' "and the book says who took it, under the line that opened it"
req m POST /api/v1/memberships/$MEM/use '{"sessions":9,"note":"QA: أكتر من اللي فيها"}'; expect "more than the package holds is refused" 409
req m GET "/api/v1/appointments/slots?branch_id=$BR&date=$D1&product_ids=$SVC&staff_id=$OWNER_ID"; SLOT3=$(j '.slots[0].at')
req m POST /api/v1/appointments "{\"branch_id\":\"$BR\",\"starts_at\":\"$SLOT3\",\"product_ids\":[\"$SVC\"],\"staff_id\":\"$OWNER_ID\",\"customer_id\":\"$CUST\"}"; expect "she books again" 201; APT2=$(j .appointment.id)
req m GET /api/v1/customers/$CUST/memberships; chk '[.items[]|select(.id=="'"$MEM"'")]|length == 1' "the till can see what she may pay with"
req m POST /api/v1/appointments/$APT2/status '{"status":"arrived"}' >/dev/null
req m POST /api/v1/appointments/$APT2/status '{"status":"in_progress"}' >/dev/null
req m POST /api/v1/appointments/$APT2/finish "{\"register_id\":\"$REG1\",\"membership_id\":\"$MEM\"}"; expect "and the package pays for the whole hour" 200
chk '(.sale.total|tonumber) == 0' "so there is nothing left to hand over"
req m GET /api/v1/memberships/$MEM; chk '(.membership.sessions_used|tonumber) == 2' "and exactly one more session is gone"
chk '[.uses[]|select(.appointment_id != null)]|length == 1' "with the hour it paid for written next to it"

echo "== services: a device comes in for repair"
req m POST /api/v1/repairs "{\"branch_id\":\"$BR\",\"device\":\"iPhone 11\",\"fault\":\"الشاشة مكسورة\",\"customer_id\":\"$CUST\",\"imei\":\"356938035643809\",\"accessories\":\"شاحن وجراب\",\"unlock_note\":\"1234\",\"warranty_days\":30}"; expect "the ticket is opened at the counter" 201; REP=$(j .repair.id)
chk '(.repair.code | test("^REP-[0-9]{6}$")) and .repair.status == "received"' "with its own number, and nothing promised yet"
req m POST /api/v1/repairs/$REP/deliver "{\"register_id\":\"$REG1\"}"; expect "nothing is handed back before it is ready" 409
req m POST /api/v1/repairs/$REP/quote "{\"diagnosis\":\"الشاشة محتاجة تغيير\",\"quote_amount\":900,\"labour_amount\":150,\"technician_id\":\"$OWNER_ID\"}"; expect "the technician looks and says a price" 200
chk '.repair.status == "waiting_approval" and (.repair.quote_amount|tonumber) == 900' "and the device waits for the customer, not the bench"
req m POST /api/v1/repairs/$REP/status '{"status":"repairing"}'; expect "nobody opens it while the customer has not answered" 409
req m POST /api/v1/repairs/$REP/answer '{"approved":true,"by":"الحاج سيد"}'; expect "the customer says yes" 200
chk '.repair.status == "approved" and .repair.approved_by != null and .repair.approved_at != null' "and who said so, and when, is written down"
req m POST /api/v1/repairs/$REP/parts "{\"variant_id\":\"$FL\",\"qty\":1,\"unit_price\":700}"; expect "a part goes onto the ticket" 201
chk '(.repair.parts_total|tonumber) == 700 and (.parts|length) == 1' "and the ticket adds itself up"
req m GET /api/v1/inventory/stock/$FL; STOCK_BEFORE=$(j '[.levels[]|select(.warehouse_id=="'"$WH1"'").on_hand][0]')
req m POST /api/v1/repairs/$REP/status '{"status":"repairing"}'; expect "now the work starts" 200
req m POST /api/v1/repairs/$REP/status '{"status":"ready"}'; expect "and it is ready" 200
req m POST /api/v1/repairs/$REP/deliver "{\"register_id\":\"$REG1\",\"payments\":[{\"method\":\"cash\",\"amount\":850}]}"; expect "the device goes home and is paid for" 200
chk '.repair.status == "delivered" and .sale.id != null' "and the ticket closes against one invoice"
req m GET /api/v1/sales/$(j .sale.id); chk '((.sale.subtotal|tonumber) + (.sale.discount_total|tonumber)) == 850' "the parts and the labour, once — with this customer's own tier discount beside them"
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH1"'" and (.on_hand|tonumber) == ('"$STOCK_BEFORE"' - 1))]|length == 1' "and the part left the shelf when the device did, not before"
req m GET "/api/v1/warranties?status=active"; expect "the repair carries a warranty out with it" 200
chk '[.items[]|select(.source=="repair")]|length == 1' "issued by itself, with the repair named as its source"
WCODE=$(j '[.items[]|select(.source=="repair")][0].code')
req m GET "/api/v1/warranties/check?code=$WCODE"; expect "and the counter can ask about it later" 200
chk '.covered == true' "answered with a date, not a guess"
req m GET "/api/v1/warranties/check?code=NOPE-000000"; chk '.covered == false and (.items|length) == 0' "and a number nobody has is simply not covered"
req m POST /api/v1/warranties "{\"item_label\":\"تلاجة QA\",\"serial\":\"QA-FRIDGE-1\",\"months\":12,\"customer_label\":\"عميل الكاش\"}"; expect "a warranty can also be written by hand" 201
req m GET "/api/v1/warranties/check?serial=qa-fridge-1"; chk '.covered == true' "and found however it is typed"

echo "== services: buying a used device in"
req m POST /api/v1/trade-ins "{\"branch_id\":\"$BR\",\"device\":\"iPhone XR 64\",\"imei\":\"353917102345678\",\"grade\":\"good\",\"offered\":4000,\"customer_label\":\"سامي\",\"phone\":\"01000000099\",\"checks\":{\"screen\":true,\"battery\":false,\"water\":true}}"; expect "the device is looked at and priced" 201; TIN=$(j .id)
chk '.status == "quoted" and (.code | test("^TIN-[0-9]{6}$"))' "as an opinion with a number on it"
req m POST /api/v1/trade-ins "{\"branch_id\":\"$BR\",\"device\":\"نفس الجهاز\",\"imei\":\"353917102345678\",\"grade\":\"good\",\"offered\":3000,\"customer_label\":\"حد تاني\"}"; expect "the same live IMEI twice is refused" 409
req m POST /api/v1/trade-ins/$TIN/receive "{\"variant_id\":\"$FL\",\"warehouse_id\":\"$WH1\",\"payout\":\"cash\"}"; expect "nothing is paid before the customer accepts" 409
req m POST /api/v1/trade-ins/$TIN/answer '{"accepted":true}'; expect "the customer accepts" 200
req m GET /api/v1/inventory/stock/$FL; TSTOCK=$(j '[.levels[]|select(.warehouse_id=="'"$WH1"'").on_hand][0]')
req m POST /api/v1/trade-ins/$TIN/receive "{\"variant_id\":\"$FL\",\"warehouse_id\":\"$WH1\",\"payout\":\"cash\"}"; expect "so it is taken in and paid for" 200
chk '.trade_in.status == "received" and .trade_in.received_at != null' "and the day it came in is recorded"
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH1"'" and (.on_hand|tonumber) == ('"$TSTOCK"' + 1))]|length == 1' "it is on the shelf"
req m GET /api/v1/pos/shifts/$SH3; chk '[.movements[]|select(.kind=="expense" and (.amount|tonumber)==4000)]|length == 1' "and the four thousand left the drawer"

echo "== instalments: the same debt, with a schedule beside it"
req m POST /api/v1/installments "{\"customer_id\":\"$CUST\",\"total\":1200,\"down_payment\":300,\"months\":3,\"first_due_on\":\"$(day_ahead 30)\",\"guarantor\":{\"name\":\"أخوه\",\"phone\":\"01000000055\"}}"; expect "a plan is written" 201; INS=$(j .plan.id)
chk '(.plan.monthly|tonumber) == 400 and (.dues|length) == 3' "three months that add up to the whole thing"
chk '[.dues[]|(.amount|tonumber)]|add == 1200' "with no piastre lost to rounding"
req m POST /api/v1/installments/$INS/pay '{"amount":400,"method":"cash","from_drawer":true}'; expect "the first one is collected" 201
chk '([.dues[]|select(.status=="paid")]|length) == 1 and (.plan.remaining|tonumber) == 800' "the oldest one first, and the rest still owed"
req m GET /api/v1/pos/shifts/$SH3; chk '[.movements[]|select(.kind=="in" and (.amount|tonumber)==400)]|length == 1' "and the cash is in the drawer"
req m POST /api/v1/installments/$INS/pay '{"amount":900,"method":"cash","from_drawer":false}'; expect "more than the whole plan is refused" 400
req m POST /api/v1/installments/$INS/pay '{"amount":800,"method":"cash","from_drawer":false}'; expect "and the last two together" 201
chk '.plan.status == "settled" and (.plan.remaining|tonumber) <= 0' "which settles the plan"
req m GET "/api/v1/installments/calendar?days=60"; expect "the month ahead is a list somebody works from" 200
req m GET "/api/v1/installments?late=true"; chk '(.items|length) == 0' "with nothing late in it"
req c GET /api/v1/installments; expect "a cashier does not open the credit book" 403

echo "== supply: goods that go back to the supplier"
req m GET /api/v1/inventory/stock/$FL; RSTOCK=$(j '[.levels[]|select(.warehouse_id=="'"$WH1"'").on_hand][0]')
req m GET /api/v1/suppliers/$SUP; RBAL=$(j '.supplier.balance')
req m POST /api/v1/supplier-returns "{\"supplier_id\":\"$SUP\",\"warehouse_id\":\"$WH1\",\"reason\":\"الكرتونة كانت مبلولة\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":2,\"unit_cost\":60}]}"; expect "the shop writes what is going back" 201; SRET=$(j .doc.id)
chk '.doc.status == "draft" and (.doc.total|tonumber) == 120' "as a draft first, with a value on it"
req m POST /api/v1/supplier-returns/$SRET/send '{}'; expect "and then it actually goes" 200
chk '.doc.status == "sent"' "once"
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH1"'" and (.on_hand|tonumber) == ('"$RSTOCK"' - 2))]|length == 1' "the goods left the shelf"
req m GET /api/v1/suppliers/$SUP; chk '(.supplier.balance|tonumber) == ('"$RBAL"' - 120)' "and came off what the shop owes"
chk '[.ledger[]|select(.kind=="return")]|length == 1' "as one line in the supplier's book"

echo "== the weekly basket, from the customer's own phone"
req x GET /api/v1/shop/qa-market; expect "the shop front is open" 200
chk '.appointments == true and .recurring == true' "and says it takes bookings and keeps a weekly basket"

echo "== whatsapp: the new events exist, and only when their feature is on"
req m GET /api/v1/whatsapp; expect "the message catalogue" 200
chk '[.events[]|select(.key=="appointment_booked" and .ready == true and .module_on == true)]|length == 1' "booking confirmation is ready to send"
chk '[.events[]|select(.since == 9)]|length >= 10' "with every message this milestone added"
chk '[.events[]|select(.key=="sale_receipt")][0].vars|map(.key)|index("offers") != null' "and the receipt can list the offers that came off it"

echo "== the till on its own"
req m GET "/api/v1/pos/snapshot?register_id=$REG1"; expect "a till that was never allowed to work alone has no copy to take" 403
req m PUT /api/v1/modules/offline_pos '{"enabled":true}'; expect "offline selling is switched on" 200
req m GET "/api/v1/pos/snapshot?register_id=$REG1"; expect "and the register still has to be told it may" 409
req m PUT /api/v1/registers/$REG1 "{\"branch_id\":\"$BR\",\"warehouse_id\":\"$WH1\",\"code\":\"K1\",\"name\":\"كاشير ١\",\"layout\":\"auto\",\"status\":\"active\",\"offline_enabled\":true}"; expect "the shop says this till may keep selling" 200
req m GET "/api/v1/pos/snapshot?register_id=$REG1"; expect "now it can take its own copy of the shop" 200
chk '(.items|length) >= 1 and .taken_at != null' "with the sellable catalogue and the moment it was taken"
chk '[.items[]|select(.barcodes|length > 0)]|length >= 1' "and the barcodes, which is how a till finds anything"
echo "$BODY" | grep -q '"cost"' && bad "the copy carries costs onto the shop floor" "snapshot" || ok "and nothing a cashier should not be holding"
req c GET "/api/v1/pos/snapshot?register_id=$REG1"; expect "a cashier may take the copy — it is their till" 200

CID="qa-$(date -u +%s)-1"
OFFSALE="{\"client_id\":\"$CID\",\"kind\":\"sale\",\"at\":\"$(date -u +%FT%TZ)\",\"data\":{\"lines\":[{\"variant_id\":\"$FL\",\"qty\":1}],\"payments\":[{\"method\":\"cash\",\"amount\":100}]}}"
req m POST /api/v1/pos/sync "{\"register_id\":\"$REG1\",\"actions\":[$OFFSALE]}"; expect "what the till did alone is handed over" 200
chk '.applied == 1 and .results[0].status == "applied" and (.results[0].code | test("^INV-"))' "and becomes a real invoice with a real number"
OFFCODE=$(j '.results[0].code')
req m POST /api/v1/pos/sync "{\"register_id\":\"$REG1\",\"actions\":[$OFFSALE]}"; expect "sending the very same thing again" 200
chk '.results[0].status == "duplicate" and .results[0].code == "'"$OFFCODE"'"' "is answered from the book, not done twice"
req m GET "/api/v1/sales?q=$OFFCODE"; chk '(.items|length) == 1' "so the shop has one invoice, not two"

BADSALE="{\"client_id\":\"qa-$(date -u +%s)-2\",\"kind\":\"sale\",\"at\":\"$(date -u +%FT%TZ)\",\"data\":{\"lines\":[{\"variant_id\":\"$FL\",\"qty\":1}],\"payments\":[{\"method\":\"credit\",\"amount\":100}]}}"
req m POST /api/v1/pos/sync "{\"register_id\":\"$REG1\",\"actions\":[$BADSALE]}"; expect "a basket sold on credit while the line was down" 200
chk '.refused == 1' "is refused, because nobody checked a limit"
req m GET /api/v1/pos/offline-log; expect "and the shop can read everything its tills did alone" 200
chk '(.counts.applied|tonumber) >= 1 and (.counts.refused|tonumber) >= 1' "the ones that landed and the ones that did not"
chk '[.items[]|select(.status=="refused" and .error != null)]|length >= 1' "each refusal with its reason kept"
req c GET /api/v1/pos/offline-log; expect "a cashier can look at their own till's log" 200

echo "== repairs: a part is spoken for the moment the customer agrees"
req m GET /api/v1/inventory/stock/$FL; RES_BEFORE=$(j '[.levels[]|select(.warehouse_id=="'"$WH1"'").reserved][0]')
req m POST /api/v1/repairs "{\"branch_id\":\"$BR\",\"device\":\"لابتوب QA\",\"fault\":\"مابيقومش\",\"customer_label\":\"عميل الحجز\",\"warranty_days\":0}"; expect "a device comes in" 201; HOLDREP=$(j .repair.id)
req m POST /api/v1/repairs/$HOLDREP/quote '{"diagnosis":"باور سبلاي","quote_amount":500,"labour_amount":100}'; expect "and is quoted" 200
req m POST /api/v1/repairs/$HOLDREP/parts "{\"variant_id\":\"$FL\",\"qty\":1,\"unit_price\":400}"; expect "a part is written on the ticket" 201
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH1"'" and (.reserved|tonumber) == '"$RES_BEFORE"')]|length == 1' "nothing is held while the customer has not answered"
req m POST /api/v1/repairs/$HOLDREP/answer '{"approved":true,"by":"العميل"}'; expect "the customer agrees" 200
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH1"'" and (.reserved|tonumber) == ('"$RES_BEFORE"' + 1))]|length == 1' "and now the shelf holds it for the bench"
req m POST /api/v1/repairs/$HOLDREP/status '{"status":"cancelled","note":"العميل غيّر رأيه"}'; expect "a ticket that dies" 200
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH1"'" and (.reserved|tonumber) == '"$RES_BEFORE"')]|length == 1' "gives the shelf back"

echo "== the address the outside world uses"
req p GET /api/v1/platform/settings/public-url; expect "the platform can read it" 200
chk '.effective != null' "and there is always an answer, even before anybody set one"
req p PUT /api/v1/platform/settings/public-url '{"url":"not-a-url"}'; expect "half an address is refused" 400
req p PUT /api/v1/platform/settings/public-url '{"url":"https://qa.example.com/"}'; expect "a real one is taken" 200
chk '.effective == "https://qa.example.com"' "without the trailing slash"
req m POST /api/v1/purchase-orders "{\"supplier_id\":\"$SUP\",\"warehouse_id\":\"$WH1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":1,\"unit_cost\":60}]}"; expect "an order for the supplier" 201; APO=$(j .order.id)
req m POST /api/v1/purchase-orders/$APO/send '{}'; expect "goes out" 200
chk '.link | startswith("https://qa.example.com/po/")' "on a link built from the address the owner typed"
req p PUT /api/v1/platform/settings/public-url '{"url":""}'; expect "and clearing it goes back to the deployment's own" 200

echo "== backups: the copy that leaves the building"
req p GET /api/v1/platform/backups; expect "the platform can see its own backups" 200
chk '.settings.enabled == false and (.items|length) == 0' "nothing is scheduled and nothing has run yet"
echo "$BODY" | grep -q '"passphrase"' && bad "the passphrase came back out of the API" "backups" || ok "and no secret ever comes back out"
req p PUT /api/v1/platform/backups/settings '{"enabled":true,"at":"03:00","local_dir":"/proc/nope","keep_local":0,"removable":{"enabled":false,"marker":"UPLINK-BACKUP.txt","roots":["/media"],"keep":0},"remote":{"kind":"none","url":"","user":"","dir":"x","keep":0},"encrypt":false}'; expect "a folder inside the kernel is refused outright" 400
req p PUT /api/v1/platform/backups/settings '{"enabled":true,"at":"03:00","local_dir":"/data/backups","keep_local":0,"removable":{"enabled":true,"marker":"UPLINK-BACKUP.txt","roots":["/media"],"keep":0},"remote":{"kind":"none","url":"","user":"","dir":"x","keep":0},"encrypt":true}'; expect "encryption with no passphrase is refused" 400
req p PUT /api/v1/platform/backups/settings '{"enabled":true,"at":"03:00","local_dir":"/data/backups","keep_local":0,"removable":{"enabled":true,"marker":"UPLINK-BACKUP.txt","roots":["/media"],"keep":0},"remote":{"kind":"webdav","url":"http://127.0.0.1:9/dav","user":"u","password":"p","dir":"ROS","keep":0},"encrypt":true,"passphrase":"qa-only-passphrase"}'; expect "the settings are taken" 200
chk '.settings.has_passphrase == true and .settings.remote.has_password == true' "and the secrets are reported as present, never returned"
chk '(.settings.passphrase == null) and (.settings.remote.password == null)' "not even once"
req p PUT /api/v1/platform/backups/settings '{"enabled":true,"at":"03:00","local_dir":"/data/backups","keep_local":0,"removable":{"enabled":true,"marker":"UPLINK-BACKUP.txt","roots":["/media"],"keep":0},"remote":{"kind":"webdav","url":"http://127.0.0.1:9/dav","user":"u","dir":"ROS","keep":0},"encrypt":true}'; expect "saving again without retyping them" 200
chk '.settings.has_passphrase == true and .settings.remote.has_password == true' "keeps the ones already there"

req p POST /api/v1/platform/backups/run '{}'; expect "a backup is taken on demand" 201
chk '.status == "ok" and (.size|tonumber) > 1000' "and it is a real file, not a promise"
chk '[.destinations[]|select(.kind=="local" and .ok)]|length == 1' "on the machine's own disk"
chk '[.destinations[]|select(.kind=="webdav" and .ok == false and .error != null)]|length == 1' "while the server that would not answer is written down with its reason"
BKID=$(j .id)
req p GET /api/v1/platform/backups; chk '[.items[]|select(.status=="ok" and .encrypted)]|length >= 1' "the list shows it, and that it is encrypted"
req p POST /api/v1/platform/backups/$BKID/verify '{}'; expect "and it can be opened and checked" 200
chk '.ok == true and (.tables|tonumber) >= 20' "the file really carries the database"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -b $T/p "$B/api/v1/platform/backups/$BKID/download"); [ "$CODE" = 200 ] && ok "an owner can take the file away (200)" || bad "download" "$CODE"
req m GET /api/v1/platform/backups; expect "a store's own staff cannot read the platform's backups" 401

echo "== the shop noticing things"
req m PUT /api/v1/modules/analytics '{"enabled":false}'; expect "analytics can be switched off" 200
req m GET /api/v1/analytics; expect "and then the shop has no analytics at all" 403
for M in analytics smart_alerts automation cashier_risk auto_purchase orchestration endless_aisle; do
  req m PUT /api/v1/modules/$M '{"enabled":true}'; expect "$M is switched on" 200
done

req m GET /api/v1/analytics; expect "the shop's own numbers" 200
chk '(.totals.revenue|tonumber) > 0 and (.totals.invoices|tonumber) > 0' "added up from the invoices themselves"
chk '(.totals.basket|tonumber) == ((.totals.revenue|tonumber) / (.totals.invoices|tonumber) * 100 | round / 100)' "and the average is the division a person would do"
chk '.can_see_profit == true and (.totals|has("profit"))' "an owner sees what was left over"
chk '(.series|length) >= 28 and (.previous|has("revenue"))' "a row for every day, and the period before it to compare with"
req c GET /api/v1/analytics; expect "a cashier does not open the shop's books" 403

req m GET "/api/v1/analytics/cover?within=90"; expect "what will run out, and when" 200
chk '[.items[]|select(.days_left != null and .rate > 0)]|length >= 1' "worked out from how fast it actually sells"
req m GET "/api/v1/analytics/dead-stock?days=7"; chk '(.items|length) >= 1' "and what has not moved at all"

echo "== the risk score, which accuses nobody"
req m GET /api/v1/risk; expect "the board" 200
chk '.comparable == false or ((.items|length) >= 1)' "a shop with one cashier has no normal to compare against"
chk '[.items[]|select(.flags|length > 0)]|length == 0 or .comparable == true' "and nothing is flagged unless there is a crowd"
req c GET /api/v1/risk; expect "and a cashier cannot read it about themselves or anybody else" 403

echo "== if this, then that"
req m GET /api/v1/automation/meta; expect "what a rule can watch for and do" 200
chk '([.triggers[]|select(.available)]|length) >= 3 and ([.actions[]|select(.key=="notify" and .available)]|length) == 1' "with the ones this store cannot use marked"
req m POST /api/v1/automation '{"code":"QAR1","name":"عميل غاب","trigger":"customer_quiet","params":{"days":30},"action":"tag","action_params":{"tag":"غايب"},"cooldown_days":0,"max_per_run":5,"status":"active"}'; expect "a rule is written" 201; RULE=$(j .id)
req m POST /api/v1/automation '{"code":"QABAD","name":"غلط","trigger":"stock_cover","params":{},"action":"coupon","action_params":{"value":10},"cooldown_days":0,"max_per_run":5,"status":"active"}'; expect "an action that needs a customer on a trigger that has none is refused" 400
req m POST /api/v1/automation '{"code":"QABAD2","name":"غلط","trigger":"customer_quiet","params":{},"action":"whatsapp","action_params":{},"cooldown_days":0,"max_per_run":5,"status":"active"}'; expect "and a message with no words is refused" 400
req m POST /api/v1/automation/$RULE/preview '{}'; expect "who it would touch, without touching them" 200
PREVIEW=$(j '.found')
req m GET /api/v1/automation/$RULE/runs; chk '(.items|length) == 0' "a preview really does touch nobody"
req m POST /api/v1/automation/$RULE/run '{}'; expect "and then it really runs" 200
chk '(.found|tonumber) == '"$PREVIEW"'' "on exactly who the preview said"
req m POST /api/v1/automation/$RULE/run '{}'; chk '(.fired|tonumber) == 0' "a second pass touches nobody a second time"
req c GET /api/v1/automation; expect "a cashier does not write the shop's rules" 403

echo "== where an order should come from"
req m POST /api/v1/routing/plan "{\"lines\":[{\"variant_id\":\"$FL\",\"qty\":2}]}"; expect "which branch can fill this basket" 200
chk '.route.branch_id != null and (.route.reason|length) > 0' "with the reason in words, not a guess"
chk '[.candidates[]|select(.complete)]|length >= 1' "and every branch scored on what it really has"

echo "== the shelf in the other branch"
req m GET "/api/v1/endless-aisle?variant_id=$FL"; expect "where else this thing is" 200
chk '(.items|length) >= 1' "with what is really available there"
WH_FAR=$(j '.items[0].warehouse_id')
req m POST /api/v1/endless-aisle/hold "{\"variant_id\":\"$FL\",\"warehouse_id\":\"$WH_FAR\",\"qty\":1,\"customer_label\":\"عميل الرف اللانهائي\"}"; expect "one is held for a named customer" 201
req m GET /api/v1/inventory/stock/$FL; chk '[.levels[]|select(.warehouse_id=="'"$WH_FAR"'" and (.reserved|tonumber) >= 1)]|length == 1' "and the shelf there stops being sellable"
req m POST /api/v1/endless-aisle/hold "{\"variant_id\":\"$FL\",\"warehouse_id\":\"$WH_FAR\",\"qty\":9999,\"customer_label\":\"طماع\"}"; expect "a promise bigger than the shelf is refused" 409

echo "== the order that writes itself"
# A suggestion is only worth testing against a shop that really is about to be short and really has
# somebody to buy from, so both are arranged first: the supplier is marked as the one we buy this from,
# some of it is sold so it has a speed, and the rest is written off so the shelf is nearly bare.
req m PUT /api/v1/suppliers/$SUP/items "{\"items\":[{\"variant_id\":\"$FL\",\"supplier_sku\":\"NL-FL\",\"cost\":60,\"pack_size\":10,\"lead_time_days\":2,\"is_preferred\":true}]}"; expect "the shop says who it buys the flour from" 200
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"receive\",\"reason\":\"QA: رصيد معروف\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":40,\"unit_cost\":60}],\"post\":true}"; expect "a known amount is on the shelf" 201
req m POST /api/v1/pos/sales "{\"register_id\":\"$REG1\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":8}],\"payments\":[{\"method\":\"cash\",\"amount\":1000}]}"; expect "some of it sells, so it has a speed" 201
req m GET /api/v1/inventory/stock/$FL; LEFT=$(j '[.levels[]|select(.warehouse_id=="'"$WH1"'").on_hand][0]')
req m POST /api/v1/inventory/adjustments "{\"warehouse_id\":\"$WH1\",\"kind\":\"damage\",\"reason\":\"QA: تفريغ الرف\",\"lines\":[{\"variant_id\":\"$FL\",\"qty\":$(python3 -c "print(max(1, int(float('$LEFT')) - 6))")}],\"post\":true}"; expect "and the rest is written off so the shelf is nearly bare" 201
req m GET /api/v1/auto-purchase; expect "what the machine would order" 200
chk '(.groups|length) >= 1' "something really is about to run out, from a supplier who sells it"
req m PUT /api/v1/auto-purchase/settings '{"enabled":true,"horizon_days":14,"send":false,"max_value":0}'; expect "and the shop sets how far ahead it looks" 200
chk '.settings.horizon_days == 14 and .settings.send == false' "sending stays off: that is a person's job"
req m POST /api/v1/auto-purchase/draft '{}'; expect "the drafts are prepared" 201
chk '(.created|length) >= 1' "at least one supplier had something worth ordering"
req m GET "/api/v1/purchase-orders?status=draft"; chk '(.items|length) >= 1' "and it is a draft, waiting for a person"
AUTOPO=$(j '.items[0].id')
req m GET /api/v1/purchase-orders/$AUTOPO; chk '.order.status == "draft" and (.order.note|test("لوحده"))' "with a note saying the machine wrote it, not a buyer"
req m POST /api/v1/auto-purchase/draft '{}'; chk '(.created|length) == 0 and (.skipped|length) >= 1' "a second pass does not pile drafts on drafts"

echo "== the alert settings"
req m GET /api/v1/intel/settings; expect "how jumpy the alerts should be" 200
req m PUT /api/v1/intel/settings '{"cover_days":10,"po_silent_days":2,"order_stuck_hours":4}'; expect "and the shop decides" 200
chk '.alerts.cover_days == 10' "and it sticks"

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
