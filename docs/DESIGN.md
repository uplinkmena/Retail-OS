# Design — nine looks, one component library

The owner first asked for three directions so each kind of business can look like itself; in v0.30 (2026-10-31) he asked for one professional look for the whole system — «احترافي» `pro` — which every store now opens in. The other three stay selectable. A store picks a look, a brand colour and a default light/dark mode (Settings → الشكل والهوية); staff can override light/dark on their own device.

| Look | Feel | Type | Default for |
|---|---|---|---|
| «احترافي» `pro` | corporate and calm: dark navy sidebar, white work surface, soft depth (`--shadow-1`), tabular numbers; works for any business, light or dark | IBM Plex Sans Arabic + IBM Plex Mono | every store (new and existing, migration 037) |
| «الوردية» `wardiya` | dark, dense, keyboard-first; scan-first POS | Noto Kufi Arabic + JetBrains Mono | supermarket, repair, computer company, chains |
| «الرف» `raff` | light, calm, image-first; photo-grid POS | IBM Plex Sans Arabic + IBM Plex Mono | fashion, electronics, general retail, salons |
| «السوق» `souq` | touch-first signage, bold colour blocks; big-tile POS | Lalezar (display) + Almarai | grocery, roastery, barbers, tablets |
| «بلّور» `ballour` | frosted glass on a soft daylight aurora; at night the same glass on a dark one | IBM Plex Sans Arabic + IBM Plex Mono | (v0.38) any business that wants a modern look |
| «غروب» `ghroub` | glass on a warm sunset gradient; dusk at night; gradient primary button | Almarai | beauty, sweets, cafés, gifts |
| «نيون» `neon` | dark glass with cyan edges on a faint grid, KPI numbers in a mono face; by day clean white with the same edges | IBM Plex Sans Arabic + JetBrains Mono | phones, electronics, games |
| «بنتو» `bento` | big rounded cards that float, no borders, pill buttons, no glass (the lightest on a slow PC) | IBM Plex Sans Arabic + IBM Plex Mono | any; weak PCs |
| «عنبر» `anbar` | onyx and gold, hairlines of gold, Kufi headings; ivory and gold by day | Noto Kufi Arabic (headings) + IBM Plex Sans Arabic | perfumes, jewellery, fashion |

- Tokens live in `web/src/ui/tokens.css` (`:root[data-look][data-theme]`); only `--brand`/`--brand-ink` are set at runtime (`web/src/theme.ts`), every other brand shade is derived with `color-mix`.
- Fonts for a look load only when that look is used.
- Components (`web/src/ui`) are shared by all looks and use radius, colour and type tokens only.
- Motion is one quiet settle per page and short transitions; `prefers-reduced-motion` switches them off.
- The customer app (M6) inherits the store's look and colour (white-label).
- Visual exploration: https://claude.ai/artifact/7dHNbg1uqZeRkF1REUrC8g

## v0.30 — the professional look (ui-ux-pro-max)
- Direction from the ui-ux-pro-max design-system search (dense dashboard, subtle motion, flat with soft depth); its suggested Latin-only font was replaced by IBM Plex Sans Arabic (Arabic + Latin drawn as one family).
- The look's layout no longer decides the till: a store keeps its POS layout (scan / grid / touch) — migration 037 pins it before switching the look, and new stores get it from their template.
- Sidebar tokens (`--side-bg`, `--side-ink*`, `--side-on*`, `--side-line`) let a look have its own sidebar; other looks keep the old tile sidebar.
- Sidebar groups fold: the first two and the one you are in stay open, the rest remember what you chose (`ros.nav.groups`).
- `UiInput` now passes `aria-label` to the input itself (it used to land on the wrapper).

