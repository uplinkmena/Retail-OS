# Architecture

## Shape
A modular monolith (one Node 22 / Fastify process + Redis), PostgreSQL 16 on db01, one Vue 3 web build that serves three surfaces: the store back office (`/`), the UPLINK platform console (`/platform`) and — from M6 — the customer PWA and the driver app.

```
src/
  catalog/      single sources of truth: permissions + role presets, modules (feature flags), business templates, looks, units
  platform/     db (tenant transactions), auth (sessions, guards), audit (hash chain), media (images), http helpers, errors
  modules/      one folder per domain: routes (+ service when shared)
migrations/     plain SQL, applied once in order at start-up
web/src/        ui/ (component library + tokens for the 3 looks), shell/, app/ (store), platform/ (UPLINK console)
```

## Configuration over customisation
A store = template + its own overrides.
- **Business template** (`catalog/templates.ts`, 12): starting modules, roles, look, units, behaviour flags, starter categories.
- **Modules** (`catalog/modules.ts`, 55): switched per store in `tenant_modules`; dependencies are closed automatically (`withDependencies`), turning one off refuses (or cascades) when others need it. Enforced on the server with `needModule()`.
- **Roles** (`catalog/permissions.ts`, 65 permissions, 12 presets): stored per store; the owner role is fixed and always holds every permission.
- **Look** (`catalog/themes.ts`): «الوردية» wardiya / «الرف» raff / «السوق» souq + brand colour + light/dark. Tokens in `web/src/ui/tokens.css`, applied at runtime by `web/src/theme.ts`.

## Store isolation (multi-tenancy)
1. Every tenant table carries `tenant_id` and has **PostgreSQL Row-Level Security with FORCE** (policy `tenant_isolation`, created by `enable_tenant_rls()`).
2. Requests run inside `withTenant(id, fn)`, which sets `app.tenant_id` for that transaction only. Platform work uses `asPlatform()` (`app.bypass_rls`). With neither set, queries see **no** tenant rows (fails closed).
3. Child tables reference `(tenant_id, id)` pairs, so a row can never point at another store's row.
4. App code still filters by `tenant_id` everywhere; RLS is the second wall.
Proven by `tests/isolation.test.ts` against a real database (`retail_os_test`).

## Auth & sessions
- Staff: store code + username + password (scrypt). JWT in an httpOnly cookie (`ros_staff`, SameSite=Lax, 12 h) carrying user, store and `session_version`; every request reloads the user, roles, modules and store status, so disabling a user, resetting a password or suspending a store takes effect immediately.
- Temporary passwords (new staff, resets) are shown once and force a change at next login (`must_change_password`; only `/me`, `/auth/password` and `/account` are reachable until then).
- 5 wrong passwords lock the account for 15 minutes; per-IP rate limit on login; unknown store/user costs the same time as a real check.
- Cookie-authenticated writes require a same-origin `Origin`/`Referer` (CSRF defence next to SameSite).
- Platform (UPLINK staff): separate table, cookie (`ros_platform`, SameSite=Strict, 8 h) and audit log.

## Anti-escalation
Nobody can grant a role, create a role, or act on a colleague holding permissions they do not hold themselves; only an owner can grant the owner role or manage another owner; the last active owner cannot be disabled, deleted or demoted; nobody can change their own roles or status.

