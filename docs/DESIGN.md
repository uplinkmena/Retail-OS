# Design — four looks, one component library

The owner first asked for three directions so each kind of business can look like itself; in v0.30 (2026-10-31) he asked for one professional look for the whole system — «احترافي» `pro` — which every store now opens in. The other three stay selectable. A store picks a look, a brand colour and a default light/dark mode (Settings → الشكل والهوية); staff can override light/dark on their own device.

| Look | Feel | Type | Default for |
|---|---|---|---|
| «احترافي» `pro` | corporate and calm: dark navy sidebar, white work surface, soft depth (`--shadow-1`), tabular numbers; works for any business, light or dark | IBM Plex Sans Arabic + IBM Plex Mono | every store (new and existing, migration 037) |
| «الوردية» `wardiya` | dark, dense, keyboard-first; scan-first POS | Noto Kufi Arabic + JetBrains Mono | supermarket, repair, computer company, chains |
| «الرف» `raff` | light, calm, image-first; photo-grid POS | IBM Plex Sans Arabic + IBM Plex Mono | fashion, electronics, general retail, salons |
| «السوق» `souq` | touch-first signage, bold colour blocks; big-tile POS | Lalezar (display) + Almarai | grocery, roastery, barbers, tablets |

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
