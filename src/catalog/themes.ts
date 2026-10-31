/**
 * The looks a store can choose (docs/DESIGN.md). A look = typography + palette + density + POS layout.
 * The store's brand colour is layered on top of whichever look it picks.
 */
export type LookKey = 'pro' | 'wardiya' | 'raff' | 'souq';
export type ThemeMode = 'light' | 'dark' | 'auto';

export const LOOKS: { key: LookKey; ar: string; en: string; desc: string; mode: ThemeMode; brand: string; posLayout: 'scan' | 'grid' | 'touch' }[] = [
  { key: 'pro', ar: 'احترافي', en: 'Professional', desc: 'شكل شركات هادي ومرتب: قايمة جانبية داكنة، خط واضح، وأرقام مصفوفة. يناسب أي نشاط، فاتح أو داكن.', mode: 'light', brand: '#F2B233', posLayout: 'grid' },
  { key: 'wardiya', ar: 'الوردية', en: 'Shift', desc: 'داكن وسريع: خانة باركود كبيرة، جدول كثيف، اختصارات كيبورد. للسوبر ماركت الزحمة والشركات والصيانة.', mode: 'dark', brand: '#F2B233', posLayout: 'scan' },
  { key: 'raff', ar: 'الرف', en: 'Shelf', desc: 'فاتح وهادي والصورة هي البطل: شبكة منتجات بصور كبيرة. للملابس والإلكترونيات والمحلات العامة والصالونات.', mode: 'light', brand: '#0B5FD6', posLayout: 'grid' },
  { key: 'souq', ar: 'السوق', en: 'Market', desc: 'لمس ولافتات بألوان جريئة: بلاطات كبيرة للتابلت وملصق سعر. للمحامص والمحلات الشعبية والحلاقين.', mode: 'light', brand: '#0F5C45', posLayout: 'touch' },
];
export const LOOK_KEYS = LOOKS.map((l) => l.key) as LookKey[];
export const lookByKey = (k: string) => LOOKS.find((l) => l.key === k) || LOOKS[0];
