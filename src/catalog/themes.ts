/**
 * The looks a store can choose (docs/DESIGN.md). A look = typography + palette + density + POS layout.
 * The store's brand colour is layered on top of whichever look it picks.
 * «شكل نشاطك» (nashat) is a look of its own kind: the decor of the store's business (web/src/ui/decor) — its colours, fonts,
 * background drawn from the trade's own things, and the till its business would have had.
 */
export type LookKey = 'nashat' | 'pro' | 'wardiya' | 'raff' | 'souq' | 'ballour' | 'ghroub' | 'neon' | 'bento' | 'anbar';
export type ThemeMode = 'light' | 'dark' | 'auto';

export const LOOKS: { key: LookKey; ar: string; en: string; desc: string; mode: ThemeMode; brand: string; posLayout: 'scan' | 'grid' | 'touch' }[] = [
  // mode, brand and till come from the decor (DECORS below and web/src/ui/decor/decors.ts)
  { key: 'nashat', ar: 'شكل نشاطك', en: 'Your trade', desc: 'ديكور كامل على مقاس نشاطك: الألوان والخط والخلفية مرسومة من حاجات شغلك. البوتيك شكل بوتيك والجيم شكل جيم.', mode: 'light', brand: '#B0174F', posLayout: 'grid' },
  { key: 'pro', ar: 'احترافي', en: 'Professional', desc: 'شكل شركات هادي ومرتب: قايمة جانبية داكنة، خط واضح، وأرقام مصفوفة. يناسب أي نشاط، فاتح أو داكن.', mode: 'light', brand: '#F2B233', posLayout: 'grid' },
  { key: 'wardiya', ar: 'الوردية', en: 'Shift', desc: 'داكن وسريع: خانة باركود كبيرة، جدول كثيف، اختصارات كيبورد. للسوبر ماركت الزحمة والشركات والصيانة.', mode: 'dark', brand: '#F2B233', posLayout: 'scan' },
  { key: 'raff', ar: 'الرف', en: 'Shelf', desc: 'فاتح وهادي والصورة هي البطل: شبكة منتجات بصور كبيرة. للملابس والإلكترونيات والمحلات العامة والصالونات.', mode: 'light', brand: '#0B5FD6', posLayout: 'grid' },
  { key: 'souq', ar: 'السوق', en: 'Market', desc: 'لمس ولافتات بألوان جريئة: بلاطات كبيرة للتابلت وملصق سعر. للمحامص والمحلات الشعبية والحلاقين.', mode: 'light', brand: '#0F5C45', posLayout: 'touch' },
  // 2026: three glass looks and two modern ones (web/src/ui/looks-2026.css)
  { key: 'ballour', ar: 'بلّور', en: 'Frost', desc: 'زجاج شفاف فوق ألوان هادية زي السما. شكل عصري ونضيف، والليلي منه أزرق غامق.', mode: 'light', brand: '#4F46E5', posLayout: 'grid' },
  { key: 'ghroub', ar: 'غروب', en: 'Sunset', desc: 'زجاج فوق ألوان الغروب الدافية. للبيوتي والحلويات والكافيهات والهدايا.', mode: 'light', brand: '#E11D48', posLayout: 'grid' },
  { key: 'neon', ar: 'نيون', en: 'Neon', desc: 'زجاج غامق بحواف نيون وأرقام تقنية. للموبايلات والإلكترونيات والألعاب.', mode: 'dark', brand: '#00E5FF', posLayout: 'grid' },
  { key: 'bento', ar: 'بنتو', en: 'Bento', desc: 'كروت كبيرة مدوّرة طايرة من غير خطوط. عصري وخفيف، وأسرع شكل على الأجهزة الضعيفة.', mode: 'light', brand: '#0F766E', posLayout: 'grid' },
  { key: 'anbar', ar: 'عنبر', en: 'Amber', desc: 'أسود ودهبي بهدوء وفخامة. للبرفانات والمجوهرات والأزياء.', mode: 'dark', brand: '#D4A944', posLayout: 'grid' },
];
export const LOOK_KEYS = LOOKS.map((l) => l.key) as LookKey[];
export const lookByKey = (k: string) => LOOKS.find((l) => l.key === k) || LOOKS[0];

/**
 * The decors of «شكل نشاطك»: one per trade, each named for what the shop owner calls it. Every business template has one; a store
 * may choose another (branding.decor). The drawing itself (colours, fonts, background, art) lives in web/src/ui/decor/decors.ts,
 * which must list the same keys (tests/decor.test.ts).
 */
export type DecorKey = 'boutique' | 'gym' | 'market' | 'roastery' | 'tech' | 'beauty' | 'barber' | 'diner' | 'sweets' | 'kids' | 'wedding'
  | 'laundry' | 'bakery' | 'oud' | 'garage' | 'library' | 'pets' | 'blueprint' | 'atelier' | 'press' | 'shop' | 'mall'
  | 'butcher' | 'materials' | 'timber' | 'optics' | 'florist' | 'tutor' | 'arcade' | 'stays' | 'pharmacy' | 'charge';
