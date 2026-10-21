import { ref } from 'vue';

/**
 * The platform's own name and logo (set by the operator in /platform/settings). A store's logo still wins on
 * that store's screens; this is what shows where the system speaks for itself, and in the browser tab.
 */
export type Brand = { name: string; logo_url: string | null; icon_url: string; icon_large_url: string };
export const brand = ref<Brand>({ name: 'UPLINKO Retail OS', logo_url: null, icon_url: '/icons/icon.svg', icon_large_url: '/icons/icon.svg' });

let pending: Promise<void> | null = null;
export function loadBrand(force = false): Promise<void> {
  if (pending && !force) return pending;
  pending = fetch('/api/v1/brand', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((b) => { if (b?.name) { brand.value = b; applyIcons(); } })
    .catch(() => undefined);
  return pending;
}
export function setBrand(b: Brand) { brand.value = b; pending = Promise.resolve(); applyIcons(); }

/** The icon address never changes with the logo, so a version on the end makes the tab pick up a new one now. */
function applyIcons() {
  const v = brand.value.logo_url ? `?v=${encodeURIComponent(brand.value.logo_url.split('/')[2] || '')}` : '';
  const set = (rel: string, href: string, type?: string) => {
    let el = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
    if (!el) { el = document.createElement('link'); el.rel = rel; document.head.appendChild(el); }
    el.href = href; if (type) el.type = type; else el.removeAttribute('type');
  };
  const svg = brand.value.icon_url.endsWith('.svg');
  set('icon', brand.value.icon_url + v, svg ? 'image/svg+xml' : 'image/webp');
  set('apple-touch-icon', brand.value.icon_large_url + v);
}
