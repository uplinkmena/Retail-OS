/**
 * Each business speaks its own words: a nursery is «الحضانة» and its people are «أولياء الأمور», a club has
 * «أعضاء», a hall is «القاعة». Screens and messages write tokens — {place}, {a_place}, {your_place}, {to_place},
 * {customer}, {customers}, {to_customer} — and these words fill them, in Arabic and in English.
 * Sentences whose verb would have to agree with the place are written in «we» instead («عشان نعرف نناديك»).
 */
export type Words = { place: string; a_place: string; your_place: string; to_place: string; customer: string; customers: string; to_customer: string };

const SHOP = { ar: { place: 'المحل', a_place: 'محل', your_place: 'محلك', to_place: 'للمحل', customer: 'العميل', customers: 'العملاء', to_customer: 'للعميل' },
  en: { place: 'the shop', a_place: 'a shop', your_place: 'your shop', to_place: 'to the shop', customer: 'the customer', customers: 'customers', to_customer: 'to the customer' } };
const place = (ar: [string, string, string, string], en: [string, string, string, string]) => ({
  ar: { place: ar[0], a_place: ar[1], your_place: ar[2], to_place: ar[3] }, en: { place: en[0], a_place: en[1], your_place: en[2], to_place: en[3] } });
const people = (ar: [string, string, string], en: [string, string, string]) => ({
  ar: { customer: ar[0], customers: ar[1], to_customer: ar[2] }, en: { customer: en[0], customers: en[1], to_customer: en[2] } });

const BY_TEMPLATE: Record<string, { ar: Partial<Words>; en: Partial<Words> }[]> = {
  BUTCHER: [place(['المحل', 'محل', 'محلك', 'للمحل'], ['the shop', 'a shop', 'your shop', 'to the shop'])],
  BUILDING_MATERIALS: [place(['المعرض', 'معرض', 'معرضك', 'للمعرض'], ['the store', 'a store', 'your store', 'to the store'])],
  TIMBER: [place(['الشركة', 'شركة', 'شركتك', 'للشركة'], ['the company', 'a company', 'your company', 'to the company'])],
  OPTICS: [place(['المحل', 'محل', 'محلك', 'للمحل'], ['the shop', 'a shop', 'your shop', 'to the shop'])],
  FLORIST: [place(['المحل', 'محل', 'محلك', 'للمحل'], ['the shop', 'a shop', 'your shop', 'to the shop'])],
  TUTORING: [place(['السنتر', 'سنتر', 'السنتر بتاعك', 'للسنتر'], ['the centre', 'a centre', 'your centre', 'to the centre']), people(['الطالب', 'الطلاب', 'للطالب'], ['the student', 'students', 'to the student'])],
  GAMING: [place(['الصالة', 'صالة', 'صالتك', 'للصالة'], ['the lounge', 'a lounge', 'your lounge', 'to the lounge'])],
  STAYS: [place(['المكان', 'مكان', 'مكانك', 'للمكان'], ['the place', 'a place', 'your place', 'to the place']), people(['النزيل', 'النزلاء', 'للنزيل'], ['the guest', 'guests', 'to the guest'])],
  PHARMACY: [place(['الصيدلية', 'صيدلية', 'صيدليتك', 'للصيدلية'], ['the pharmacy', 'a pharmacy', 'your pharmacy', 'to the pharmacy'])],
  MOBILE_WALLETS: [place(['المحل', 'محل', 'محلك', 'للمحل'], ['the shop', 'a shop', 'your shop', 'to the shop'])],
  NURSERY: [place(['الحضانة', 'حضانة', 'حضانتك', 'للحضانة'], ['the nursery', 'a nursery', 'your nursery', 'to the nursery']), people(['ولي الأمر', 'أولياء الأمور', 'لولي الأمر'], ['the parent', 'parents', 'to the parent'])],
  AUTO_PARTS: [place(['المحل', 'محل', 'محلك', 'للمحل'], ['the shop', 'a shop', 'your shop', 'to the shop'])],
  BOOKSHOP: [place(['المكتبة', 'مكتبة', 'مكتبتك', 'للمكتبة'], ['the bookshop', 'a bookshop', 'your bookshop', 'to the bookshop'])],
  VET_PETS: [place(['العيادة', 'عيادة', 'عيادتك', 'للعيادة'], ['the clinic', 'a clinic', 'your clinic', 'to the clinic'])],
  BAKERY: [place(['المخبز', 'مخبز', 'مخبزك', 'للمخبز'], ['the bakery', 'a bakery', 'your bakery', 'to the bakery'])],
  WORKSHOP: [place(['الورشة', 'ورشة', 'ورشتك', 'للورشة'], ['the workshop', 'a workshop', 'your workshop', 'to the workshop'])],
  LAUNDRY: [place(['المغسلة', 'مغسلة', 'مغسلتك', 'للمغسلة'], ['the laundry', 'a laundry', 'your laundry', 'to the laundry'])],
  EVENTS_HALL: [place(['القاعة', 'قاعة', 'قاعتك', 'للقاعة'], ['the hall', 'a hall', 'your hall', 'to the hall'])],
  SPORTS_CLUB: [place(['النادي', 'نادي', 'ناديك', 'للنادي'], ['the club', 'a club', 'your club', 'to the club']), people(['العضو', 'الأعضاء', 'للعضو'], ['the member', 'members', 'to the member'])],
  RESTAURANT: [place(['المطعم', 'مطعم', 'مطعمك', 'للمطعم'], ['the restaurant', 'a restaurant', 'your restaurant', 'to the restaurant'])],
  SALON: [place(['الصالون', 'صالون', 'صالونك', 'للصالون'], ['the salon', 'a salon', 'your salon', 'to the salon'])],
  BARBER: [place(['الصالون', 'صالون', 'صالونك', 'للصالون'], ['the barber shop', 'a barber shop', 'your barber shop', 'to the barber shop'])],
  ROASTERY: [place(['المحمصة', 'محمصة', 'محمصتك', 'للمحمصة'], ['the roastery', 'a roastery', 'your roastery', 'to the roastery'])],
  COMPUTER_SERVICE: [place(['الشركة', 'شركة', 'شركتك', 'للشركة'], ['the company', 'a company', 'your company', 'to the company'])],
};

export function wordsFor(template: string | null | undefined): { ar: Words; en: Words } {
  const out = { ar: { ...SHOP.ar }, en: { ...SHOP.en } };
  for (const part of BY_TEMPLATE[String(template || '')] || []) { Object.assign(out.ar, part.ar); Object.assign(out.en, part.en); }
  return out as { ar: Words; en: Words };
}
const TOKEN = /\{(place|a_place|your_place|to_place|customer|customers|to_customer)\}/g;
/** Fill the tokens of one sentence; with no business known, the plain shop words. */
export function fillWords(s: string | null | undefined, template?: string | null, lang: 'ar' | 'en' = 'ar'): string {
  if (!s || !s.includes('{')) return s ?? '';
  const w = wordsFor(template)[lang];
  return s.replace(TOKEN, (_m, k: keyof Words) => w[k]);
}