## v0.35 — a dashboard that answers, and a shell that gets out of the way (ui-ux-pro-max + the UPLINK UI/UX spec)
The spec's own test for a dashboard (§12): *what is happening, is anything wrong, what needs me, what can I do now* — and «not a card wall». The store's first screen used to be a setup list, six counters with no context and the raw audit log. Now:
- **What is happening:** today's sales with yesterday beside it (never a % against a day that is still open), the last *full* week against the one before (a fair %, with an arrow and a sign), invoices with the average basket, profit for whoever may see cost. One run of 14 bars (`SalesChart`): today in the brand colour, full days quiet, every bar focusable and read out, the same numbers in a hidden table. Top five sellers of the week.
- **What needs me:** one list, each line a sentence, a reason and a door (the door opens the list already filtered: `/stock?state=low`, `/customers?state=debtors`) — open shifts (and how long), new online orders waiting, items below their reorder point (named), batches near expiry, customers who owe (and how much). Nothing needs you → one calm line. Only what the person may open and the store has.
- **Setting up** is one line with a progress ring and the next step; the full list is a click away. The roadmap block («M29…») is gone from the owner's screen.
- **Activity** reads as sentences: 215 audit events had no label and showed their raw key; a short noun/subject/verb table (`app/labels.ts`) now makes every one readable in Arabic and English.
- `UiStat` shows value + unit + context (`hint`) + a signed delta (`delta`) + a run of days (`spark`); numerals dropped from 34 to 28 px («oversized type everywhere» is on the spec's NEVER list).
- **Shell:** the sidebar folds to an icon rail (the choice is the device's: `ros.nav.rail`; tooltips and labels keep it accessible; phones keep the drawer), a breadcrumb says where you are (group › page), and the till is one click from any page (top bar).
- **Light sidebar (store setting, «احترافي» only):** the dark navy sidebar stays the default; a store can switch to a light one (Settings → الشكل والهوية → القايمة الجانبية) — the look of the other UPLINKO consoles. It is one attribute (`data-side`) and the `--side-*` tokens; the dark theme keeps its dark sidebar.
- **Till:** payment methods are four large radios with icons and their key (F8–F11), offers/discount/park are quieter dashed buttons, and the finish button is 58 px.
- **Printing:** long receipts no longer risk an overflow (the receipt bytes are built into one buffer instead of spread into a call — about 130 k bytes broke `push(...)`), jobs are queued so two prints never interleave, the printer's COM port is remembered (a scanner on another port is not mistaken for it), and a printer Windows holds with its own driver now says so in plain words. The bytes are covered by `tests/escpos.test.ts`.

## v0.38 — five more looks, three of them glass, and a look of one's own (ui-ux-pro-max)
- **Direction:** the ui-ux-pro-max design-system search for a retail POS SaaS came back with Glassmorphism (light preferred, contrast 4.5:1, reduced motion), with Aurora UI, Bento Grid and a dark luxury palette as the other directions; Latin-only fonts were again replaced by the Arabic families the program already ships (offline).
- **Where:** `web/src/ui/looks-2026.css` (loaded after `tokens.css`), the catalogue in `src/catalog/themes.ts`, fonts and default colours in `web/src/theme.ts`. Each look has a light and a dark palette, and the store's own colour still drives `--brand`.
- **The glass:** one finish for بلّور, غروب and نيون: the page background is the look's `--aurora` (fixed), and panels, sidebar, top bar, dialogs, menus and the till's panes are translucent tiles with `backdrop-filter: blur(16–20px) saturate(150%)` and a light edge (`--glass-edge`). The glass is never thinner than 58% (light) or 55% (dark), lines and badges are tints, so body text stays at 4.5:1 or better. `prefers-reduced-transparency: reduce` gets the same colours solid.
- **A look of one's own:** the owner picks the store's look (Settings → شكل النظام); any staff member can pick another for themselves only in «حسابي» (`PUT /api/v1/me/preferences {look}`; `null` = the store's again), kept with their account on every device. `applyMine()` in `web/src/app/session.ts` lays the person's look and light/dark over the store's. Proven by `tests/look-preference-db.test.ts` and `deploy/qa/looks-shots.js` (every look, light and dark, on the overview, the till and the products list).