/** each decor's own store colour and side (light or dark): where a store of that trade starts (the page's decors.ts, the same values) */
export const DECORS: { key: DecorKey; ar: string; en: string; templates: string[]; brand: string; mode: 'light' | 'dark' }[] = [
  { key: 'boutique', ar: 'بوتيك', en: 'Boutique', templates: ['FASHION', 'RENTAL'], brand: '#B0174F', mode: 'light' },
  { key: 'gym', ar: 'جيم', en: 'Gym', templates: ['SPORTS_CLUB'], brand: '#FF6A13', mode: 'dark' },
  { key: 'market', ar: 'سوبر ماركت', en: 'Market', templates: ['SUPERMARKET', 'GROCERY'], brand: '#15803D', mode: 'light' },
  { key: 'roastery', ar: 'محمصة', en: 'Roastery', templates: ['ROASTERY'], brand: '#8B4513', mode: 'light' },
  { key: 'tech', ar: 'موبايلات وتقنية', en: 'Tech', templates: ['ELECTRONICS', 'MOBILE_REPAIR', 'COMPUTER_SERVICE'], brand: '#2563EB', mode: 'light' },
  { key: 'beauty', ar: 'بيوتي وسبا', en: 'Beauty', templates: ['SALON'], brand: '#9D3D74', mode: 'light' },
  { key: 'barber', ar: 'حلاق', en: 'Barber', templates: ['BARBER'], brand: '#B3261E', mode: 'light' },
  { key: 'diner', ar: 'مطعم وكافيه', en: 'Diner', templates: ['RESTAURANT'], brand: '#C2410C', mode: 'light' },
  { key: 'sweets', ar: 'حلواني', en: 'Sweets', templates: ['SWEETS'], brand: '#C2255C', mode: 'light' },
  { key: 'kids', ar: 'حضانة', en: 'Nursery', templates: ['NURSERY'], brand: '#FFB020', mode: 'light' },
  { key: 'wedding', ar: 'قاعة أفراح', en: 'Hall', templates: ['EVENTS_HALL'], brand: '#7A1E48', mode: 'light' },
  { key: 'laundry', ar: 'مغسلة', en: 'Laundry', templates: ['LAUNDRY'], brand: '#0E7490', mode: 'light' },
  { key: 'bakery', ar: 'مخبز', en: 'Bakery', templates: ['BAKERY'], brand: '#B45309', mode: 'light' },
  { key: 'oud', ar: 'عطور وعود', en: 'Perfumes', templates: ['PERFUMES'], brand: '#D4A944', mode: 'dark' },
  { key: 'garage', ar: 'قطع غيار', en: 'Garage', templates: ['AUTO_PARTS'], brand: '#FACC15', mode: 'dark' },
  { key: 'library', ar: 'مكتبة', en: 'Library', templates: ['BOOKSHOP'], brand: '#1E3A8A', mode: 'light' },
  { key: 'pets', ar: 'بيطري وبيت شوب', en: 'Pets', templates: ['VET_PETS'], brand: '#0F766E', mode: 'light' },
  { key: 'blueprint', ar: 'ورشة', en: 'Workshop', templates: ['WORKSHOP'], brand: '#EA580C', mode: 'light' },
  { key: 'atelier', ar: 'ترزي', en: 'Atelier', templates: ['TAILOR'], brand: '#7F1D1D', mode: 'light' },
  { key: 'press', ar: 'مطبعة', en: 'Print shop', templates: ['PRINT_SHOP'], brand: '#D6006F', mode: 'light' },
  { key: 'butcher', ar: 'جزارة', en: 'Butcher', templates: ['BUTCHER'], brand: '#C8102E', mode: 'light' },
  { key: 'materials', ar: 'مواد بناء', en: 'Building materials', templates: ['BUILDING_MATERIALS'], brand: '#E3A008', mode: 'light' },
  { key: 'timber', ar: 'أخشاب', en: 'Timber', templates: ['TIMBER'], brand: '#4D6B2A', mode: 'light' },
  { key: 'optics', ar: 'نظارات', en: 'Optics', templates: ['OPTICS'], brand: '#0369A1', mode: 'light' },
  { key: 'florist', ar: 'ورد وهدايا', en: 'Florist', templates: ['FLORIST'], brand: '#A21CAF', mode: 'light' },
  { key: 'tutor', ar: 'سنتر دروس', en: 'Tutoring', templates: ['TUTORING'], brand: '#F4C430', mode: 'dark' },
  { key: 'arcade', ar: 'بلايستيشن', en: 'Gaming', templates: ['GAMING'], brand: '#7C3AED', mode: 'dark' },
  { key: 'stays', ar: 'شقق وفندق', en: 'Stays', templates: ['STAYS'], brand: '#A16207', mode: 'light' },
  { key: 'pharmacy', ar: 'صيدلية', en: 'Pharmacy', templates: ['PHARMACY'], brand: '#047857', mode: 'light' },
  { key: 'charge', ar: 'شحن ومحافظ', en: 'Top-up & wallets', templates: ['MOBILE_WALLETS'], brand: '#84CC16', mode: 'dark' },
  { key: 'shop', ar: 'محل', en: 'Shop', templates: ['GENERAL_RETAIL', 'CUSTOM'], brand: '#4F46E5', mode: 'light' },
  { key: 'mall', ar: 'مول وسلسلة', en: 'Mall', templates: ['ENTERPRISE_RETAIL'], brand: '#1F4E8C', mode: 'light' },
];
export const DECOR_KEYS = DECORS.map((d) => d.key) as DecorKey[];
/** The decor a store shows: the one it chose, else its business's own, else the plain shop. */
export function decorFor(template: string | null | undefined, chosen?: string | null): DecorKey {
  if (chosen && (DECOR_KEYS as string[]).includes(chosen)) return chosen as DecorKey;
  return DECORS.find((d) => d.templates.includes(String(template || '')))?.key || 'shop';
}
/** A decor's own start: its colour and its side. */
export const decorStart = (key: DecorKey) => { const d = DECORS.find((x) => x.key === key) || DECORS.find((x) => x.key === 'shop')!; return { brand: d.brand, mode: d.mode }; };
