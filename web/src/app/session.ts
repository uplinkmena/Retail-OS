import { ref, computed } from 'vue';
import { setHero } from '../ui/decor/hero';
import { api } from '../api';
import { applyTheme, decorDefaults } from '../theme';
import { decorFor } from '../ui/decor/decors';
import { setWords } from '../i18n';
import { setAdminLock } from './adminLock';

/** Current staff member + store (loaded once per page load, refreshed after changes that affect it). */
export const me = ref<any>(null);
/**
 * The Windows program's first-run screen (activate, then open the shop): asked once per page load by the router, and set to false
 * by that screen the moment the shop exists, so «ابدأ» goes on to the shop instead of back to the same form.
 */
export const firstRun = { needed: null as boolean | null };
export async function loadMe() {
  try {
    me.value = await api.get('/api/v1/me');
    setAdminLock(me.value.admin_lock);
    setWords(me.value.tenant.words);
    applyMine();
  } catch { me.value = null; }
  return me.value;
}
/** The store's look and colour, with this staff member's own look and light/dark over them when they chose one. */
export function applyMine() {
  if (!me.value) return;
  const b = me.value.tenant.branding || {}; const p = me.value.user.preferences || {};
  const decor = decorFor(me.value.tenant.template, b.decor);
  // a staff member who picked «شكل نشاطك» for themselves in a store that shows another look gets the decor's own colour with it
  const brand = p.look === 'nashat' && b.look !== 'nashat' ? decorDefaults(decor).brand : b.brand;
  applyTheme({ look: p.look || b.look, brand, mode: p.mode || b.mode, side: b.side, decor });
  setHero(b);
}
/** The shortest password the server takes (src/platform/http.ts PASSWORD_MIN): any on the Windows program, eight on a server. */
export const passwordMin = computed(() => (me.value?.edition === 'desktop' ? 1 : 8));
export const perms = computed<Set<string>>(() => new Set<string>(me.value?.permissions || []));
export const mods = computed<Set<string>>(() => new Set<string>(me.value?.modules || []));
export function can(p: string) { return perms.value.has(p); }
/** A module key, or several joined by «|» when any one of them is enough. */
export function hasModule(k: string) { return k.split('|').some((x) => mods.value.has(x)); }
