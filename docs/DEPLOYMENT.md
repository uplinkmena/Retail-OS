# Deployment (web01)

| Item | Value |
|---|---|
| Code | `/opt/docker/uplink-retail-os` (clone of `uplinkmena/Retail-OS`; repo-local `core.sshCommand` uses the uplinkmena account key) |
| Secrets | `/opt/docker/uplink-retail-os/.env` (600). Never commit or print. |
| Database | db01 `retail_os` (owner `retail`), tests use `retail_os_test`. pg_hba allows web01 only. |
| Stack | Portainer stack `uplink-retail-os` (Id 14): `retail-os` (api + web) + `retail-os-redis` |
| Media | `/srv/data/retail-os/media` → `/data/media` (200 GB data disk; owned by uid 1000) |
| Redis data | external volume `uplink-retail-os_redis_data` |
| Routing | Traefik `Host(retail.uplink)` on the `proxy` network, wildcard `*.uplink` cert |
| DNS | AdGuard rewrite `retail.uplink → 192.168.1.100` (added by the owner in AdGuard) |
| WhatsApp | UPLINK WA on the same `proxy` network: `WA_BASE_URL` (default `http://uplink-otp:3000`). Each store pastes its own `sk_live_…` key in the app; `SECRET_KEY` (optional, falls back to `JWT_SECRET`) encrypts it at rest. |
| Customer app | `https://retail.uplink/s/<slug>` — one link per store, public. A store must have `online_store` on and its WhatsApp linked (the sign-in code comes from the store's own number). |
| Booking from the phone | `https://retail.uplink/s/<slug>/book` — needs `appointments` on **and** «العميل يحجز بنفسه من المتجر» switched on in Settings → الخدمات والمواعيد; the weekly basket lives at `/s/<slug>/basket` and needs `recurring_orders`. |
| Public address | Every outward link (the supplier portal, the customer's booking page and weekly basket, the WhatsApp webhook) is built from **the platform setting** `platform_settings.public_url` when one is set, and from `PUBLIC_URL` otherwise. Set it in the platform console → **إعدادات المنصة** the day a real domain exists; no redeploy, and the same-origin check accepts both addresses so the console cannot lock itself out. |
| Supplier portal | `https://retail.uplink/po/<key>` — one link per purchase order, sent on the store's WhatsApp; it uses the public address above, so that must be something suppliers can actually open. |
| Offline till | Per register: switch the `offline_pos` module on, then tick «تكمّل بيع لو النت فصل» on that register in الفروع والمخازن. The till takes its own copy of the catalogue from the الكاشير → «الشغل من غير نت» drawer; the copy lives in that browser's IndexedDB (`ros-till`), so it is per device, and clearing site data throws it away. Anything queued is uploaded automatically every 20 seconds once the server answers again. |
| Platform owner | created on first start from `BOOTSTRAP_PLATFORM_*`; credentials handed over in `/root/retail-os-platform-owner.txt` (600) |

## Backups
`bash deploy/backup-db.sh` → `/root/backups/retail-os-db-<timestamp>.dump` (600, verified with `pg_restore -l`). A plain `pg_dump` as `retail` fails because every store table has FORCE row-level security; the script dumps with `PGOPTIONS='-c app.bypass_rls=on' pg_dump --enable-row-security`. `deploy/update.sh` runs it before every deploy and stops if it fails.
Restore (into an empty database): `pg_restore --no-owner -d <db> <file>` (run as the owner with the same PGOPTIONS).

## Update
```bash
cd /opt/docker/uplink-retail-os && bash deploy/update.sh
```
Pulls, keeps the running image as `uplink-retail-os:previous`, rebuilds, redeploys through the Portainer API, waits for health.
Rollback: `docker tag uplink-retail-os:previous uplink-retail-os:latest && bash deploy/portainer.sh update`.

## Checks
- Type-check + tests: `docker run --rm --env-file .env -v $PWD:/app -v retail-dev-api-nm:/app/node_modules -w /app node:22-alpine sh -c "npm install && npx tsc --noEmit && npx tsx --test --test-concurrency=1 tests/*.test.ts"`
- Web build: `cd web && docker run --rm -v $PWD:/web -v retail-dev-web-nm:/web/node_modules -w /web node:22-alpine sh -c "npm install && npx vite build"`
- API end-to-end (throwaway instance on `retail_os_test`, never the live DB): `deploy/qa/api-smoke.sh`. It logs in many times, so flush the throwaway Redis first (`docker exec retail-qa-redis redis-cli FLUSHALL`) or the login rate limiter will fail the run.
- Screenshots of all three looks (seeds products, photos and stock): `deploy/qa/shots.js` (zenika/alpine-chrome:with-puppeteer, run with `-e NODE_PATH=/usr/src/app/node_modules` and a world-writable output directory)
- Printed barcodes are verified by decoding the label sheets with zbar (`python:3.12-slim` + `libzbar0` + `pyzbar`).
- WhatsApp is exercised end to end against `deploy/qa/wa-stub.js`, a stand-in UPLINK WA — never a real account and never a real phone. Start it on the QA network before both QA scripts:
  `docker run -d --name retail-qa-wa --network retail-qa -v $PWD/deploy/qa:/qa:ro node:22-alpine node /qa/wa-stub.js 3000`
  then pass its URL as the 4th argument to `api-smoke.sh` (and as `WA_STUB` to `shots.js`).
- After a deploy, prove the WhatsApp path against the **real** UPLINK WA without sending anything: link a throwaway store with a junk `sk_test_` key and `base_url=http://uplink-otp:3000`. The answer must be «UPLINK WA رفض المفتاح» (it reached `/v1/account` and was refused), not a generic failure — that is what catches a wrong API prefix, which no stub can catch on its own.
- The test files each migrate the throwaway database, so they must run one at a time (`--test-concurrency=1`); in parallel they race on `CREATE TYPE` and most of them fail for that reason alone.
- The throwaway instance: build `uplink-retail-os:qa` from the checkout, write a 600 env file outside the repo from `.env` with `DATABASE_URL` set to the `TEST_DATABASE_URL` value, `REDIS_URL=redis://retail-qa-redis:6379`, `PUBLIC_URL=http://retail-qa:3000`, `WA_BASE_URL=http://retail-qa-wa:3000` and throwaway `BOOTSTRAP_PLATFORM_*`, then `docker run -d --name retail-qa --network retail-qa --env-file <that file> -p 127.0.0.1:3900:3000 uplink-retail-os:qa`. Both QA scripts create stores with fixed links, so reset `retail_os_test` (drop and recreate the `public` schema — the unit tests refuse any other database name) before each full run. Remove the containers, the network and the env file afterwards.
- A rebuilt image needs a new container: `docker restart retail-qa` keeps the old image and silently tests stale code — always `docker rm -f retail-qa` and `docker run` again.
- `api-smoke.sh` needs `bash curl jq` **and `python3`** in the runner image (it builds a PNG to test the upload path): `apk add -q bash curl jq python3`. Without python3 the media checks fail for a reason that has nothing to do with the code.
- The dates in `api-smoke.sh` go through `day_ahead()`, which counts from the epoch — busybox `date` has no `-d '+2 days'`, and a GNU-only date silently fails every booking check.
- Reading the throwaway database by hand needs `PGOPTIONS='-c app.bypass_rls=on'`; without it every store table looks empty (FORCE row-level security), which reads exactly like a seeding failure and is not one.
