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
  // 2026-11-08: the eight new trades, from the free-licence Unsplash search (no Unsplash+ photo, no brand in frame)
  butcher: { wide: [w('butcher-1', '1625643269470-5d3e7b69fa34'), w('butcher-2', '1611214774777-3d997a9d0e35')], login: l('butcher-login', '1786812594035-d9ff77d0ecb2') },
  materials: { wide: [w('materials-1', '1637241612956-b7309005288b'), w('materials-2', '1627882206813-8c1ffd86efec')], login: l('materials-login', '1765744893064-dce3184289ef') },
  timber: { wide: [w('timber-1', '1634672652995-ee7525bce595'), w('timber-2', '1787422430123-344b233a0626')], login: l('timber-login', '1631325077010-5362410f3a64') },
  optics: { wide: [w('optics-1', '1759910546772-73e4bb7fdadd'), w('optics-2', '1788347101988-bf40abcbb2c7')], login: l('optics-login', '1758552322632-ba288778c770') },
  florist: { wide: [w('florist-1', '1589244159943-460088ed5c92'), w('florist-2', '1639696194673-67b86204b885')], login: l('florist-login', '1718568698986-eb9045432622') },
  tutor: { wide: [w('tutor-1', '1711062717319-393e424a3538'), w('tutor-2', '1561089489-f13d5e730d72')], login: l('tutor-login', '1723877896976-2526130e50c8') },
  arcade: { wide: [w('arcade-1', '1612287230202-1ff1d85d1bdf'), w('arcade-2', '1552820728-8b83bb6b773f')], login: l('arcade-login', '1586182987320-4f376d39d787') },
  pharmacy: { wide: [w('pharmacy-1', '1580281657527-47f249e8f4df', '40% 40%'), w('pharmacy-2', '1676364423874-19c785db3e61')], login: l('pharmacy-login', '1576091358783-a212ec293ff3', '72% 50%') },
  charge: { wide: [w('charge-1', '1681826291722-70bd7e9e6fc3', '50% 45%'), w('charge-2', '1509017174183-0b7e0278f1ec')], login: l('charge-login', '1571867424488-4565932edb41', '50% 40%') },
  stays: { wide: [w('stays-1', '1618773928121-c32242e63f39'), w('stays-2', '1782890790046-2aefb0b503cb')], login: l('stays-login', '1583847268964-b28dc8f51f92') },
};

/** The trade's wide photos (the first screen), the ones whose file is really there. */
export const photosOf = (k: DecorKey | string): HeroPhoto[] => (PHOTOS[k as DecorKey]?.wide || []).filter((p) => p.src);
/** The trade's photo for the login's side. */
export const loginPhotoOf = (k: DecorKey | string): HeroPhoto | null => { const p = PHOTOS[k as DecorKey]?.login; return p?.src ? p : null; };
