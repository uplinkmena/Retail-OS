import { reactive } from 'vue';

/** Runtime theming: the store's look (one of three), light/dark, and brand colour. See docs/DESIGN.md. */
export type Look = 'wardiya' | 'raff' | 'souq';
export type Mode = 'light' | 'dark' | 'auto';

const FONTS: Record<Look, string> = {
  wardiya: 'https://fonts.googleapis.com/css2?family=Noto+Kufi+Arabic:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap',
  raff: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap',
  souq: 'https://fonts.googleapis.com/css2?family=Almarai:wght@400;700;800&family=Lalezar&display=swap',
};
export const LOOK_DEFAULTS: Record<Look, { mode: Mode; brand: string }> = {
  wardiya: { mode: 'dark', brand: '#F2B233' },
  raff: { mode: 'light', brand: '#0B5FD6' },
  souq: { mode: 'light', brand: '#0F5C45' },
};

export const theme = reactive<{ look: Look; mode: Mode; brand: string; resolved: 'light' | 'dark' }>({ look: 'wardiya', mode: 'dark', brand: '#F2B233', resolved: 'dark' });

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

function loadFonts(look: Look) {
  const id = `fonts-${look}`;
  if (document.getElementById(id)) return;
  const l = document.createElement('link');
  l.id = id; l.rel = 'stylesheet'; l.href = FONTS[look];
  document.head.appendChild(l);
}

function paint() {
  const root = document.documentElement;
  theme.resolved = theme.mode === 'auto' ? (mq?.matches ? 'dark' : 'light') : theme.mode;
  root.dataset.look = theme.look;
  root.dataset.theme = theme.resolved;
  root.style.setProperty('--brand', theme.brand);
  root.style.setProperty('--brand-ink', inkFor(theme.brand));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--ground').trim() || '#0E1013');
  loadFonts(theme.look);
}

export function applyTheme(p: Partial<{ look: Look; mode: Mode; brand: string }>, remember = true) {
  if (p.look && FONTS[p.look]) theme.look = p.look;
  if (p.mode) theme.mode = p.mode;
  if (p.brand && /^#[0-9a-f]{6}$/i.test(p.brand)) theme.brand = p.brand;
  paint();
  if (remember) { try { localStorage.setItem('ros.theme', JSON.stringify({ look: theme.look, mode: theme.mode, brand: theme.brand })); } catch {} }
}

/** First paint: reuse the last look this browser saw, so a store's staff never see a flash of another look. */
export function bootTheme() {
  let saved: any = null;
  try { saved = JSON.parse(localStorage.getItem('ros.theme') || 'null'); } catch {}
  applyTheme(saved || {}, false);
}
