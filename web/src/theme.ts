import { reactive } from 'vue';
import { DECORS, isDecor, type DecorKey, type FontKey } from './ui/decor/decors';
import { decorFonts, injectDecor } from './ui/decor/paint';
import { artNow, hasArt, loadArt } from './ui/decor/art';

/** Runtime theming: the store's look, light/dark, and brand colour. See docs/DESIGN.md. */
export type Look = 'nashat' | 'pro' | 'wardiya' | 'raff' | 'souq' | 'ballour' | 'ghroub' | 'neon' | 'bento' | 'anbar';
export type Mode = 'light' | 'dark' | 'auto';

/** Fonts ship with the app (no Google Fonts): a store on a flaky or offline connection still renders Arabic correctly. */
const FILES: Record<FontKey, () => Promise<unknown>[]> = {
  plex: () => [import('@fontsource/ibm-plex-sans-arabic/400.css'), import('@fontsource/ibm-plex-sans-arabic/500.css'), import('@fontsource/ibm-plex-sans-arabic/600.css'), import('@fontsource/ibm-plex-sans-arabic/700.css')],
  plexmono: () => [import('@fontsource/ibm-plex-mono/400.css'), import('@fontsource/ibm-plex-mono/600.css')],
  kufi: () => [import('@fontsource/noto-kufi-arabic/400.css'), import('@fontsource/noto-kufi-arabic/500.css'), import('@fontsource/noto-kufi-arabic/600.css'), import('@fontsource/noto-kufi-arabic/700.css')],
  jbmono: () => [import('@fontsource/jetbrains-mono/400.css'), import('@fontsource/jetbrains-mono/700.css')],
  almarai: () => [import('@fontsource/almarai/400.css'), import('@fontsource/almarai/700.css'), import('@fontsource/almarai/800.css')],
  lalezar: () => [import('@fontsource/lalezar/400.css')],
  // the decors' own (web/src/ui/decor/decors.ts)
  messiri: () => [import('@fontsource/el-messiri/500.css'), import('@fontsource/el-messiri/600.css'), import('@fontsource/el-messiri/700.css')],
  changa: () => [import('@fontsource/changa/500.css'), import('@fontsource/changa/600.css'), import('@fontsource/changa/700.css'), import('@fontsource/changa/800.css')],
  baloo: () => [import('@fontsource/baloo-bhaijaan-2/500.css'), import('@fontsource/baloo-bhaijaan-2/600.css'), import('@fontsource/baloo-bhaijaan-2/700.css'), import('@fontsource/baloo-bhaijaan-2/800.css')],
  markazi: () => [import('@fontsource/markazi-text/500.css'), import('@fontsource/markazi-text/600.css'), import('@fontsource/markazi-text/700.css')],
  reem: () => [import('@fontsource/reem-kufi/500.css'), import('@fontsource/reem-kufi/600.css'), import('@fontsource/reem-kufi/700.css')],
  rakkas: () => [import('@fontsource/rakkas/400.css')],
};
const LOOK_FONTS: Record<Exclude<Look, 'nashat'>, FontKey[]> = {
  pro: ['plex', 'plexmono'], wardiya: ['kufi', 'jbmono'], raff: ['plex', 'plexmono'], souq: ['almarai', 'lalezar'], ballour: ['plex', 'plexmono'],
  ghroub: ['almarai'], neon: ['plex', 'jbmono'], bento: ['plex', 'plexmono'], anbar: ['plex', 'kufi', 'plexmono'],
};
export const LOOK_DEFAULTS: Record<Look, { mode: Mode; brand: string }> = {
  nashat: { mode: 'light', brand: '#B0174F' }, // the decor's own, really: decorDefaults()
  pro: { mode: 'light', brand: '#F2B233' },
  wardiya: { mode: 'dark', brand: '#F2B233' },
  raff: { mode: 'light', brand: '#0B5FD6' },
  souq: { mode: 'light', brand: '#0F5C45' },
  ballour: { mode: 'light', brand: '#4F46E5' },
  ghroub: { mode: 'light', brand: '#E11D48' },
  neon: { mode: 'dark', brand: '#00E5FF' },
  bento: { mode: 'light', brand: '#0F766E' },
  anbar: { mode: 'dark', brand: '#D4A944' },
};

