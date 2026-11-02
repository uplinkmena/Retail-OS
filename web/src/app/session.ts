import { ref, computed } from 'vue';
import { api } from '../api';
import { applyTheme } from '../theme';
import { setWords } from '../i18n';
import { setAdminLock } from './adminLock';

/** Current staff member + store (loaded once per page load, refreshed after changes that affect it). */
export const me = ref<any>(null);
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
  applyTheme({ look: p.look || b.look, brand: b.brand, mode: p.mode || b.mode, side: b.side });
}
export const perms = computed<Set<string>>(() => new Set<string>(me.value?.permissions || []));
export const mods = computed<Set<string>>(() => new Set<string>(me.value?.modules || []));
export function can(p: string) { return perms.value.has(p); }
/** A module key, or several joined by «|» when any one of them is enough. */
export function hasModule(k: string) { return k.split('|').some((x) => mods.value.has(x)); }
