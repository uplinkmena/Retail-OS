import { t, locale } from '../i18n';

/** Human labels for audit actions (the raw key is shown when a new action has no label yet). */
const ACTIONS: Record<string, string> = {
  'auth.login': 'تسجيل دخول',
  'store.created': 'إنشاء المتجر',
  'store.status': 'تغيير حالة المتجر',
  'store.profile_updated': 'تعديل بيانات المتجر',
  'store.localization_updated': 'تعديل العملة والمنطقة الزمنية',
  'store.branding_updated': 'تعديل الهوية والشكل',
  'store.tax_updated': 'تعديل إعدادات الضريبة',
  'store.logo_updated': 'رفع لوجو جديد',
  'store.logo_removed': 'حذف اللوجو',
  'store.template_applied': 'تغيير نوع النشاط',
  'modules.enabled': 'تفعيل خاصية',
  'modules.disabled': 'إيقاف خاصية',
  'branch.created': 'إضافة فرع',
  'branch.updated': 'تعديل فرع',
  'branch.status': 'تغيير حالة فرع',
  'warehouse.created': 'إضافة مخزن',
  'warehouse.updated': 'تعديل مخزن',
  'user.created': 'إضافة موظف',
  'user.updated': 'تعديل موظف',
  'user.updated.username': 'تغيير اسم مستخدم',
  'user.password_changed': 'تغيير كلمة المرور',
  'user.password_reset': 'تعيين كلمة مرور مؤقتة',
  'user.disabled': 'إيقاف موظف',
  'user.enabled': 'تفعيل موظف',
  'user.deleted': 'حذف موظف',
  'role.created': 'إنشاء دور',
  'role.updated': 'تعديل دور',
  'role.deleted': 'حذف دور',
  'audit.exported': 'تصدير سجل التدقيق',
  'product.created': 'إضافة صنف',
  'product.updated': 'تعديل صنف',
  'product.status': 'تغيير حالة صنف',
  'product.image_added': 'رفع صورة صنف',
  'product.image_removed': 'حذف صورة صنف',
  'product.image_primary': 'تغيير الصورة الأساسية',
  'product.image_from_catalog': 'صورة من كتالوج UPLINKO',
  'product.imported': 'استيراد أصناف',
  'category.created': 'إضافة تصنيف', 'category.updated': 'تعديل تصنيف', 'category.deleted': 'حذف تصنيف',
  'brand.created': 'إضافة ماركة', 'brand.updated': 'تعديل ماركة', 'brand.deleted': 'حذف ماركة',
  'unit.created': 'إضافة وحدة', 'unit.updated': 'تعديل وحدة',
  'tax_rate.created': 'إضافة نسبة ضريبة', 'tax_rate.updated': 'تعديل نسبة ضريبة',
  'catalog.settings_updated': 'تعديل إعدادات الكتالوج',
  'labels.printed': 'طباعة لافتات أسعار',
  'stock.adjustment_created': 'إنشاء تسوية مخزون',
  'stock.adjustment_updated': 'تعديل تسوية مخزون',
  'stock.adjustment_submitted': 'إرسال تسوية للموافقة',
  'stock.adjustment_posted': 'تسجيل تسوية مخزون',
  'stock.adjustment_approved': 'الموافقة على تسوية',
  'stock.adjustment_rejected': 'رفض تسوية',
  'stock.adjustment_cancelled': 'إلغاء تسوية',
  'stock.transfer_created': 'إنشاء تحويل',
  'stock.transfer_sent': 'إرسال تحويل',
  'stock.transfer_received': 'استلام تحويل',
  'stock.transfer_cancelled': 'إلغاء تحويل',
  'stock.count_opened': 'فتح جرد',
  'stock.count_posted': 'تسجيل جرد',
  'stock.count_cancelled': 'إلغاء جرد',
  'stock.expired_written_off': 'إعدام تشغيلات منتهية',
  'stock.reserved': 'حجز كمية',
  'stock.reservation_released': 'فك حجز',
  'stock.reorder_set': 'تعديل حد الطلب',
  'inventory.settings_updated': 'تعديل إعدادات المخزون',
  'sale.completed': 'فاتورة بيع',
  'sale.voided': 'إلغاء فاتورة',
  'sale.returned': 'مرتجع',
  'sale.park_dropped': 'حذف فاتورة معلّقة',
  'shift.opened': 'فتح وردية',
  'shift.closed': 'تقفيل وردية',
  'cash.movement': 'حركة خزنة',
  'pos.authorized': 'موافقة مدير على الكاشير',
  'pos.authorize_failed': 'محاولة موافقة فاشلة',
  'pos.settings_updated': 'تعديل إعدادات الكاشير',
  'register.created': 'إضافة نقطة بيع',
  'register.updated': 'تعديل نقطة بيع',
  'customer.created': 'إضافة عميل',
  'customer.updated': 'تعديل عميل',
  'customer.payment': 'تحصيل من عميل',
  'customer.balance_adjusted': 'تسوية حساب عميل',
  'customer.exported': 'تصدير العملاء',
};
/* What the owner reads for an event nobody wrote a sentence for: «مورد — اتدفع». Built from two short lists, so a new action
   is readable the day it ships; the raw key stays on the audit page for whoever needs it. */
