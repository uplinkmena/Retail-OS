import type { DecorKey } from './decors';

/**
 * «صورة احترافية»: big photographs of each trade, the second picture «شكل نشاطك» offers beside its drawing of the goods (Ibrahim,
 * 2026-11-08: «لكل سيستم صورة تانية في الهوية ومتمسحش القديم… صورة كبيرة بشكل احترافي»). The drawing stays the default; the owner
 * picks in Settings › الشكل والهوية, or uploads pictures of his own (hero.ts).
 * Two wide photos per trade for the first screen, and one tall one for the login's side. Every one is free for commercial use under
 * the Unsplash licence and carries no brand; its Unsplash id is kept so it can be found again. WebP, 1600 px wide (login 960).
 * `pos` keeps the subject in frame when a photo is cropped to the banner.
 */
const FILES = import.meta.glob('./photos/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export type HeroPhoto = { src: string; pos: string; credit: string };
const at = (name: string) => FILES[`./photos/${name}.webp`] || '';
const w = (name: string, id: string, pos = '50% 50%'): HeroPhoto => ({ src: at(name), pos, credit: `unsplash:${id}` });
const l = w;

export const PHOTOS: Partial<Record<DecorKey, { wide: HeroPhoto[]; login: HeroPhoto }>> = {
  atelier: { wide: [w('atelier-1', '1606501126768-b78d4569d3f9'), w('atelier-2', '1673201229733-69d19c5c4a87')], login: l('atelier-login', '1578353022142-09264fd64295') },
  bakery: { wide: [w('bakery-1', '1568254183919-78a4f43a2877'), w('bakery-2', '1587241321921-91a834d6d191')], login: l('bakery-login', '1566698629409-787a68fc5724') },
  barber: { wide: [w('barber-1', '1585747860715-2ba37e788b70'), w('barber-2', '1781455793310-8427c96454c7')], login: l('barber-login', '1773904215697-e6c21fc27ac2') },
  beauty: { wide: [w('beauty-1', '1633681926022-84c23e8cb2d6'), w('beauty-2', '1580618672591-eb180b1a973f')], login: l('beauty-login', '1781450090585-1a511b7066d9') },
  blueprint: { wide: [w('blueprint-1', '1687422810663-c316494f725a'), w('blueprint-2', '1683115099191-51e617fc5ff1')], login: l('blueprint-login', '1678184095759-db539ff697a2') },
  boutique: { wide: [w('boutique-1', '1441984904996-e0b6ba687e04'), w('boutique-2', '1718985342149-7178154e0aee')], login: l('boutique-login', '1555529771-835f59fc5efe') },
  diner: { wide: [w('diner-1', '1783447036642-90a65ff85a0f'), w('diner-2', '1504674900247-0877df9cc836')], login: l('diner-login', '1502998070258-dc1338445ac2') },
  garage: { wide: [w('garage-1', '1486262715619-67b85e0b08d3'), w('garage-2', '1487754180451-c456f719a1fc')], login: l('garage-login', '1611633235555-45e252fe48c8') },
  gym: { wide: [w('gym-1', '1641337221253-fdc7237f6b61', '60% 18%'), w('gym-2', '1686230399946-8cfdb71f4f07', '50% 28%')], login: l('gym-login', '1611672585731-fa10603fb9e0', '50% 22%') },
  kids: { wide: [w('kids-1', '1578349035260-9f3d4042f1f7'), w('kids-2', '1545558014-8692077e9b5c')], login: l('kids-login', '1484820540004-14229fe36ca4') },
  laundry: { wide: [w('laundry-1', '1604335398980-ededcadcc37d'), w('laundry-2', '1635274605638-d44babc08a4f')], login: l('laundry-login', '1610305401607-8745a10c75dd') },
  library: { wide: [w('library-1', '1778585914908-c968c0a7dacd'), w('library-2', '1774070231417-4bf4d2025878')], login: l('library-login', '1764337482439-ae67981bff34') },
  mall: { wide: [w('mall-1', '1772760224872-db7c8f49404a'), w('mall-2', '1781967653059-f34f7f4f7365')], login: l('mall-login', '1567449303078-57ad995bd17a') },
  market: { wide: [w('market-1', '1604719312566-8912e9227c6a'), w('market-2', '1542838132-92c53300491e')], login: l('market-login', '1550989460-0adf9ea622e2') },
  oud: { wide: [w('oud-1', '1718466044521-d38654f3ba0a'), w('oud-2', '1615634260167-c8cdede054de')], login: l('oud-login', '1775210727581-1fda6b9f1170') },
  pets: { wide: [w('pets-1', '1725409796872-8b41e8eca929'), w('pets-2', '1630359486912-4b085e38f1e7')], login: l('pets-login', '1770836037793-95bdbf190f71') },
  press: { wide: [w('press-1', '1693031630369-bd429a57f115'), w('press-2', '1581079289196-67865ea83118')], login: l('press-login', '1581508512961-0e3b9524db40') },
  roastery: { wide: [w('roastery-1', '1559588493-5f85364fb0f3'), w('roastery-2', '1702506183897-e4869f155209')], login: l('roastery-login', '1509813685-e7f0e4eaf3ee') },
  shop: { wide: [w('shop-1', '1771033834141-023d630b3965'), w('shop-2', '1567958451986-2de427a4a0be')], login: l('shop-login', '1736236560164-bc741c70bca5') },
  sweets: { wide: [w('sweets-1', '1778448563279-e7b39093933c'), w('sweets-2', '1735567430418-5eb0c3069abf')], login: l('sweets-login', '1761828122856-8703baac8e86') },
  tech: { wide: [w('tech-1', '1697545806123-713146e305ff'), w('tech-2', '1697545806136-92d30cb7081e')], login: l('tech-login', '1697545806152-dcbf88b3befb') },
  wedding: { wide: [w('wedding-1', '1783314867628-220ab03cac99'), w('wedding-2', '1780593116478-c46838f86523')], login: l('wedding-login', '1761110787206-2cc164e4913c') },
};

/** The trade's wide photos (the first screen), the ones whose file is really there. */
export const photosOf = (k: DecorKey | string): HeroPhoto[] => (PHOTOS[k as DecorKey]?.wide || []).filter((p) => p.src);
/** The trade's photo for the login's side. */
export const loginPhotoOf = (k: DecorKey | string): HeroPhoto | null => { const p = PHOTOS[k as DecorKey]?.login; return p?.src ? p : null; };
