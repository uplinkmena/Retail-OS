# Used goods with books of their own — «المستعمل»

A second business inside the same shop: buying used phones (tablets, laptops, watches, consoles…) from people and selling them on.
It is switched on per store in Settings › Features (`used_goods`) and has its own permissions (`used.*`). Phase 1 of the brief
«COMPLETE INDEPENDENT USED GOODS MANAGEMENT MODULE» (2026-12-12).

## What is separate, and how

| The shop | Used goods | Kept apart by |
|---|---|---|
| products, stock levels, stock moves, serials | `ug_devices` (one row per device) | its own tables; nothing writes to `stock_*` |
| till sales `INV-…` | sale invoices `UGS-…`, purchase invoices `UGP-…` | own tables and own counters |
| shop drawers, shifts, `cash_movements` | the used-goods box `ug_cash` (per branch) | own table; the box balance is the sum of its rows |
| customers and their credit book (`customers`) | its own people `ug_accounts` (name, phone, national ID, balance) + `ug_ledger` | own table; a seller or buyer of used goods never becomes a shop customer |

**The one door** between the two: a transfer of cash between the box and the person's own open shift
(`POST /used/cash/transfer`). It is written in the box (`from_shop` / `to_shop`) *and* in the shift as cash out / cash in, so both
still count right at closing. Nothing else of the used-goods business reaches a shift.

Cash cannot leave the box when the box does not hold it — a payment the box never had came from somewhere the books do not show,
so it is refused and the screen offers a transfer from the shop instead. Movements of one branch's box are serialised with an
advisory lock.

## A device's life

`purchased → inspection ⇄ maintenance → ready ⇄ reserved → sold`, and `written_off` (with a reason) from any of the first four.
`returned` is reached only by cancelling the purchase; `sold` only by a sale, and back to `ready` only by cancelling it.
Every change is a row in `ug_events`, with who and when.

- **Cost**: the purchase price (`cost`) never changes. Each later cost (repair, parts, accessories, cleaning, transport) is a row of
  its own and adds to `extra_cost`; paid from the box, the box pays it.
- **Profit** of a sold device = its line's `net` (its price, less its share of the invoice discount, plus its share of extras) −
  its whole cost at the moment of the sale (`ug_sale_lines.cost`). Net profit of a period = that − the box's general expenses.
  Money a buyer still owes is revenue already: it is on their account, not missing.
- **Numbers**: IMEI 1, IMEI 2 and serial. An IMEI must be 15 digits with a right Luhn digit. One device in the shop per number at
  a time (sold / returned / written-off devices may come back on a new purchase).
- **Label**: the device's code `UG-000123` as a Code 128 barcode on the 50 × 25 mm serial sticker, with the model and IMEI.

## Invoices

- **Purchase**: one seller, one or more devices, paid in full or in part; the rest is owed to the seller on their account.
  Cancelling it (with a reason, `used.cancel`) sends the devices back and takes the money back as reversal rows; not once a device
  is sold or held.
- **Sale**: devices that are ready (or held) in this branch; discount and extras; paid in full or in part — a buyer who leaves owing
  must be a named person. Cancelling it puts the devices back on the shelf and the money back, as reversals.
- Nothing is deleted. The A4 page of each is at `/used/print/purchase/:id` and `/used/print/sale/:id` (signatures; no cost or
  profit on the buyer's copy).

## The box

Opening balance (once, before any movement), income, expense, transfers with a shop drawer, and the day's closing: the counted
cash against the books; a difference is written as an `adjust` movement so the next day starts from the cash really there.

## Permissions

`used.view`, `used.buy`, `used.inspect`, `used.sell`, `used.cash`, `used.profit` (device costs and profit), `used.cancel`.
The owner gets them all; switching the module on gives nobody else anything. The technician preset has `used.view` + `used.inspect`.

## Switching it off

Every `/used/*` route answers `403 module_disabled`; the menu hides the group; every row stays. Switching it back on shows it all
again. While it is on, the old «شراء المستعمل» page (trade-in into shop stock) leaves the menu; its records and address remain.

## Photos at purchase (optional)

- **Seller's ID card** (front and back, up to 2) and **device photos** (screen, back, scratches, up to 8) can be taken at purchase,
  from the camera (webcam on the PC, the phone's camera) or chosen from a file. None is required.
- Pictures are decoded and re-encoded by the server (EXIF and location gone) and stored **private** (`media_assets.kind` `id_card` /
  `used`). They are served only through `GET /api/v1/used/photos/:id/:size`: a device photo to anyone with `used.view`, an ID card
  only with `used.buy`. Uploading an ID card needs `used.buy` and is written in the audit log; the bench (`used.inspect`) may add
  device photos but not ID cards.
- A purchase may only carry this store's own pictures of the right kind (`ownPhotos`), checked inside the purchase transaction.
- The A4 purchase invoice prints «صورة البطاقة: محفوظة في البرنامج»; the pictures themselves show above it on screen only.
- A device page shows its photos and takes more later (`POST /used/devices/:id/photos`), up to 8; a bought device's photos are kept.

## Device labels

Every «print labels» button (purchase invoice, devices list, device page) opens a dialog first:
size (50 × 25, 60 × 40, or width × height typed), printer dpi, what the barcode reads (device code, or the IMEI/serial — the scan
finds the device either way), which lines show (name, IMEI/serial, price, the numbers under the bars, the shop name), a line of
text under the barcode, and a nudge in mm for a printer that prints off-centre. The name and number on each label can be edited
there (only on the label). The choices stay on that PC (`localStorage ros.used.labels`). The label page prints one label per page
for every sticker size, the typed size included.

## Not in phase 1

Returns and refunds after a sale beyond cancelling, expense categories, stocktaking with scan and approval, reports and exports,
repair-parts suppliers, monthly summaries, employee performance, approvals by a manager's password.

## Code

`migrations/053_used_goods.sql`, `src/modules/used/{core,routes}.ts`, `tests/used-db.test.ts` (TEST 1–10 of the brief),
`web/src/app/used.ts`, `web/src/app/views/Used*.vue`, browser check `deploy/qa/used-shots.js`.