const NOUN: Record<string, string> = {
  alerts: 'التنبيهات', api_key: 'مفتاح API', appointment: 'الموعد', assistant: 'المساعد', athlete: 'اللاعب', auth: 'الدخول', automation: 'الأتمتة', autoparts: 'قطع الغيار',
  auto_purchase: 'الشراء التلقائي', backup: 'النسخة الاحتياطية', bookshop: 'المكتبة', catalog: 'الكتالوج', chat_cart: 'سلة الواتساب', check: 'الحساب', coupon: 'الكوبون', driver: 'السائق',
  endless_aisle: 'الرف اللانهائي', events: 'القاعة', facility: 'الملعب', installment: 'القسط', kiosk: 'الكشك', laundry: 'المغسلة', license: 'الترخيص', loyalty: 'النقاط',
  mall: 'المول', membership: 'الاشتراك', membership_plan: 'باقة الاشتراك', message: 'الرسالة', modifier_group: 'مجموعة الإضافات', nursery: 'الحضانة', order: 'الطلب',
  payment: 'الدفعة', perfume: 'العطور', platform: 'المنصة', pos: 'الكاشير', press: 'المطبعة', price_list: 'قائمة الأسعار', production: 'الإنتاج', product: 'الصنف',
  promotion: 'العرض', purchase: 'أمر الشراء', queue: 'الدور', recipe: 'الوصفة', rental: 'التأجير', repair: 'الصيانة', rep: 'المندوب', report: 'التقرير',
  request: 'الطلب', restaurant: 'المطعم', review: 'التقييم', services: 'الخدمات', service_staff: 'فريق الخدمة', sports: 'النادي', store: 'المتجر', supplier: 'المورد',
  supplier_return: 'مرتجع المورد', supply: 'التوريد', support: 'الدعم', tailor: 'الترزي', template: 'القالب', tenant: 'المحل', time_off: 'الإجازة', trade_in: 'الاستبدال',
  vet: 'العيادة', warranty: 'الضمان', webhook: 'الـ Webhook', whatsapp: 'الواتساب', work_hours: 'ساعات العمل', workshop: 'الورشة', zone: 'منطقة التوصيل', pet: 'الحيوان',
};
const VERB: Record<string, string> = {
  created: 'اتعمل', create: 'اتعمل', updated: 'اتعدّل', deleted: 'اتمسح', cancelled: 'اتلغى', paid: 'اتدفع', sent: 'اتبعت', received: 'اتستلم', delivered: 'اتسلّم',
  booked: 'اتحجز', confirmed: 'اتأكد', closed: 'اتقفل', opened: 'اتفتح', voided: 'اتلغى', sold: 'اتباع', saved: 'اتحفظ', assigned: 'اتسند', approved: 'اتوافق عليه',
  rejected: 'اترفض', retried: 'اتعاد', revoked: 'اتلغى', answered: 'اتردّ عليه', started: 'اتبدأ', ended: 'خلص', activated: 'اتفعّل', installed: 'اتثبّت', cleared: 'اتمسح',
  connected: 'اتوصل', disconnected: 'اتفصل', verified: 'اتتأكد منه', downloaded: 'اتنزّل', changed: 'اتغيّر', declined: 'اترفض', joined: 'انضم', left: 'خرج', login: 'دخول',
  placed: 'اتسجّل', completed: 'خلص', returned: 'اترجّع', rescheduled: 'اتأجّل', called: 'اتنادى عليه', ran: 'اشتغلت', dismissed: 'اتشال', held: 'اتحجز', issued: 'اتصدّر',
  frozen: 'اتجمّد', unfrozen: 'اتفعّل تاني', used: 'اتستخدم', promoted: 'اترقّى', rotated: 'اتجدّد', removed: 'اتشال', added: 'اتضاف', set: 'اتحدد', reset: 'اترجّع للأصل',
  priced: 'اتسعّر', paused: 'اتوقف', quoted: 'اتسعّر', done: 'خلص', moderated: 'اتراجع', handed_over: 'اتسلّم', stopped: 'اتوقف', waived: 'اتعفى منه', recorded: 'اتسجّل',
  status: 'اتغيّرت حالته', settings: 'اتعدّلت إعداداته', ticket: 'اتسحب له رقم', deposit: 'اتحجز له عربون', payment: 'اتدفع', items: 'اتعدّلت أصنافه',
  codes: 'اتعدّلت أكواده', tier: 'اتغيّر مستواه', billing_run: 'اتشغّلت المحاسبة', run: 'اتشغّل', invite: 'اتبعتت له دعوة', invite_all: 'اتبعتت الدعوة للكل', password: 'اتغيّرت كلمة المرور', password_reset: 'اتعاد تعيين كلمة المرور', password_set: 'اتعيّنت كلمة المرور', public: 'اتغيّر العنوان العام',
  url: '', logo_removed: 'اتشال اللوجو', logo_set: 'اتغيّر اللوجو', snapshot: 'اتحفظت صورة منه', drawer_opened: 'اتفتح الدرج', eta: 'اتعدّل ميعاد الوصول', hand: 'يدويًا', welcome: '',
  handover: 'اتسلّم', retiered: 'اتغيّر مستواه', entered: 'دخل', expired: 'خلصت مدته', skipped: 'اتخطّى', posted: 'اتسجّل', challenge: 'اتطلب تفعيل من غير نت', linked: 'اتربط', override: 'اتجاوز', trainer_rates: 'اتعدّلت أسعاره',
};
/** The thing inside a module the event is about: «الحضانة · الطفل — اتعمل». */
const SUBJ: Record<string, string> = {
  child: 'الطفل', medication: 'الدواء', pickup: 'الاستلام', person: 'الشخص', pass: 'البطاقة', bill: 'الفاتورة', charge: 'الرسوم', incident: 'الواقعة', entry: 'القيد',
  job: 'الشغلانة', pet: 'الحيوان', part: 'القطعة', list: 'القايمة', card: 'الكارت', plan: 'الباقة', trainer: 'المدرب', visit: 'الزيارة', sub: 'الاشتراك', rep: 'المندوب',
  item: 'البند', orders: 'الطلبات', payments: 'الدفع', profile: 'ملف المقاسات', proof: 'البروفة', approval: 'الموافقة', wages: 'الأجور', account: 'الحساب', order: 'الطلب', cash: 'الكاش', referral: 'الإحالة', staff: 'الفريق', rates: 'الأسعار',
};
/** Words that already say the whole thing: when one is there, «اتعدّل» is not said again. */
const WHOLE = new Set(['status', 'settings', 'ticket', 'deposit', 'tier', 'codes', 'invite', 'password', 'snapshot', 'eta', 'items', 'public', 'payment', 'run', 'hand', 'handover', 'retiered', 'entered', 'expired', 'skipped', 'posted', 'challenge', 'linked', 'override']);
const PLAIN = new Set(['created', 'create', 'updated', 'changed', 'saved', 'set']);
function humanize(a: string): string {
  const [mod, ...rest] = a.split('.');
  const noun = NOUN[mod];
  if (!noun) return a;
  const words = rest.join('_').split(/[._]/).filter(Boolean);
  const subj = words.find((w) => SUBJ[w] && w !== mod);
  const hasWhole = words.some((w) => WHOLE.has(w) && VERB[w]);
  const verbs: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const two = words[i] + '_' + (words[i + 1] || '');
    if (VERB[two]) { verbs.push(t(VERB[two])); i++; continue; }
    const w = words[i]; const v = VERB[w];
    if (!v || SUBJ[w] && !WHOLE.has(w) && !VERB[w]) continue;
    if (hasWhole && PLAIN.has(w)) continue;
    if (!verbs.includes(t(v))) verbs.push(t(v));
  }
  const head = subj ? `${t(noun)} · ${t(SUBJ[subj])}` : t(noun);
  return verbs.length ? `${head} — ${verbs.join(' ')}` : head;
}
export function actionLabel(a: string) { return ACTIONS[a] ? t(ACTIONS[a]) : humanize(a); }
export const ACTION_OPTIONS = Object.entries(ACTIONS).map(([value, label]) => ({ value, label: t(label) }));

