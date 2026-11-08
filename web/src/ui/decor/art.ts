import { ref, watch, type Ref } from 'vue';
import type { ArtSet } from './art-types';

/**
 * The goods pictures of «شكل نشاطك», one file per decor (web/src/ui/decor/art/<decor>.ts): a store loads only its own, when its
 * decor is shown. A file that cannot load (an older copy of the page after an update) leaves the line drawings in its place.
 */
const files = import.meta.glob<{ default: ArtSet }>('./art/*.ts');
const loaded = new Map<string, ArtSet>();
const pending = new Map<string, Promise<ArtSet | null>>();

/** Does this decor have goods pictures at all (every decor does today; a new one may not yet). */
export const hasArt = (key: string) => `./art/${key}.ts` in files;
/** The pictures if they are already here. */
export const artNow = (key: string): ArtSet | null => loaded.get(key) || null;
/** The pictures, loaded once. */
export function loadArt(key: string): Promise<ArtSet | null> {
  if (loaded.has(key)) return Promise.resolve(loaded.get(key)!);
  const file = files[`./art/${key}.ts`];
  if (!file) return Promise.resolve(null);
  if (!pending.has(key)) {
    pending.set(key, file().then((m) => { loaded.set(key, m.default); return m.default; }).catch(() => null).finally(() => pending.delete(key)));
  }
  return pending.get(key)!;
}
/** The pictures of a decor that may change, for a component: null until they are here. */
export function useArt(key: () => string): Ref<ArtSet | null> {
  const art = ref<ArtSet | null>(artNow(key())) as Ref<ArtSet | null>;
  watch(key, (k) => {
    art.value = artNow(k);
    if (!art.value) loadArt(k).then((a) => { if (key() === k) art.value = a; });
  }, { immediate: true });
  return art;
}
