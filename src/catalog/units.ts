/** Standard units a template can seed (the store can add its own afterwards). */
export type UnitDef = { code: string; ar: string; en: string; symbol: string; kind: 'count' | 'weight' | 'volume' | 'length' | 'time' | 'service'; decimal: boolean };
export const UNIT_DEFS: UnitDef[] = [
  { code: 'piece', ar: 'قطعة', en: 'Piece', symbol: 'قطعة', kind: 'count', decimal: false },
  { code: 'box', ar: 'علبة', en: 'Box', symbol: 'علبة', kind: 'count', decimal: false },
  { code: 'carton', ar: 'كرتونة', en: 'Carton', symbol: 'كرتونة', kind: 'count', decimal: false },
  { code: 'pack', ar: 'باكو', en: 'Pack', symbol: 'باكو', kind: 'count', decimal: false },
  { code: 'dozen', ar: 'دستة', en: 'Dozen', symbol: 'دستة', kind: 'count', decimal: false },
  { code: 'set', ar: 'طقم', en: 'Set', symbol: 'طقم', kind: 'count', decimal: false },
  { code: 'pair', ar: 'جوز', en: 'Pair', symbol: 'جوز', kind: 'count', decimal: false },
  { code: 'ream', ar: 'رزمة', en: 'Ream', symbol: 'رزمة', kind: 'count', decimal: false },
  { code: 'bottle', ar: 'زجاجة', en: 'Bottle', symbol: 'زجاجة', kind: 'count', decimal: false },
  { code: 'tray', ar: 'صينية', en: 'Tray', symbol: 'صينية', kind: 'count', decimal: false },
  { code: 'kg', ar: 'كيلوجرام', en: 'Kilogram', symbol: 'كجم', kind: 'weight', decimal: true },
  { code: 'gram', ar: 'جرام', en: 'Gram', symbol: 'جم', kind: 'weight', decimal: true },
  { code: 'liter', ar: 'لتر', en: 'Liter', symbol: 'لتر', kind: 'volume', decimal: true },
  { code: 'ml', ar: 'ملّي', en: 'Millilitre', symbol: 'مل', kind: 'volume', decimal: true },
  { code: 'meter', ar: 'متر', en: 'Meter', symbol: 'م', kind: 'length', decimal: true },
  { code: 'm2', ar: 'متر مربع', en: 'Square metre', symbol: 'م²', kind: 'length', decimal: true },
  { code: 'hour', ar: 'ساعة', en: 'Hour', symbol: 'ساعة', kind: 'time', decimal: true },
  { code: 'session', ar: 'جلسة', en: 'Session', symbol: 'جلسة', kind: 'service', decimal: false },
  { code: 'service', ar: 'خدمة', en: 'Service', symbol: 'خدمة', kind: 'service', decimal: false },
];
export const unitDef = (code: string) => UNIT_DEFS.find((u) => u.code === code);