const REASONS: Record<string, string> = {
  unknown_user: 'اسم مستخدم غير موجود', bad_password: 'كلمة مرور خاطئة', bad_password_locked: 'كلمة مرور خاطئة وتم القفل مؤقتًا', disabled: 'حساب موقوف',
};
export function reasonLabel(r?: string | null) { return r ? (REASONS[r] ? t(REASONS[r]) : r) : ''; }

/** The looks are product names, so English transliterates them — «الوردية» the look is not «الوردية» the shift. */
export const LOOK_NAMES: Record<string, string> = locale.value === 'en'
  ? { wardiya: 'Wardiya', raff: 'Raff', souq: 'Souq' }
  : { wardiya: 'الوردية', raff: 'الرف', souq: 'السوق' };

/* ---------- inventory (M3) ---------- */
/** Why a quantity moved — the word the ledger and every document show. */
export const MOVE_REASONS: Record<string, string> = {
  opening: t('رصيد افتتاحي'), receive: t('استلام'), found: t('زيادة جرد'), correction: t('تصحيح'),
  damage: t('تالف'), loss: t('فاقد'), expired: t('منتهي الصلاحية'), consume: t('استهلاك داخلي'),
  transfer_out: t('تحويل صادر'), transfer_in: t('تحويل وارد'), count: t('تسوية جرد'),
  purchase: t('مشتريات'), sale: t('بيع'), sale_return: t('مرتجع بيع'),
};
/** Adjustment kinds, with the direction each one moves stock (+1 in, −1 out, 0 both ways). */
export const ADJUST_KIND_LIST: { value: string; label: string; hint: string; dir: 1 | -1 | 0 }[] = [
  { value: 'receive', label: t('استلام بضاعة'), hint: t('بضاعة داخلة من مورد أو من برّه'), dir: 1 },
  { value: 'opening', label: t('رصيد افتتاحي'), hint: t('أول إدخال للمخزون على النظام'), dir: 1 },
  { value: 'found', label: t('زيادة'), hint: t('لقيت كمية زيادة على الرف'), dir: 1 },
  { value: 'damage', label: t('تالف'), hint: t('اتكسر أو اتلف'), dir: -1 },
  { value: 'loss', label: t('فاقد'), hint: t('ضاع أو اتسرق'), dir: -1 },
  { value: 'expired', label: t('منتهي الصلاحية'), hint: t('عدّى تاريخه'), dir: -1 },
  { value: 'consume', label: t('استهلاك داخلي'), hint: t('اتستخدم في الشغل مش للبيع'), dir: -1 },
  { value: 'correction', label: t('تصحيح'), hint: t('زيادة أو نقص بتصحيح يدوي'), dir: 0 },
];
export const ADJUST_KINDS: Record<string, string> = Object.fromEntries(ADJUST_KIND_LIST.map((k) => [k.value, k.label]));
export const SERIAL_STATUS: Record<string, string> = {
  in_stock: t('في المخزن'), reserved: t('محجوز'), in_transit: t('في الطريق'), sold: t('مباع'), returned: t('راجع'), scrapped: t('خارج الخدمة'),
};
export const DOC_STATUS: Record<string, string> = {
  draft: t('مسودة'), pending: t('مستني موافقة'), posted: t('مسجّل'), rejected: t('مرفوض'), cancelled: t('ملغي'),
  sent: t('في الطريق'), received: t('وصل'), open: t('مفتوح'),
  completed: t('مكتملة'), parked: t('معلّقة'), voided: t('ملغية'), closed: t('مقفولة'),
};
export const DOC_TONE: Record<string, string> = {
  draft: 'neutral', pending: 'warning', posted: 'success', rejected: 'danger', cancelled: 'neutral', sent: 'warning', received: 'success', open: 'primary',
  completed: 'success', parked: 'warning', voided: 'danger', closed: 'neutral',
};

/** Payment methods, as the receipt and the reports name them. */
export const PAY_METHODS: Record<string, string> = {
  cash: t('كاش'), card: t('كارت'), wallet: t('محفظة'), transfer: t('تحويل'), credit: t('آجل'), deposit: t('عربون'), mall: t('على المول'),
};
export const CASH_MOVES: Record<string, string> = {
  in: t('دخول فلوس'), out: t('خروج فلوس'), expense: t('مصروف'), drop: t('توريد للخزنة'),
};
