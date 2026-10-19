# Deployment (web01)

| Item | Value |
|---|---|
| Code | `/opt/docker/trendora-cloud` (clone of `uplinkmena/Retail-OS`; repo-local `core.sshCommand` uses the uplinkmena account key) |
| Secrets | `/opt/docker/trendora-cloud/.env` (600). Never commit or print. |
| Database | db01 `trendora_cloud` (owner `retail`), tests use `trendora_cloud_test`. pg_hba allows web01 only. |
| Stack | Portainer stack `trendora-cloud` (Id 14): `trendora-cloud` (api + web) + `trendora-cloud-redis` |
| Media | `/srv/data/trendora-cloud/media` → `/data/media` (200 GB data disk; owned by uid 1000) |
| Redis data | external volume `trendora-cloud_redis_data` |
| Routing | Traefik `Host(trendora.uplink)` on the `proxy` network, wildcard `*.uplink` cert |
| DNS | AdGuard rewrite `trendora.uplink → 192.168.1.100` (added by the owner in AdGuard) |
| WhatsApp | UPLINK WA on the same `proxy` network: `WA_BASE_URL` (default `http://uplink-otp:3000`). Each store pastes its own `sk_live_…` key in the app; `SECRET_KEY` (optional, falls back to `JWT_SECRET`) encrypts it at rest. |
| Customer app | `https://trendora.uplink/s/<slug>` — one link per store, public. A store must have `online_store` on and its WhatsApp linked (the sign-in code comes from the store's own number). |
| Booking from the phone | `https://trendora.uplink/s/<slug>/book` — needs `appointments` on **and** «العميل يحجز بنفسه من المتجر» switched on in Settings → الخدمات والمواعيد; the weekly basket lives at `/s/<slug>/basket` and needs `recurring_orders`. |
| Public address | Every outward link (the supplier portal, the customer's booking page and weekly basket, the WhatsApp webhook) is built from **the platform setting** `platform_settings.public_url` when one is set, and from `PUBLIC_URL` otherwise. Set it in the platform console → **إعدادات المنصة** the day a real domain exists; no redeploy, and the same-origin check accepts both addresses so the console cannot lock itself out. |
| Supplier portal | `https://trendora.uplink/po/<key>` — one link per purchase order, sent on the store's WhatsApp; it uses the public address above, so that must be something suppliers can actually open. |
| Offline till | Per register: switch the `offline_pos` module on, then tick «تكمّل بيع لو النت فصل» on that register in الفروع والمخازن. The till takes its own copy of the catalogue from the الكاشير → «الشغل من غير نت» drawer; the copy lives in that browser's IndexedDB (`ros-till`), so it is per device, and clearing site data throws it away. Anything queued is uploaded automatically every 20 seconds once the server answers again. |
| Platform owner | created on first start from `BOOTSTRAP_PLATFORM_*`; credentials handed over in `/root/trendora-cloud-platform-owner.txt` (600) |

## Backups
Set up in the platform console → **إعدادات المنصة → النسخ الاحتياطي**. One run writes one file — the database
(custom format, dumped with `app.bypass_rls=on` because every store table has FORCE row-level security), the
media folder, and a manifest — and sends it to up to three places, each succeeding or failing on its own:

| Destination | What it is | Notes |
|---|---|---|
| The machine's own disk | `/data/backups` in the container = `/srv/data/trendora-cloud/backups` on web01 | always on; 600; the one a restore is normally taken from |
| A flash drive or external disk | any drive under `/media`, `/run/media` or `/mnt` carrying the marker file (`UPLINK-BACKUP.txt` by default) | found by the marker, never by a drive letter; the stack bind-mounts `/media` so a drive plugged into the host is visible inside |
| Somewhere else entirely | Nextcloud / any WebDAV: the address, a **Nextcloud app password** (not the account password), and a folder | uploaded with `curl -T`, with connect and total timeouts so an unreachable server can never hold a backup hostage |

- **Encryption is optional and one-way:** with a passphrase set, the file is AES-256-GCM encrypted *before it
  leaves the machine*, so whoever holds the off-site copy holds something they cannot read. **If the
  passphrase is lost the backup cannot be opened by anybody, including us.** The file starts with `UPLKBK1`,
  then a 16-byte salt, a 12-byte IV, the ciphertext and a 16-byte tag.
- **Retention deletes nothing by default.** `keep_local`, the drive's `keep` and the remote `keep` all start
  at zero, which means keep everything. Only a number somebody typed ever removes a file.
- **Every run is a row** in `backups`: size, sha256, how many tables the dump carried, how many photos, and
  one entry per destination with its error if it refused. `/health` carries `backup: { enabled, last, ok,
  age_hours }` so anything watching the box notices a backup that quietly stopped happening.
- **A backup nobody restored is a guess:** «جرّب استرجاعها» restores a copy and counts what came back. It
  needs somewhere to restore *into*, and tries two things in order: a scratch database it creates (the role
  needs `CREATEDB`), then `BACKUP_VERIFY_DATABASE_URL`. **On web01 the scratch route cannot work whatever
  the role may do**, because `pg_hba.conf` names the databases `retail` may connect to one by one
  (`trendora_cloud,trendora_cloud_test`) — a database it creates would be one it cannot then open. So the deployment
  points `BACKUP_VERIFY_DATABASE_URL` at `trendora_cloud_test`, which is disposable by definition (the unit tests
  wipe it too). On a customer's own machine the installer grants `CREATEDB` and the scratch route is used.
- **Restoring for real** (into an empty database):
  ```bash
  # if it is encrypted, open it first with the passphrase, then:
  tar -xf trendora-cloud-<stamp>.tar          # -> db.dump, media.tar.gz, manifest.json
  PGOPTIONS='-c app.bypass_rls=on' pg_restore --no-owner -d <database> db.dump
  tar -xzf media.tar.gz -C /srv/data/trendora-cloud/media
  ```
- `deploy/backup-db.sh` still runs before every deploy and still writes to `/root/backups`; it is deliberately
  independent of the app, because it is the snapshot taken *before* the container it would depend on is
  rebuilt. Files already in `/root/backups` were left where they are.

## Update
```bash
cd /opt/docker/trendora-cloud && bash deploy/update.sh
```
Pulls, keeps the running image as `trendora-cloud:previous`, rebuilds, redeploys through the Portainer API, waits for health.
Rollback: `docker tag trendora-cloud:previous trendora-cloud:latest && bash deploy/portainer.sh update`.

## Checks
- Type-check + tests: `docker run --rm --env-file .env -v $PWD:/app -v retail-dev-api-nm:/app/node_modules -w /app node:22-alpine sh -c "npm install && npx tsc --noEmit && npx tsx --test --test-concurrency=1 tests/*.test.ts"`
- Web build: `cd web && docker run --rm -v $PWD:/web -v retail-dev-web-nm:/web/node_modules -w /web node:22-alpine sh -c "npm install && npx vite build"`
- API end-to-end (throwaway instance on `trendora_cloud_test`, never the live DB): `deploy/qa/api-smoke.sh`. It logs in many times, so flush the throwaway Redis first (`docker exec retail-qa-redis redis-cli FLUSHALL`) or the login rate limiter will fail the run.
- Screenshots of all three looks (seeds products, photos and stock): `deploy/qa/shots.js` (zenika/alpine-chrome:with-puppeteer, run with `-e NODE_PATH=/usr/src/app/node_modules` and a world-writable output directory)
- Printed barcodes are verified by decoding the label sheets with zbar (`python:3.12-slim` + `libzbar0` + `pyzbar`).
- WhatsApp is exercised end to end against `deploy/qa/wa-stub.js`, a stand-in UPLINK WA — never a real account and never a real phone. Start it on the QA network before both QA scripts:
  `docker run -d --name retail-qa-wa --network retail-qa -v $PWD/deploy/qa:/qa:ro node:22-alpine node /qa/wa-stub.js 3000`
  then pass its URL as the 4th argument to `api-smoke.sh` (and as `WA_STUB` to `shots.js`).
- After a deploy, prove the WhatsApp path against the **real** UPLINK WA without sending anything: link a throwaway store with a junk `sk_test_` key and `base_url=http://uplink-otp:3000`. The answer must be «UPLINK WA رفض المفتاح» (it reached `/v1/account` and was refused), not a generic failure — that is what catches a wrong API prefix, which no stub can catch on its own.
- The test files each migrate the throwaway database, so they must run one at a time (`--test-concurrency=1`); in parallel they race on `CREATE TYPE` and most of them fail for that reason alone.
- The throwaway instance: build `trendora-cloud:qa` from the checkout, write a 600 env file outside the repo from `.env` with `DATABASE_URL` set to the `TEST_DATABASE_URL` value, `REDIS_URL=redis://retail-qa-redis:6379`, `PUBLIC_URL=http://retail-qa:3000`, `WA_BASE_URL=http://retail-qa-wa:3000` and throwaway `BOOTSTRAP_PLATFORM_*`, then `docker run -d --name retail-qa --network retail-qa --env-file <that file> -p 127.0.0.1:3900:3000 trendora-cloud:qa`. Both QA scripts create stores with fixed links, so reset `trendora_cloud_test` (drop and recreate the `public` schema — the unit tests refuse any other database name) before each full run. Remove the containers, the network and the env file afterwards.
- A rebuilt image needs a new container: `docker restart retail-qa` keeps the old image and silently tests stale code — always `docker rm -f retail-qa` and `docker run` again.
- `api-smoke.sh` needs `bash curl jq` **and `python3`** in the runner image (it builds a PNG to test the upload path): `apk add -q bash curl jq python3`. Without python3 the media checks fail for a reason that has nothing to do with the code.
- The dates in `api-smoke.sh` go through `day_ahead()`, which counts from the epoch — busybox `date` has no `-d '+2 days'`, and a GNU-only date silently fails every booking check.
- Reading the throwaway database by hand needs `PGOPTIONS='-c app.bypass_rls=on'`; without it every store table looks empty (FORCE row-level security), which reads exactly like a seeding failure and is not one.