## Audit
`audit_log` is append-only (trigger) and hash-chained **per store** (advisory lock per store), recording actor, IP, request id, before/after. `GET /audit/verify` recomputes the chain. Platform actions go to `platform_audit_log` (and to the store's own log when they touch a store).

## Media
Uploads are decoded and re-encoded to WebP by sharp (validates the file, strips EXIF/GPS, no SVG). Files are content-addressed under `/srv/data/retail-os/media/blobs/aa/bb/<sha256>-<variant>.webp`, so identical images are stored once; each store still gets its own `media_assets` row. `tenant_id NULL` rows are the platform-global catalogue (readable by every store, writable only by the platform) — used by the shared barcode catalogue in M2.

## Catalogue (M2)
- **Every sellable thing is a variant.** A simple product has exactly one default `product_variants` row; stock (M3) and sales (M4) always reference variants. Removed variants are archived, never deleted, so history keeps its references.
- **Packs:** `product_units` (1 carton = 24 pieces, optional pack price and pack barcode). **Barcodes** are unique per store (`barcodes(tenant_id, code)`); the same code can exist in many stores. UPC-A is matched with or without the leading zero.
- **Scale barcodes:** per-store config (prefixes, PLU length, value length, weight-in-grams or price) decoded by `/catalog/scan`, which also resolves product barcodes, pack barcodes and SKUs — the POS (M4) uses the same endpoint.
- **Prices:** every price/cost/wholesale change is written to `price_changes`; `price_changed_at` vs `label_printed_at` drives the “prices changed → print new shelf labels” list. Staff without `product.price` cannot change prices; without `product.cost` they never see or change cost.
- **Photos:** uploaded once per product (`product_media`, primary = `products.image_media_id`) and shown everywhere in the store. Any user with `media.manage` (cashiers included) can add a photo.
- **UPLINK barcode catalogue (platform-wide):** when a store adds a photo to a product with a real GTIN, the NAME + PHOTO (never price, stock or the store's identity) are offered as a `global_contributions` row with a platform-global media copy (same file on disk, `tenant_id NULL`, status `pending`, not served publicly). UPLINK approves or rejects in the platform console (optional auto-approve). On approval `global_products[barcode]` is set and every store selling that barcode without a photo receives it (`product_media.source = 'global'`); stores that add the barcode later get it on save. A store's own upload always replaces a catalogue photo as primary. Stores can opt out (Settings → Catalogue) of both sharing and receiving.
- **CSV import** is validated in a dry run first, then applied all-or-nothing in one transaction (match by barcode, then SKU). Export neutralises spreadsheet formulas.

## Inventory (M3)
- **One writer.** Every balance change goes through `applyMove()`: it locks the `stock_levels` row for that (warehouse, variant), does the arithmetic in PostgreSQL numerics, and writes one `stock_moves` row carrying `balance_after`. Nothing else may update `on_hand`. `stock_moves` has the same append-only trigger as the audit log, so the ledger always explains the balance.
- **Cost** is a weighted average per warehouse: an inbound move mixes its unit cost into `avg_cost`; an outbound move is valued at the current average and never changes it. Staff without `product.cost` never receive cost, value or average in any response.
- **Documents:** `stock_adjustments` (receive / opening / found / damage / loss / expired / consume / correction — the kind fixes the direction), `stock_transfers` (source is debited on send and the destination shows `incoming`; on receive the shortfall stays on the line as a real loss, because the goods did leave), `stock_counts` (one open count per warehouse, enforced by a partial unique index). A count posts the difference against the balance **at post time**, not against the sheet's snapshot, so a sale during the count is never erased.
- **Approval:** an adjustment worth at least `settings.inventory.approval_value` waits as `pending` until someone with `approval.decide` approves it; nobody can approve their own document unless they own the store.
- **Batches:** `stock_batches` is one lot per (warehouse, variant, batch number, expiry). Outbound moves on an expiry-tracked product allocate FEFO — earliest expiry first — and split into one ledger row per lot. Expired lots are written off as an `expired` adjustment in one click.
- **Serials/IMEI:** `stock_serials` is one row per physical piece, unique per store, moving between `in_stock`, `in_transit`, `sold`, `returned` and `scrapped`; a serialised item always moves one ledger row per piece and its quantity is the number of serials.
- **Reservations** hold stock without moving it: `stock_levels.reserved` is recomputed from the open `stock_reservations` rows, and `available = on_hand − reserved`. Orders (M6) and the POS (M4) will write the same table.
- **Warehouse scope:** staff see the warehouses of their branches plus store-wide central ones; moving stock in a branch they are not assigned to (or in a central warehouse) needs all-branch access.

## Point of sale (M4)
- **One engine, three tills.** `scan` (keyboard first), `grid` (photos) and `touch` are three presentations of the same cart, chosen by the store's look (wardiya → scan, raff → grid, souq → touch), overridable per store and per register. The arithmetic lives in `src/modules/pos/service.ts` and is mirrored line-for-line in `web/src/app/pos/cart.ts` so the screen and the receipt never disagree; the server still decides and its answer wins.
- **Prices are never trusted from the browser.** A price that arrives with a line is treated as an override and only honoured for someone holding `pos.price_override`. Tax follows the store: an inclusive price already contains it (the receipt shows how much), an exclusive one gets it added. An invoice discount is spread across the lines by value, so every line's tax stays right and the lines always add up to what the customer paid.
- **Limits and the manager at the till.** A discount above `settings.pos.max_discount_pct` needs `pos.discount_override`. When the cashier does not hold it, `POST /pos/authorize` takes a manager's own username and password, checks the permission, and returns a 3-minute JWT naming exactly the actions allowed; the sale carries `authorized_by`, and both the attempt and the approval are in the audit log.
- **Stock and money move together.** Completing a sale issues stock through the M3 engine (`reason = 'sale'`, FEFO on lots, one ledger row per serialised piece), writes the payments, charges the customer's account and updates the shift — all in one transaction. A void restocks and reverses the account; a return creates its own `RET-` document, puts the goods back unless they are marked damaged, and leaves `returned_qty` on the original line.
- **The drawer.** One open shift per register (partial unique index). Expected cash = opening float + cash taken − change given − cash refunded + cash in − cash out, computed from the payment rows, never typed; the cashier types only what they counted, and the difference is recorded. A shift cannot close while a basket is parked on it. Cash collected against a credit account while a shift is open is added to the drawer as a movement, or the count would never add up.
- **The credit book** (`customer_ledger`) is append-only like the stock ledger: a credit sale, a collection, a refund or a manual adjustment each write one row with the balance after it. A credit sale needs a customer with a limit, and never passes it.
- **Hardware.** Receipts print from the browser (80 mm roll or A4, with the invoice barcode), and the customer display is a second window fed over a `BroadcastChannel` — no driver, no install. Opening the cash drawer and Sunmi's own hardware need a native bridge, which belongs with the offline till in M10.

## WhatsApp & notifications (M5)
- **One carrier behind one seam.** `MessagingProvider` is the only thing that knows how a message travels; `UplinkWhatsAppProvider` speaks to UPLINK WA (`POST /v1/messages/send`, `Authorization: Bearer sk_…`, `Idempotency-Key: ros-<outbox id>`). Each store links **its own** number: its own client and its own API key in UPLINK WA, pinned to its own channel there. The key is sealed with AES-256-GCM before it touches the database, is never returned by any route, and the screen shows only its first eight and last four characters.
- **Nothing sends from a request.** A business event writes a `message_outbox` row inside the same transaction that writes the sale, behind a savepoint — so a rolled-back sale can never text anybody, a failed message can never lose a sale, and a committed sale always leaves its receipt behind even when the carrier is down. A dispatcher (one instance at a time, a short Redis lease) claims due rows with `FOR UPDATE SKIP LOCKED`, marks them `sending` before the network call, and writes back what happened.
- **Failure has two kinds.** The provider says whether trying again could help. A hiccup (no channel, rate limit, timeout) backs off 30 s → 2 m → 10 m → 45 m → 3 h and then gives up; a decision (invalid number, blocked, no credit) fails on the first attempt with the provider's own reason next to the row. A refused key stops that store, marks the connection `error` and says so in the notification centre. A row stuck in `sending` for five minutes goes back in the queue.
- **Delivery status.** UPLINK WA tells its clients about sending and failing through a signed webhook (`POST /api/v1/wa/webhook/:tenant`, HMAC over `timestamp.body`, five-minute window, verified against that store's own secret). It does not carry "delivered" or "read", so those are asked for instead: every recently sent message is looked up until it reaches a final state. A receipt never moves a message backwards.
- **Templates.** One editable template per event per store, seeded from `src/modules/messaging/events.ts` — the single list of what the system can actually send. A line holding a variable that came out empty disappears, which is how one receipt template serves a sale with a discount and a sale without one. A template may only use variables its own event fills; the screen previews the wording with sample values before it is saved.
- **Quiet hours and the owner's report.** An urgent message (the customer is at the counter) ignores quiet hours; a calm one has its `next_attempt_at` moved to the end of the window, computed by PostgreSQL in the store's own timezone. The daily report, the low-stock sweep and the expiry sweep run on the same dispatcher tick, each deduplicated by a key that contains the store's local date, so a restart cannot send the same report twice.
- **The notification centre** carries what WhatsApp is the wrong place for — a shelf that ran short, a drawer that did not balance, a receipt that never arrived. Rows are filtered by the permission they name, and read state is per person.

## Orders from home (M6)
- **One order engine, every channel.** An order carries where it came from (`online`, `phone`, `chat`, `pos`), whether it is collected or delivered, and a state machine written once (`placed → confirmed → preparing → ready → out_for_delivery → completed`, with `cancelled` reachable until the goods change hands). Every move writes an append-only `order_events` row naming who moved it, so the timeline is evidence rather than a guess.
- **An order is a promise, and a promise holds stock.** Confirming reserves through the M3 reservation table (`ref_type='order'`), which is what keeps the shelf honest between two customers ordering the last bag. Cancelling releases it; handing over fulfils it.
- **The handover is a sale.** `completeOrder` lets the hold go and then calls the till's own `completeSale`: stock leaves through the M3 ledger, payments are written, the customer's account is charged, the drawer is updated — one transaction, the same code a counter sale runs. `sales.order_id` links the two, `sales.register_id` is null when nobody was at a till, and the prices honoured are the ones the customer agreed to, not today's catalogue.
- **The trip is a line, not a surcharge.** The delivery fee is a per-store service product (`sku = '__delivery__'`), priced from the zone table and added to the basket, so tax, the receipt, returns and the totals all treat it like anything else the shop sells — and the order's total and the invoice's total are equal by construction.
- **The customer's door is its own door.** `/api/v1/shop/:slug/*` is resolved to exactly one store before any handler runs, browsing needs no account, and ordering needs a phone proved by a code that UPLINK WA makes, keeps and checks — sent from the store's own number. The session is a separate cookie (`ros_shop`) from staff and platform ones, and `customers.session_version` cuts every device at once.
- **The driver holds the cash, not the drawer.** Money taken at the door is written to `driver_cash` under his name; handing it in moves it out of his custody and into an open shift as a `cash_movements` row, so the count at closing still adds up.
- **On the phone it is the shop's app.** The manifest is generated per store (its name, its colours, its logo), and the service worker keeps the app shell available on a weak connection while never caching an API answer — a stale price or order status is worse than a spinner.

## Customers and loyalty (M7)
- **Points are money the shop owes, so they are kept the way money is kept.** `loyalty_ledger` is append-only (the same `audit_append_only()` trigger the stock and credit ledgers use), every row carries `balance_after`, and `movePoints()` is the only writer in the codebase. A balance is therefore never a number somebody set — it is the sum of lines a shop can read out to a customer who argues.
- **A tier is earned, not given back.** `customers.lifetime_points` only ever grows, so spending points can never drop somebody a level; the tier is recomputed from the ladder in `settings.loyalty.tiers` after every move, and the customer hears about a climb once, through the outbox.
- **The three ways a basket gets cheaper are the shop's rules, not the cashier's judgement.** `allowanceFor()` works out the tier discount, then the coupon on what is left, then points for the remainder, capped so points can never pay for more of a basket than the store allows. That total is an *allowance*: it bypasses the cashier's discount limit because nobody exercised discretion, while a discount the cashier chooses still goes through `checkDiscount()` and the manager. The till never does this arithmetic — it posts the basket to `POST /pos/price` and shows what comes back, so the screen and the receipt are the same number.
- **Spending and earning happen inside the sale's transaction.** `applyLoyalty()` runs after the totals are final: points are spent first, then earned on `total − tax` at the tier's multiplier. Voiding a sale reverses both exactly; a partial return claws back proportionally. Points that expire are taken FIFO by `expireDuePoints()`, oldest earning first, so a customer never loses a newer point while an older one is still alive.
- **A coupon is a promise with a ceiling and a date.** Code, window, minimum, maximum discount, total uses, uses per customer, which branch, which channel — all checked server-side in `checkCoupon()`, and every use writes a `coupon_redemptions` row naming the person and the invoice. A coupon somebody has used is paused rather than deleted, so old invoices keep pointing at something real.
- **Referrals pay after a real purchase, never for signing up.** A code is minted per customer, `attachReferrer()` refuses a customer who has already bought or already used one, and `settleReferral()` only pays once the invited friend's first purchase clears the store's minimum — which is what stops a referral programme from being a way to mint points.
- **A review is read before it is shown.** Customers may only rate an order that was theirs and arrived, or a product they actually bought; every review lands `pending`, a person publishes or rejects it, and only published ones reach the public `GET /shop/:slug/reviews` — where a first name is enough, because a review is a voice, not a phone book.
- **The waiting list runs on a clock, not on one movement.** `backInStockTick()` wakes every way stock can arrive — a delivery, a transfer, a return, a count — and tells each waiting customer once, through the same outbox as everything else.

## Integrations
UPLINK Control Center already reserves slug `retail-os`, `https://retail.uplink` and `http://retail-os:3000/health`; licensing/SSO wiring is M12.
