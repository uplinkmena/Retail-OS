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
# chk <jq filter> <label> : the filter must be true for the check to pass (numbers come back as strings from pg)
chk() { echo "$BODY" | jq -e "$1" >/dev/null 2>&1 && ok "$2" || bad "$2" "$(echo "$BODY" | head -c 200)"; }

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