/** Every look by name, for a staff member choosing their own (the store's descriptions come from the server, for the owner). */
export const LOOK_NAMES: Record<Look, { ar: string; en: string }> = {
  nashat: { ar: 'شكل نشاطك', en: 'Your trade' },
  pro: { ar: 'احترافي', en: 'Professional' }, wardiya: { ar: 'الوردية', en: 'Shift' }, raff: { ar: 'الرف', en: 'Shelf' }, souq: { ar: 'السوق', en: 'Market' },
  ballour: { ar: 'بلّور', en: 'Frost' }, ghroub: { ar: 'غروب', en: 'Sunset' }, neon: { ar: 'نيون', en: 'Neon' }, bento: { ar: 'بنتو', en: 'Bento' }, anbar: { ar: 'عنبر', en: 'Amber' },
};

/** The «احترافي» look's sidebar: dark navy, or light like the other UPLINKO consoles (a store setting). */
export type Side = 'dark' | 'light';
export const theme = reactive<{ look: Look; mode: Mode; brand: string; side: Side; decor: DecorKey; resolved: 'light' | 'dark' }>({ look: 'wardiya', mode: 'dark', brand: '#F2B233', side: 'dark', decor: 'shop', resolved: 'dark' });
/** «شكل نشاطك»: where a decor starts — its own side (light or dark) and its own colour */
export const decorDefaults = (k: DecorKey) => ({ mode: DECORS[k].mode as Mode, brand: DECORS[k].brand });

const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
mq?.addEventListener('change', () => { if (theme.mode === 'auto') paint(); });

/** Black or white text on top of a colour, whichever reads better (WCAG relative luminance). */
export function inkFor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#15120A' : '#FFFFFF';
}

const loaded = new Set<FontKey>();
function loadFonts(keys: FontKey[]) {
  for (const k of keys) {
    if (loaded.has(k)) continue;
    loaded.add(k);
    Promise.all(FILES[k]()).catch(() => loaded.delete(k));
  }
}

function paint() {
  const root = document.documentElement;
  theme.resolved = theme.mode === 'auto' ? (mq?.matches ? 'dark' : 'light') : theme.mode;
  root.dataset.look = theme.look;
  root.dataset.theme = theme.resolved;
  // «شكل نشاطك»: the decor's stylesheet and its finish; any other look leaves no trace of it
  if (theme.look === 'nashat') {
    // the goods on the floor come with the decor's own pictures (a file of their own, loaded once): plain floor until they are here
    const k = theme.decor;
    injectDecor(k, artNow(k), hasArt(k));
    if (!artNow(k) && hasArt(k)) loadArt(k).then((art) => { if (theme.look === 'nashat' && theme.decor === k) injectDecor(k, art, false); });
    root.dataset.decor = k; root.dataset.finish = DECORS[k].finish;
  }
  else { delete root.dataset.decor; delete root.dataset.finish; }
  root.dataset.side = theme.side;
  root.style.setProperty('--brand', theme.brand);
  root.style.setProperty('--brand-ink', inkFor(theme.brand));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--ground').trim() || '#0E1013');
  loadFonts(theme.look === 'nashat' ? decorFonts(DECORS[theme.decor]) : LOOK_FONTS[theme.look]);
}

export function applyTheme(p: Partial<{ look: Look; mode: Mode; brand: string; side: Side; decor: DecorKey | string | null }>, remember = true) {
  if (p.side === 'dark' || p.side === 'light') theme.side = p.side;
  if (p.look && p.look in LOOK_DEFAULTS) theme.look = p.look;
  if (isDecor(p.decor)) theme.decor = p.decor;
  if (p.mode) theme.mode = p.mode;
  if (p.brand && /^#[0-9a-f]{6}$/i.test(p.brand)) theme.brand = p.brand;
  paint();
  if (remember) { try { localStorage.setItem('ros.theme', JSON.stringify({ look: theme.look, mode: theme.mode, brand: theme.brand, side: theme.side, decor: theme.decor })); } catch {} }
}

/** First paint: reuse the last look this browser saw, so a store's staff never see a flash of another look. */
export function bootTheme() {
  let saved: any = null;
  try { saved = JSON.parse(localStorage.getItem('ros.theme') || 'null'); } catch {}
  applyTheme(saved || {}, false);
}
