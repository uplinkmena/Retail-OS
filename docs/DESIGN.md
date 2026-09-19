# Design — three looks, one component library

The owner asked for all three directions so each kind of business can look like itself. A store picks a look, a brand colour and a default light/dark mode (Settings → الشكل والهوية); staff can override light/dark on their own device.

| Look | Feel | Type | Default for |
|---|---|---|---|
| «الوردية» `wardiya` | dark, dense, keyboard-first; scan-first POS | Noto Kufi Arabic + JetBrains Mono | supermarket, repair, computer company, chains |
| «الرف» `raff` | light, calm, image-first; photo-grid POS | IBM Plex Sans Arabic + IBM Plex Mono | fashion, electronics, general retail, salons |
| «السوق» `souq` | touch-first signage, bold colour blocks; big-tile POS | Lalezar (display) + Almarai | grocery, roastery, barbers, tablets |

- Tokens live in `web/src/ui/tokens.css` (`:root[data-look][data-theme]`); only `--brand`/`--brand-ink` are set at runtime (`web/src/theme.ts`), every other brand shade is derived with `color-mix`.
- Fonts for a look load only when that look is used.
- Components (`web/src/ui`) are shared by all looks and use radius, colour and type tokens only.
- Motion is one quiet settle per page and short transitions; `prefers-reduced-motion` switches them off.
- The customer app (M6) inherits the store's look and colour (white-label).
- Visual exploration: https://claude.ai/artifact/7dHNbg1uqZeRkF1REUrC8g
