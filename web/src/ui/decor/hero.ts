import { reactive } from 'vue';
import { photosOf, loginPhotoOf } from './photos';
import type { DecorKey } from './decors';

/**
 * Which picture the first screen and the login show (branding.hero): the drawing of the goods ('art', where every store starts),
 * a professional photograph of the trade ('photo', web/src/ui/decor/photos.ts), or the owner's own pictures ('own', uploaded).
 */
export type HeroMode = 'art' | 'photo' | 'own';
export const hero = reactive<{ mode: HeroMode; pick: number; own: string[] }>({ mode: 'art', pick: 0, own: [] });

export function setHero(b: any) {
  hero.mode = b?.hero === 'photo' || b?.hero === 'own' ? b.hero : 'art';
  hero.pick = Math.max(0, Number(b?.hero_pick) || 0);
  hero.own = Array.isArray(b?.hero_urls) ? b.hero_urls.filter((x: any) => typeof x === 'string') : [];
}

/**
 * The picture to show for this decor, or null for the drawing. The first screen shows the chosen wide photo; the login's tall side
 * shows the trade's own tall one whichever wide photo was chosen. The owner's own pictures show on both. A missing one falls back
 * to the drawing.
 */
export function heroPicture(decor: DecorKey | string, where: 'home' | 'login' = 'home', mode = hero.mode, pick = hero.pick, own = hero.own): { src: string; pos: string } | null {
  if (mode === 'own' && own.length) return { src: own[pick % own.length], pos: '50% 50%' };
  if (mode === 'photo') {
    if (where === 'login') { const t = loginPhotoOf(decor); if (t) return { src: t.src, pos: t.pos }; }
    const list = photosOf(decor);
    if (list.length) { const ph = list[pick % list.length]; return { src: ph.src, pos: ph.pos }; }
  }
  return null;
}
