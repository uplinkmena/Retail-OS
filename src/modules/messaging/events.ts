/**
 * Every message this system can send, what fills it, and the wording a store starts with.
 *
 * A store edits the text but not the list: an event either exists in the code that fires it or it does not,
 * so nothing here is a promise the app cannot keep. `since` is the milestone whose code actually fires the
 * event on its own; anything above the built milestone is shown as "waiting" and can still be sent by hand
 * from the screen it belongs to.
 */

export type EventVar = { key: string; ar: string; en: string; sample: string };
export type Audience = 'customer' | 'owner' | 'supplier';
export type EventDef = {
  key: string;
  ar: string;
  en: string;
  desc: string;
  descEn: string;
  audience: Audience;
  since: number;
  /** The customer is standing at the counter: send it now, quiet hours or not. */
  urgent?: boolean;
  /** Staff can also send it by hand from the screen it belongs to. */
  manual?: boolean;
  /** Seeded switched off: the store turns it on deliberately (the receipt already says this, or it is noisy). */
  off?: boolean;
  /** A feature this store must also have switched on, beyond WhatsApp itself. */
  module?: string;
  vars: EventVar[];
  body: string;
};

const V = {
  store: { key: 'store', ar: 'اسم المكان', en: 'Store name', sample: 'سوبر ماركت النور' },
  branch: { key: 'branch', ar: 'الفرع', en: 'Branch', sample: 'الفرع الرئيسي' },
  store_phone: { key: 'store_phone', ar: 'تليفون المكان', en: 'Store phone', sample: '01012345678' },
  customer: { key: 'customer', ar: 'اسم العميل', en: 'Customer name', sample: 'أحمد محمود' },
  code: { key: 'code', ar: 'رقم الفاتورة', en: 'Invoice number', sample: 'INV-000123' },
  date: { key: 'date', ar: 'التاريخ والوقت', en: 'Date and time', sample: '20 سبتمبر 2026، 8:15 م' },
  items: { key: 'items', ar: 'سطور الفاتورة', en: 'The invoice lines', sample: '• سكر ١ كجم ×2 — 70.00\n• زيت عافية — 92.50' },
  subtotal: { key: 'subtotal', ar: 'المجموع قبل الضريبة', en: 'Total before tax', sample: '162.50' },
  discount: { key: 'discount', ar: 'الخصم (فاضي لو مفيش)', en: 'Discount (empty when there is none)', sample: '10.00' },
  tax: { key: 'tax', ar: 'الضريبة (فاضي لو مفيش)', en: 'Tax (empty when there is none)', sample: '22.75' },
  total: { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '175.25' },
  paid: { key: 'paid', ar: 'المدفوع', en: 'Paid', sample: '200.00' },
  change: { key: 'change', ar: 'الباقي (فاضي لو مفيش)', en: 'Change (empty when there is none)', sample: '24.75' },
  currency: { key: 'currency', ar: 'العملة', en: 'Currency', sample: 'ج.م' },
  balance: { key: 'balance', ar: 'المستحق عليه', en: 'What they owe', sample: '340.00' },
  cashier: { key: 'cashier', ar: 'الكاشير', en: 'Cashier', sample: 'سارة' },
};

export const EVENTS: EventDef[] = [
  {
    key: 'sale_receipt',
    ar: 'إيصال البيع',
    en: 'Sale receipt',
    desc: 'أول ما الفاتورة تتقفل على عميل ليه رقم.',
    descEn: 'As soon as an invoice closes on a customer who has a number.',
    audience: 'customer', since: 5, urgent: true, manual: true,
    vars: [V.store, V.branch, V.customer, V.code, V.date, V.items, V.subtotal, V.discount, V.tax, V.total, V.paid, V.change, V.currency, V.store_phone, V.cashier,
      { key: 'credit', ar: 'اللي اتحط على الحساب', en: 'What went on the account', sample: '50.00' },
      { key: 'offers', ar: 'العروض اللي نزلت من الفاتورة (فاضي لو مفيش)', en: 'The offers that came off (empty when there are none)', sample: 'اشترِ ٢ خُد ١ — 36.50' }],
    body: `*{{store}}*
فاتورة {{code}} — {{date}}

{{items}}

{{offers}}
الخصم: {{discount}} {{currency}}
الضريبة: {{tax}} {{currency}}
*الإجمالي: {{total}} {{currency}}*
الباقي: {{change}} {{currency}}
على الحساب: {{credit}} {{currency}}

شكرًا لزيارتك 🌟
{{store_phone}}`,
  },
  {
    key: 'sale_return',
    ar: 'إيصال المرتجع',
    en: 'Return receipt',
    desc: 'أول ما يتعمل مرتجع على فاتورة عميل.',
    descEn: 'As soon as a return is taken against a customer’s invoice.',
    audience: 'customer', since: 5, urgent: true,
    vars: [V.store, V.customer, V.code, V.date, V.items, V.total, V.currency,
      { key: 'original', ar: 'رقم الفاتورة الأصلية', en: 'The original invoice number', sample: 'INV-000123' }],
    body: `*{{store}}*
استلمنا مرتجعك على فاتورة {{original}}

{{items}}

المبلغ المسترد: *{{total}} {{currency}}*
إيصال المرتجع {{code}} — {{date}}`,
  },
  {
    key: 'credit_charge',
    ar: 'بيع على الحساب',
    en: 'Charged to account',
    desc: 'أول ما جزء من فاتورة يتحط على حساب العميل.',
    descEn: 'As soon as part of an invoice goes onto the customer’s account.',
    audience: 'customer', since: 5, urgent: true, off: true,
    vars: [V.store, V.customer, V.code, V.date, V.currency, V.balance,
      { key: 'amount', ar: 'المبلغ اللي اتحط على الحساب', en: 'Amount', sample: '50.00' },
      { key: 'limit', ar: 'الحد الائتماني', en: 'Credit limit', sample: '1000.00' }],
    body: `{{customer}}، اتسجّل على حضرتك *{{amount}} {{currency}}* على فاتورة {{code}}.
إجمالي المستحق دلوقتي: *{{balance}} {{currency}}*
{{store}}`,
  },
  {
    key: 'credit_payment',
    ar: 'تحصيل من الحساب',
    en: 'Account payment',
    desc: 'أول ما العميل يسدّد جزء أو كل حسابه.',
    descEn: 'As soon as the customer pays part or all of what they owe.',
    audience: 'customer', since: 5, urgent: true,
    vars: [V.store, V.customer, V.date, V.currency, V.balance,
      { key: 'amount', ar: 'المبلغ المدفوع', en: 'Amount', sample: '200.00' },
      { key: 'method', ar: 'طريقة الدفع', en: 'Payment method', sample: 'كاش' }],
    body: `{{customer}}، استلمنا منك *{{amount}} {{currency}}* ({{method}}) بتاريخ {{date}}.
الباقي عليك: *{{balance}} {{currency}}*
شكرًا — {{store}}`,
  },
  {
    key: 'credit_reminder',
    ar: 'تذكير بالسداد',
    en: 'Payment reminder',
    desc: 'بيتبعت بإيدك من صفحة العميل أو من قايمة المديونين.',
    descEn: 'Sent by hand from the customer’s page or from the list of debtors.',
    audience: 'customer', since: 5, manual: true,
    vars: [V.store, V.customer, V.currency, V.balance, V.store_phone,
      { key: 'days', ar: 'عدد الأيام من آخر حركة', en: 'Days since the last entry', sample: '23' }],
    body: `{{customer}}، تحية طيبة من *{{store}}*.
حسابك عندنا *{{balance}} {{currency}}* من {{days}} يوم.
تقدر تعدّي تسدّد في أي وقت، ولو في أي استفسار كلمنا على {{store_phone}}.`,
  },
  {
    key: 'customer_welcome',
    ar: 'ترحيب بعميل جديد',
    en: 'Welcome',
    desc: 'أول ما عميل جديد يتسجل برقم تليفون.',
    descEn: 'As soon as a new customer is registered with a phone number.',
    audience: 'customer', since: 5,
    vars: [V.store, V.customer, V.store_phone],
    body: `أهلاً بيك يا {{customer}} في *{{store}}* 🌟
سجّلنا رقمك عشان نبعتلك فواتيرك وعروضنا.
لو احتجت أي حاجة كلمنا على {{store_phone}}.`,
  },
  {
    key: 'order_placed',
    ar: 'استلمنا طلبك',
    en: 'Order received',
    desc: 'أول ما العميل يبعت طلب من التطبيق أو تسجّله إنت بالتليفون.',
    descEn: 'As soon as a customer places an order, or you take one over the phone.',
    audience: 'customer', since: 6, urgent: true,
    vars: [V.store, V.branch, V.customer, V.code, V.items, V.total, V.currency, V.store_phone,
      { key: 'kind', ar: 'توصيل أو استلام', en: 'Delivery or pickup', sample: 'توصيل' },
      { key: 'eta', ar: 'الوقت المتوقع', en: 'The time promised', sample: '٩:٤٥ م' },
      { key: 'delivery_fee', ar: 'رسوم التوصيل (فاضي لو مفيش)', en: 'Delivery fee (empty when there is none)', sample: '20.00' },
      { key: 'address', ar: 'العنوان (فاضي في الاستلام)', en: 'The address (empty for pickup)', sample: 'شارع ٩، الدور ٣' }],
    body: `*{{store}}*
استلمنا طلبك *{{code}}* ✅

{{items}}

التوصيل: {{delivery_fee}} {{currency}}
*الإجمالي: {{total}} {{currency}}*
{{kind}} — متوقع {{eta}}
{{address}}

لو في أي تعديل كلمنا على {{store_phone}}`,
  },
  {
    key: 'order_confirmed',
    ar: 'أكّدنا الطلب',
    en: 'Order confirmed',
    desc: 'أول ما الطلب يتأكد والبضاعة تتحجز.',
    descEn: 'As soon as the shop confirms the order and holds the goods.',
    audience: 'customer', since: 6, off: true,
    vars: [V.store, V.customer, V.code,
      { key: 'eta', ar: 'الوقت المتوقع', en: 'The time promised', sample: '٩:٤٥ م' }],
    body: `{{customer}}، أكّدنا طلبك *{{code}}* وبدأنا نجهّزه. متوقع {{eta}}.
{{store}}`,
  },
  {
    key: 'order_ready',
    ar: 'طلبك جاهز',
    en: 'Order ready',
    desc: 'أول ما الطلب يبقى جاهز — للاستلام من الفرع أو للخروج مع المندوب.',
    descEn: 'As soon as the order is ready — to be collected, or to go out with a driver.',
    audience: 'customer', since: 6, urgent: true, manual: true,
    vars: [V.store, V.branch, V.customer, V.code, V.store_phone,
      { key: 'pickup_code', ar: 'كود الاستلام (فاضي في التوصيل)', en: 'The pickup code (empty for delivery)', sample: '4821' },
      { key: 'note', ar: 'ملاحظة تكتبها وقت الإرسال', en: 'A note you type when sending', sample: 'الطلب في الفرع لحد بكرة' }],
    body: `{{customer}}، طلبك *{{code}}* جاهز 🌟
الاستلام من *{{store}}* — {{branch}}
كود الاستلام: *{{pickup_code}}*
{{note}}`,
  },
  {
    key: 'order_out_for_delivery',
    ar: 'الطلب في الطريق',
    en: 'Out for delivery',
    desc: 'أول ما المندوب ياخد الطلب ويتحرك.',
    descEn: 'As soon as a driver takes the order and leaves.',
    audience: 'customer', since: 6, urgent: true,
    vars: [V.store, V.customer, V.code, V.total, V.currency,
      { key: 'driver', ar: 'اسم المندوب', en: 'The driver’s name', sample: 'محمود' },
      { key: 'eta', ar: 'الوقت المتوقع', en: 'The time promised', sample: '٩:٤٥ م' }],
    body: `{{customer}}، طلبك *{{code}}* في الطريق مع {{driver}} 🛵
متوقع يوصلك {{eta}}
المطلوب عند الاستلام: *{{total}} {{currency}}*
{{store}}`,
  },
  {
    key: 'order_cancelled',
    ar: 'إلغاء الطلب',
    en: 'Order cancelled',
    desc: 'أول ما طلب يتلغي، منك أو من العميل.',
    descEn: 'As soon as an order is cancelled, by the shop or by the customer.',
    audience: 'customer', since: 6, urgent: true,
    vars: [V.store, V.customer, V.code, V.store_phone,
      { key: 'reason', ar: 'سبب الإلغاء', en: 'The reason', sample: 'الصنف خلص' }],
    body: `{{customer}}، للأسف اتلغى طلبك *{{code}}*.
السبب: {{reason}}
لو في استفسار كلمنا على {{store_phone}} — {{store}}`,
  },
  {
    key: 'payment_confirmed',
    ar: 'تأكيد تحويل',
    en: 'Transfer confirmed',
    desc: 'لما المحل يأكد إن تحويل العميل وصل — للطلب أو العربون أو القسط.',
    descEn: 'When the shop confirms a customer\u2019s transfer arrived — for an order, a deposit or an instalment.',
    audience: 'customer', since: 13, module: 'online_payments', urgent: true,
    vars: [V.store, V.customer, V.currency, V.date,
      { key: 'amount', ar: 'المبلغ', en: 'Amount', sample: '245.00' },
      { key: 'what', ar: 'اتدفع على إيه', en: 'What it paid for', sample: 'طلب ORD-000123' },
      { key: 'reference', ar: 'رقم العملية', en: 'Transaction number', sample: 'IP-88213391' }],
    body: `{{customer}}، وصلنا تحويلك *{{amount}} {{currency}}* على {{what}} (رقم العملية {{reference}}).
شكرًا — {{store}}`,
  },
  {
    key: 'payment_rejected',
    ar: 'تحويل ماوصلش',
    en: 'Transfer not found',
    desc: 'لما المحل يرفض تحويل — عشان العميل يراجع الرقم ويبعت تاني.',
    descEn: 'When the shop rejects a transfer — so the customer checks the number and sends again.',
    audience: 'customer', since: 13, module: 'online_payments', urgent: true,
    vars: [V.store, V.customer, V.currency, V.store_phone,
      { key: 'amount', ar: 'المبلغ', en: 'Amount', sample: '245.00' },
      { key: 'what', ar: 'على إيه', en: 'What for', sample: 'طلب ORD-000123' },
      { key: 'reason', ar: 'السبب', en: 'Reason', sample: 'مفيش تحويل بالرقم ده' }],
    body: `{{customer}}، للأسف مالقيناش تحويل *{{amount}} {{currency}}* على {{what}}.
السبب: {{reason}}
راجع رقم العملية وابعته تاني من التطبيق، أو كلمنا على {{store_phone}} — {{store}}`,
  },
  {
    key: 'automation',
    ar: 'رسالة من قاعدة تلقائية',
    en: 'A message from an automation rule',
    desc: 'النص بيتكتب في القاعدة نفسها من صفحة الأتمتة، مش هنا — ده المكان اللي تقفلها منه لو حبيت.',
    descEn: 'The words are written in the rule itself on the automation screen, not here — this is where you switch the whole thing off.',
    audience: 'customer', since: 11, module: 'automation',
    vars: [V.store, V.customer, V.store_phone],
    body: `{{customer}} 👋
{{store}}`,
  },
  {
    key: 'owner_daily_report',
    ar: 'تقرير آخر اليوم',
    en: 'Owner daily report',
    desc: 'كل يوم في الميعاد اللي تحدده، على أرقام الملاك.',
    descEn: 'Every day at the time you choose, to the owner numbers.',
    audience: 'owner', since: 5, manual: true, module: 'owner_daily_report',
    vars: [V.store, V.currency,
      { key: 'date', ar: 'تاريخ اليوم', en: 'Today’s date', sample: '20 سبتمبر 2026' },
      { key: 'sales', ar: 'إجمالي المبيعات', en: 'Total sales', sample: '12,430.00' },
      { key: 'invoices', ar: 'عدد الفواتير', en: 'Number of invoices', sample: '86' },
      { key: 'average', ar: 'متوسط الفاتورة', en: 'Average invoice', sample: '144.53' },
      { key: 'profit', ar: 'الربح', en: 'Profit', sample: '3,110.00' },
      { key: 'returns', ar: 'المرتجعات (فاضي لو مفيش)', en: 'Returns (empty when there are none)', sample: '260.00' },
      { key: 'credit', ar: 'اللي اتباع آجل (فاضي لو مفيش)', en: 'What went on the account', sample: '900.00' },
      { key: 'collected', ar: 'اللي اتحصّل من المديونيات', en: 'Collected against accounts', sample: '450.00' },
      { key: 'cash', ar: 'الكاش في الخزنة', en: 'Cash in the drawer', sample: '8,200.00' },
      { key: 'cash_diff', ar: 'فرق الخزنة (فاضي لو مظبوطة)', en: 'Drawer difference (empty when it balances)', sample: '−15.00' },
      { key: 'top_items', ar: 'أكتر ٥ أصناف', en: 'Top five items', sample: '• سكر ١ كجم — 34\n• زيت عافية — 21' },
      { key: 'low_stock', ar: 'عدد النواقص', en: 'How many items ran short', sample: '7' },
      { key: 'open_shifts', ar: 'ورديات لسه مفتوحة (فاضي لو مفيش)', en: 'Shifts still open (empty when there are none)', sample: '1' }],
    body: `📊 *{{store}}* — تقرير {{date}}

المبيعات: *{{sales}} {{currency}}* من {{invoices}} فاتورة
متوسط الفاتورة: {{average}} {{currency}}
الربح: {{profit}} {{currency}}
مرتجعات: {{returns}} {{currency}}
بيع آجل: {{credit}} {{currency}}
تحصيل: {{collected}} {{currency}}

الكاش في الخزنة: {{cash}} {{currency}}
فرق الخزنة: {{cash_diff}} {{currency}}
ورديات مفتوحة: {{open_shifts}}
أصناف وصلت حد الطلب: {{low_stock}}

الأكثر مبيعًا:
{{top_items}}`,
  },
  {
    key: 'low_stock',
    ar: 'تنبيه نواقص',
    en: 'Low stock alert',
    desc: 'لما صنف يوصل حد إعادة الطلب — مرة واحدة في اليوم للصنف.',
    descEn: 'When an item reaches its reorder point — once a day per item.',
    audience: 'owner', since: 5,
    vars: [V.store,
      { key: 'items', ar: 'الأصناف اللي وصلت الحد', en: 'The items that ran short', sample: '• سكر ١ كجم — باقي 3 (الحد 10)' },
      { key: 'count', ar: 'عدد الأصناف', en: 'How many', sample: '4' }],
    body: `⚠️ *{{store}}* — {{count}} صنف وصل حد إعادة الطلب:

{{items}}`,
  },
  {
    key: 'expiry_soon',
    ar: 'تنبيه قرب انتهاء',
    en: 'Expiry alert',
    desc: 'لما تشغيلة تقرب تنتهي حسب مدة التنبيه في إعدادات المخزون.',
    descEn: 'When a batch is about to expire, per the alert window in the stock settings.',
    audience: 'owner', since: 5,
    vars: [V.store,
      { key: 'items', ar: 'التشغيلات القريبة', en: 'The batches about to expire', sample: '• لبن جهينة — 12 قطعة تنتهي بعد 5 أيام' },
      { key: 'count', ar: 'عدد التشغيلات', en: 'How many', sample: '3' }],
    body: `⏳ *{{store}}* — {{count}} تشغيلة قربت تنتهي:

{{items}}

راجع صفحة الصلاحية قبل ما تتحول لخسارة.`,
  },
  {
    key: 'shift_closed',
    ar: 'تقفيل وردية بفرق',
    en: 'Shift closed with a difference',
    desc: 'لما وردية تتقفل والفرق مش صفر.',
    descEn: 'When a shift closes and the difference is not zero.',
    audience: 'owner', since: 5,
    vars: [V.store, V.branch, V.currency, V.cashier,
      { key: 'register', ar: 'نقطة البيع', en: 'Register', sample: 'كاشير 1' },
      { key: 'expected', ar: 'المتوقع في الدرج', en: 'What the drawer should hold', sample: '8,215.00' },
      { key: 'counted', ar: 'اللي اتعدّ فعلًا', en: 'What was actually counted', sample: '8,200.00' },
      { key: 'difference', ar: 'الفرق', en: 'The difference', sample: '−15.00' }],
    body: `🧾 *{{store}}* — قفل {{cashier}} وردية {{register}} ({{branch}})
المتوقع: {{expected}} {{currency}}
المعدود: {{counted}} {{currency}}
*الفرق: {{difference}} {{currency}}*`,
  },
  {
    key: 'tier_up',
    ar: 'ترقية مستوى',
    en: 'Tier upgrade',
    desc: 'أول ما العميل يوصل مستوى أعلى في برنامج النقط.',
    descEn: 'As soon as a customer reaches a higher loyalty tier.',
    audience: 'customer', since: 7,
    vars: [V.store, V.customer,
      { key: 'tier', ar: 'اسم المستوى الجديد', en: 'The new tier', sample: 'ذهبي' },
      { key: 'benefit', ar: 'مزايا المستوى', en: 'What the tier gives', sample: 'خصم 5٪ على كل مشترياتك' },
      { key: 'points', ar: 'رصيد النقط', en: 'Points balance', sample: '5,200' }],
    body: `مبروك يا {{customer}} 🎉
بقيت *{{tier}}* في *{{store}}*.
{{benefit}}
رصيدك: {{points}} نقطة`,
  },
  {
    key: 'reward_granted',
    ar: 'مكافأة أو هدية',
    en: 'Reward granted',
    desc: 'لما تدي عميل نقط أو كوبون من صفحة العميل أو من المكافآت.',
    descEn: 'When you give a customer points or a coupon by hand.',
    audience: 'customer', since: 7, urgent: true,
    vars: [V.store, V.customer,
      { key: 'gift', ar: 'الهدية', en: 'The gift', sample: '200 نقطة' },
      { key: 'code', ar: 'كود الكوبون (فاضي لو نقط)', en: 'Coupon code (empty for points)', sample: 'SHUKRAN' },
      { key: 'reason', ar: 'السبب اللي كتبته', en: 'The reason you wrote', sample: 'شكرًا على تعاملك معانا' },
      { key: 'expires', ar: 'ينتهي في (فاضي لو مفتوح)', en: 'Expires on (empty when open)', sample: '30 سبتمبر 2026' }],
    body: `{{customer}}، من *{{store}}* ليك 🎁
*{{gift}}*
الكود: *{{code}}*
{{reason}}
ينتهي: {{expires}}`,
  },
  {
    key: 'referral_reward',
    ar: 'مكافأة إحالة',
    en: 'Referral reward',
    desc: 'لما صاحب العميل يشتري أول مرة بالكود بتاعه.',
    descEn: 'When someone a customer invited makes their first purchase.',
    audience: 'customer', since: 7,
    vars: [V.store, V.customer,
      { key: 'friend', ar: 'اسم اللي اشترى', en: 'Who bought', sample: 'أحمد' },
      { key: 'points', ar: 'النقط اللي اتضافت', en: 'Points added', sample: '200' },
      { key: 'balance', ar: 'رصيد النقط', en: 'Points balance', sample: '1,400' }],
    body: `{{customer}}، {{friend}} اشترى بالكود بتاعك من *{{store}}* 🌟
ضفنالك *{{points}} نقطة* — رصيدك بقى {{balance}}.`,
  },
  {
    key: 'review_request',
    ar: 'اطلب تقييم',
    en: 'Ask for a rating',
    desc: 'بعد ما الطلب يتسلّم، بتطلب من العميل تقييم.',
    descEn: 'After an order is handed over, asks the customer to rate it.',
    audience: 'customer', since: 7, off: true, manual: true,
    vars: [V.store, V.customer, V.code,
      { key: 'link', ar: 'لينك التقييم', en: 'The rating link', sample: 'https://retail.uplink/s/market/orders/…' }],
    body: `{{customer}}، إيه رأيك في طلبك *{{code}}* من *{{store}}*؟
قيّمنا من هنا — بيفرق معانا:
{{link}}`,
  },
  {
    key: 'back_in_stock',
    ar: 'الصنف رجع',
    en: 'Back in stock',
    desc: 'لما صنف كان ناقص يتوفر وعميل كان طالب يتبلّغ.',
    descEn: 'When something a customer asked about is available again.',
    audience: 'customer', since: 7, urgent: true,
    vars: [V.store, V.customer, V.store_phone,
      { key: 'item', ar: 'اسم الصنف', en: 'The item', sample: 'زيت عافية ٨٠٠ مل' },
      { key: 'price', ar: 'السعر', en: 'The price', sample: '92.50' },
      { key: 'currency', ar: 'العملة', en: 'Currency', sample: 'ج.م' }],
    body: `{{customer}}، *{{item}}* رجع تاني في *{{store}}* ✅
السعر: {{price}} {{currency}}
احجزه بسرعة — كلمنا على {{store_phone}}`,
  },
  {
    key: 'request_answered',
    ar: 'رد على طلب العميل',
    en: 'Request answered',
    desc: 'لما ترد على اقتراح أو شكوى من مركز طلبات العملاء.',
    descEn: 'When you answer a suggestion or a complaint.',
    audience: 'customer', since: 7, urgent: true,
    vars: [V.store, V.customer,
      { key: 'subject', ar: 'عنوان الطلب', en: 'The subject', sample: 'عايز عسل مانوكا' },
      { key: 'reply', ar: 'ردك', en: 'Your reply', sample: 'وصلنا النوع ده، متاح من بكرة.' }],
    body: `{{customer}}، رد على «{{subject}}»:

{{reply}}

{{store}}`,
  },
  {
    key: 'purchase_order',
    ar: 'طلب شراء للمورد',
    en: 'Purchase order to a supplier',
    desc: 'الطلب كامل بالأصناف والإجمالي ولينك المورد يرد منه.',
    descEn: 'The whole order, its total, and the link the supplier answers it on.',
    audience: 'supplier', since: 8, urgent: true, module: 'purchasing',
    vars: [V.store, V.currency,
      { key: 'supplier', ar: 'اسم المورد', en: 'Supplier name', sample: 'شركة النيل للتوزيع' },
      { key: 'code', ar: 'رقم الطلب', en: 'Order number', sample: 'PO-000014' },
      { key: 'items', ar: 'سطور الطلب', en: 'The order lines', sample: '• سكر ١ كجم (SK-1) — 20 × 28.00\n• زيت عافية — 12 × 74.00' },
      { key: 'count', ar: 'عدد الأصناف', en: 'How many items', sample: '2' },
      { key: 'total', ar: 'إجمالي الطلب', en: 'Order total', sample: '1,448.00' },
      { key: 'expected', ar: 'التاريخ المطلوب (فاضي لو مفيش)', en: 'The date asked for (empty when there is none)', sample: '24 سبتمبر 2026' },
      { key: 'branch', ar: 'الفرع (فاضي لو مفيش)', en: 'Branch (empty when there is none)', sample: 'الفرع الرئيسي' },
      { key: 'note', ar: 'ملاحظة الطلب (فاضي لو مفيش)', en: 'The order note (empty when there is none)', sample: 'محتاجينها الصبح' },
      { key: 'link', ar: 'لينك الرد', en: 'The link they answer on', sample: 'https://retail.uplink/po/xxxx' }],
    body: `{{supplier}}، طلب شراء من *{{store}}* — *{{code}}*

{{items}}

الإجمالي: {{total}} {{currency}}
المطلوب: {{expected}}
{{note}}

أكّد الطلب أو عدّله من هنا:
{{link}}`,
  },
  {
    key: 'supplier_payment',
    ar: 'إيصال دفع لمورد',
    en: 'Supplier payment receipt',
    desc: 'لما تسدد للمورد، بيوصله إيصال بالمبلغ والباقي.',
    descEn: 'When you pay a supplier, they get a receipt with the amount and what is left.',
    audience: 'supplier', since: 8, urgent: true, module: 'suppliers',
    vars: [V.store, V.currency, V.date,
      { key: 'supplier', ar: 'اسم المورد', en: 'Supplier name', sample: 'شركة النيل للتوزيع' },
      { key: 'amount', ar: 'المبلغ المدفوع', en: 'Amount paid', sample: '5,000.00' },
      { key: 'balance', ar: 'الباقي عليه', en: 'What is still owed', sample: '1,200.00' },
      { key: 'method', ar: 'طريقة الدفع', en: 'Payment method', sample: 'تحويل' },
      { key: 'reference', ar: 'رقم الفاتورة أو المرجع (فاضي لو مفيش)', en: 'Invoice or reference (empty when there is none)', sample: 'INV-7741' }],
    body: `{{supplier}}، استلمنا منكم وسددنا *{{amount}} {{currency}}* ({{method}}) — {{date}}
{{reference}}
الباقي: {{balance}} {{currency}}

{{store}}`,
  },
  {
    key: 'appointment_booked',
    ar: 'تأكيد الحجز',
    en: 'Booking confirmed',
    desc: 'أول ما حجز يتسجل للعميل.',
    descEn: 'As soon as a booking is written for a customer.',
    audience: 'customer', since: 9, urgent: true, module: 'appointments',
    vars: [V.store, V.customer, V.code, V.currency, V.store_phone,
      { key: 'date', ar: 'ميعاد الحجز', en: 'The appointment time', sample: '24 سبتمبر 2026، 6:30 م' },
      { key: 'services', ar: 'الخدمات', en: 'The services', sample: '• قص شعر\n• صبغة' },
      { key: 'staff', ar: 'مع مين (فاضي لو مش محدد)', en: 'With whom (empty when nobody was picked)', sample: 'سارة' },
      { key: 'branch', ar: 'الفرع', en: 'Branch', sample: 'الفرع الرئيسي' },
      { key: 'address', ar: 'عنوان الفرع', en: 'Branch address', sample: 'شارع ٩، المعادي' },
      { key: 'minutes', ar: 'المدة بالدقايق', en: 'How long it takes', sample: '45' },
      { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '350.00' },
      { key: 'deposit', ar: 'العربون المدفوع (فاضي لو مفيش)', en: 'Deposit paid (empty when there is none)', sample: '100.00' }],
    body: `{{customer}}، حجزك في *{{store}}* اتسجل ✅
*{{date}}*{{staff}}

{{services}}

المدة: {{minutes}} دقيقة · الإجمالي: {{total}} {{currency}}
{{branch}} — {{address}}

لو حصل ظرف كلمنا على {{store_phone}}`,
  },
  {
    key: 'appointment_reminder',
    ar: 'تذكير بالحجز',
    en: 'Appointment reminder',
    desc: 'قبل الميعاد بالمدة اللي تحددها في إعدادات المواعيد.',
    descEn: 'Before the appointment, by the number of hours set in the appointment settings.',
    audience: 'customer', since: 9, module: 'appointments',
    vars: [V.store, V.customer, V.code, V.store_phone,
      { key: 'date', ar: 'ميعاد الحجز', en: 'The appointment time', sample: '24 سبتمبر 2026، 6:30 م' },
      { key: 'services', ar: 'الخدمات', en: 'The services', sample: '• قص شعر' },
      { key: 'staff', ar: 'مع مين (فاضي لو مش محدد)', en: 'With whom', sample: 'سارة' },
      { key: 'branch', ar: 'الفرع', en: 'Branch', sample: 'الفرع الرئيسي' },
      { key: 'address', ar: 'عنوان الفرع', en: 'Branch address', sample: 'شارع ٩، المعادي' },
      { key: 'minutes', ar: 'المدة بالدقايق', en: 'How long it takes', sample: '45' },
      { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '350.00' },
      { key: 'deposit', ar: 'العربون المدفوع (فاضي لو مفيش)', en: 'Deposit paid', sample: '100.00' }],
    body: `{{customer}}، فاكر ميعادك في *{{store}}*؟
*{{date}}*{{staff}}
{{branch}} — {{address}}

لو مش هتقدر تيجي، رد علينا على {{store_phone}} 🙏`,
  },
  {
    key: 'appointment_moved',
    ar: 'تغيير ميعاد الحجز',
    en: 'Appointment moved',
    desc: 'لما تنقل حجز لميعاد تاني.',
    descEn: 'When a booking is moved to another time.',
    audience: 'customer', since: 9, urgent: true, module: 'appointments',
    vars: [V.store, V.customer, V.code, V.store_phone,
      { key: 'date', ar: 'الميعاد الجديد', en: 'The new time', sample: '25 سبتمبر 2026، 7:00 م' },
      { key: 'services', ar: 'الخدمات', en: 'The services', sample: '• قص شعر' },
      { key: 'staff', ar: 'مع مين', en: 'With whom', sample: 'سارة' },
      { key: 'branch', ar: 'الفرع', en: 'Branch', sample: 'الفرع الرئيسي' },
      { key: 'address', ar: 'عنوان الفرع', en: 'Branch address', sample: 'شارع ٩' },
      { key: 'minutes', ar: 'المدة', en: 'Length', sample: '45' },
      { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '350.00' },
      { key: 'deposit', ar: 'العربون', en: 'Deposit', sample: '100.00' },
      { key: 'reason', ar: 'السبب (فاضي لو مفيش)', en: 'The reason', sample: 'ظرف طارئ' }],
    body: `{{customer}}، ميعادك في *{{store}}* اتنقل.
الميعاد الجديد: *{{date}}*{{staff}}
{{reason}}

لو مش مناسب كلمنا على {{store_phone}}`,
  },
  {
    key: 'appointment_cancelled',
    ar: 'إلغاء الحجز',
    en: 'Booking cancelled',
    desc: 'لما حجز يتلغي من المحل أو من العميل.',
    descEn: 'When a booking is cancelled, by the shop or by the customer.',
    audience: 'customer', since: 9, urgent: true, module: 'appointments',
    vars: [V.store, V.customer, V.code, V.store_phone,
      { key: 'date', ar: 'الميعاد اللي اتلغى', en: 'The time that was cancelled', sample: '24 سبتمبر 2026، 6:30 م' },
      { key: 'services', ar: 'الخدمات', en: 'The services', sample: '• قص شعر' },
      { key: 'staff', ar: 'مع مين', en: 'With whom', sample: 'سارة' },
      { key: 'branch', ar: 'الفرع', en: 'Branch', sample: 'الفرع الرئيسي' },
      { key: 'address', ar: 'العنوان', en: 'Address', sample: 'شارع ٩' },
      { key: 'minutes', ar: 'المدة', en: 'Length', sample: '45' },
      { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '350.00' },
      { key: 'deposit', ar: 'العربون المدفوع (فاضي لو مفيش)', en: 'Deposit paid', sample: '100.00' },
      { key: 'reason', ar: 'السبب (فاضي لو مفيش)', en: 'The reason', sample: 'ظرف طارئ' }],
    body: `{{customer}}، حجزك في *{{store}}* يوم {{date}} اتلغى.
{{reason}}

تحب تحجز ميعاد تاني؟ كلمنا على {{store_phone}}`,
  },
  {
    key: 'queue_nearly_up',
    ar: 'دورك قرّب',
    en: 'You are nearly up',
    desc: 'للي واقف في الدور، لما يفضل قدامه العدد اللي حددته.',
    descEn: 'To somebody in the queue, once the number of people in front of them drops to the figure you set.',
    audience: 'customer', since: 9, urgent: true, module: 'queue',
    vars: [V.store,
      { key: 'customer', ar: 'اسم الزبون', en: 'Their name', sample: 'أحمد' },
      { key: 'number', ar: 'رقم الدور', en: 'Ticket number', sample: '14' },
      { key: 'ahead', ar: 'عدد اللي قدامه', en: 'How many are in front', sample: '1' }],
    body: `{{customer}}، دورك قرّب في *{{store}}* ⏰
رقمك {{number}} — فاضل قدامك {{ahead}}.
تعالى دلوقتي عشان متفوتش دورك.`,
  },
  {
    key: 'repair_quote',
    ar: 'تشخيص وسعر الصيانة',
    en: 'Repair diagnosis and quote',
    desc: 'بعد الفحص: التشخيص والسعر، عشان العميل يوافق قبل ما حد يفتح الجهاز.',
    descEn: 'After the check: the diagnosis and the price, so the customer agrees before anybody opens the device.',
    audience: 'customer', since: 9, urgent: true, module: 'repairs',
    vars: [V.store, V.customer, V.code, V.currency, V.store_phone,
      { key: 'device', ar: 'الجهاز', en: 'The device', sample: 'iPhone 12 أسود' },
      { key: 'diagnosis', ar: 'التشخيص', en: 'The diagnosis', sample: 'الشاشة محتاجة تغيير' },
      { key: 'amount', ar: 'السعر', en: 'The price', sample: '1,450.00' },
      { key: 'note', ar: 'ملاحظة (فاضي لو مفيش)', en: 'A note', sample: 'الإصلاح ياخد يومين' }],
    body: `{{customer}}، كشفنا على *{{device}}* — تذكرة {{code}}

{{diagnosis}}

التكلفة: *{{amount}} {{currency}}*
{{note}}

رد علينا بالموافقة على {{store_phone}} وهنبدأ فورًا.`,
  },
  {
    key: 'repair_ready',
    ar: 'جهازك جاهز',
    en: 'Your device is ready',
    desc: 'لما تذكرة الصيانة تبقى جاهزة للتسليم.',
    descEn: 'When a repair ticket is ready to be collected.',
    audience: 'customer', since: 9, urgent: true, module: 'repairs',
    vars: [V.store, V.customer, V.code, V.currency, V.store_phone,
      { key: 'device', ar: 'الجهاز', en: 'The device', sample: 'iPhone 12 أسود' },
      { key: 'amount', ar: 'المستحق (فاضي لو مفيش)', en: 'What is owed (empty when there is none)', sample: '1,450.00' }],
    body: `{{customer}}، *{{device}}* جاهز ✅
تذكرة {{code}} — المستحق: {{amount}} {{currency}}

تقدر تعدّي تستلمه في أي وقت. {{store_phone}}`,
  },
  {
    key: 'warranty_ending',
    ar: 'الضمان قرب يخلص',
    en: 'Warranty ending',
    desc: 'قبل ما ضمان جهاز ينتهي بالمدة اللي في إعدادات الخدمات.',
    descEn: 'Before a device warranty runs out, by the number of days in the service settings.',
    audience: 'customer', since: 9, module: 'warranty',
    vars: [V.store, V.customer, V.code, V.store_phone,
      { key: 'item', ar: 'الجهاز أو الصنف', en: 'The item', sample: 'iPhone 12' },
      { key: 'days', ar: 'الأيام الباقية', en: 'Days left', sample: '14' },
      { key: 'ends', ar: 'تاريخ الانتهاء', en: 'End date', sample: '2026-10-11' }],
    body: `{{customer}}، ضمان *{{item}}* من *{{store}}* بيخلص بعد {{days}} يوم ({{ends}}).
لو في أي مشكلة، عدّي علينا قبل كده. {{store_phone}}`,
  },
  {
    key: 'installment_due',
    ar: 'تذكير بقسط',
    en: 'Installment reminder',
    desc: 'قبل ميعاد القسط بالمدة اللي تحددها، ومرة تانية لو فات.',
    descEn: 'Before an installment is due, and once more if it passes.',
    audience: 'customer', since: 9, module: 'installments',
    vars: [V.store, V.customer, V.code, V.currency, V.store_phone,
      { key: 'no', ar: 'رقم القسط', en: 'Installment number', sample: '3' },
      { key: 'months', ar: 'عدد الأقساط', en: 'How many in total', sample: '12' },
      { key: 'amount', ar: 'قيمة القسط', en: 'The amount', sample: '850.00' },
      { key: 'due', ar: 'تاريخ الاستحقاق', en: 'Due date', sample: '2026-10-01' },
      { key: 'days', ar: 'الأيام لحد الاستحقاق', en: 'Days until it is due', sample: '3' },
      { key: 'remaining', ar: 'الباقي على الخطة', en: 'What is left on the plan', sample: '8,500.00' }],
    body: `{{customer}}، قسط رقم {{no}} من {{months}} مستحق يوم {{due}}.
القيمة: *{{amount}} {{currency}}* — الباقي بعده: {{remaining}} {{currency}}

{{store}} — {{store_phone}}`,
  },
  {
    key: 'recurring_basket',
    ar: 'سلتك الأسبوعية',
    en: 'Your weekly basket',
    desc: 'في ميعاد السلة المتكررة: نفس الطلب، بلينك يأكده العميل بضغطة.',
    descEn: 'On the recurring basket\'s day: the same order, with a link the customer confirms in one tap.',
    audience: 'customer', since: 9, module: 'recurring_orders',
    vars: [V.store, V.customer,
      { key: 'items', ar: 'اللي في السلة', en: 'What is in the basket', sample: '• عيش بلدي ×5\n• لبن ٢ لتر' },
      { key: 'name', ar: 'اسم السلة (فاضي لو مفيش)', en: 'The basket name', sample: 'طلب البيت' },
      { key: 'link', ar: 'لينك التأكيد', en: 'The confirmation link', sample: 'https://retail.uplink/s/market/cart' }],
    body: `{{customer}}، ميعاد سلتك من *{{store}}* 🛒

{{items}}

أكّدها بضغطة من هنا:
{{link}}`,
  },
  {
    key: 'test',
    ar: 'رسالة تجربة',
    en: 'Test message',
    desc: 'بتتبعت من شاشة الواتساب عشان تتأكد إن الرقم شغال.',
    descEn: 'Sent from the WhatsApp screen to make sure the number works.',
    audience: 'owner', since: 5, manual: true, urgent: true,
    vars: [V.store, { key: 'user', ar: 'اللي بعت', en: 'Who sent it', sample: 'إبراهيم' }, V.date],
    body: `✅ الواتساب متربوط بنجاح بـ *{{store}}*.
الرسالة دي تجربة بعتها {{user}} — {{date}}`,
  },
  {
    key: 'chat_cart',
    ar: 'السلة من الشات',
    en: 'Basket from a chat',
    desc: 'العميل كتب طلبه على واتساب: بيرجعله بالأصناف والسعر ولينك يأكد منه — لوحده لو كل حاجة واضحة، أو بعد ما حد من المحل يظبطها.',
    descEn: 'A customer typed an order on WhatsApp: it goes back with the items, the price and a link to confirm — at once when everything is clear, or after somebody at the shop fixes it.',
    audience: 'customer', since: 17, module: 'chat_ordering', urgent: true,
    vars: [V.store, V.customer, V.items, V.total, V.currency,
      { key: 'code', ar: 'رقم طلب الشات', en: 'Chat order number', sample: 'CHAT-000012' },
      { key: 'link', ar: 'لينك التأكيد', en: 'Confirm link', sample: 'https://retail.uplink/s/nour/c/…' },
      { key: 'hours', ar: 'اللينك شغال كام ساعة', en: 'Hours the link works', sample: '48' }],
    body: `*{{store}}*
أهلاً {{customer}} 👋
ده طلبك زي ما فهمناه:

{{items}}

الإجمالي: *{{total}} {{currency}}*

أكّد واختار استلام أو توصيل من هنا 👇
{{link}}`,
  },
  {
    key: 'chat_received',
    ar: 'استلمنا طلب الشات',
    en: 'Chat order received',
    desc: 'لما رسالة العميل فيها حاجة مش واضحة وبتستنى حد من المحل يراجعها.',
    descEn: 'When a customer’s message has something unclear and waits for somebody at the shop.',
    audience: 'customer', since: 17, module: 'chat_ordering', urgent: true,
    vars: [V.store, V.customer, { key: 'code', ar: 'رقم طلب الشات', en: 'Chat order number', sample: 'CHAT-000012' }],
    body: `*{{store}}*
وصلنا طلبك ✅ بنراجعه ونبعتلك السلة والسعر حالاً.`,
  },
  {
    key: 'custom_order_reminder',
    ar: 'تذكير بالطلبية',
    en: 'Special order reminder',
    desc: 'قبل ميعاد الطلبية بيوم (من الساعة 10 الصبح): إمتى تيجي أو توصل، والمتبقي.',
    descEn: 'The day before a special order is due (from 10 am): when it is ready or arrives, and what is left to pay.',
    audience: 'customer', since: 19, module: 'custom_orders',
    vars: [V.store, V.customer, V.currency,
      { key: 'code', ar: 'رقم الطلبية', en: 'Order number', sample: 'ORD-000123' },
      { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 2 أكتوبر، 5:00 م' },
      { key: 'kind', ar: 'استلام أو توصيل', en: 'Pickup or delivery', sample: 'استلام من المحل' },
      { key: 'remaining', ar: 'المتبقي (فاضي لو خالص)', en: 'Left to pay (empty when paid)', sample: '250.00' }],
    body: `*{{store}}*
{{customer}}، طلبيتك *{{code}}* جاهزة بكرة إن شاء الله 🎂
الميعاد: {{when}} ({{kind}})
المتبقي: {{remaining}} {{currency}}`,
  },
  {
    key: 'member_card',
    ar: 'كارنيه العضو',
    en: 'Member card',
    desc: 'أول ما العضو يشترك (أو لما تبعته تاني): لينك الكارنيه اللي بيتفتح على الموبايل بباركود يتمسح على الباب.',
    descEn: 'When a member first subscribes (or when you send it again): the card link that opens on the phone with a barcode for the door.',
    audience: 'customer', since: 20, module: 'sports_club', urgent: true, manual: true,
    vars: [V.store, V.customer,
      { key: 'code', ar: 'كود العضوية', en: 'Member code', sample: 'M-482913' },
      { key: 'card', ar: 'لينك الكارنيه', en: 'Card link', sample: 'https://retail.uplink/card/…' }],
    body: `*{{store}}*
أهلاً {{customer}} 💪 ده كارنيه عضويتك — افتحه على الباب:
{{card}}
كود العضوية: {{code}}`,
  },
  {
    key: 'membership_expiring',
    ar: 'الاشتراك قرب يخلص',
    en: 'Subscription ending',
    desc: 'قبل ما الاشتراك يخلص بـ 3 أيام، مرة واحدة.',
    descEn: 'Three days before a subscription ends, once.',
    audience: 'customer', since: 20, module: 'sports_club',
    vars: [V.store, V.customer,
      { key: 'plan', ar: 'الاشتراك', en: 'Subscription', sample: 'جيم شهري' },
      { key: 'until', ar: 'بيخلص يوم', en: 'Ends on', sample: 'الخميس 2 أكتوبر' },
      { key: 'card', ar: 'لينك الكارنيه', en: 'Card link', sample: 'https://retail.uplink/card/…' }],
    body: `*{{store}}*
{{customer}}، اشتراك «{{plan}}» بيخلص {{until}}. جدّده من الاستقبال عشان ماتتقطعش 🏋️
كارنيهك: {{card}}`,
  },
  {
    key: 'facility_booked',
    ar: 'تأكيد حجز ملعب',
    en: 'Pitch booking confirmed',
    desc: 'أول ما يتسجّل حجز ملعب أو كورت — من الاستقبال أو من التطبيق.',
    descEn: 'As soon as a pitch or court is booked — at the desk or in the app.',
    audience: 'customer', since: 20, module: 'facility_booking', urgent: true,
    vars: [V.store, V.customer,
      { key: 'facility', ar: 'الملعب', en: 'Facility', sample: 'ملعب خماسي 1' },
      { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 2 أكتوبر، 9:00 م' },
      { key: 'code', ar: 'رقم الحجز', en: 'Booking number', sample: 'BKG-000012' },
      { key: 'price', ar: 'السعر', en: 'Price', sample: '400' },
      { key: 'deposit', ar: 'العربون (فاضي لو مفيش)', en: 'Deposit (empty when none)', sample: '100' }],
    body: `*{{store}}*
اتحجزلك {{facility}} ⚽
الميعاد: {{when}}
رقم الحجز: {{code}} — الحساب {{price}}`,
  },
  {
    key: 'facility_reminder',
    ar: 'تذكير بالحجز',
    en: 'Booking reminder',
    desc: 'قبل ميعاد الملعب بساعتين.',
    descEn: 'Two hours before the pitch is booked.',
    audience: 'customer', since: 20, module: 'facility_booking', urgent: true,
    vars: [V.store, V.customer,
      { key: 'facility', ar: 'الملعب', en: 'Facility', sample: 'ملعب خماسي 1' },
      { key: 'when', ar: 'الميعاد', en: 'When', sample: '9:00 م' },
      { key: 'code', ar: 'رقم الحجز', en: 'Booking number', sample: 'BKG-000012' }],
    body: `*{{store}}*
فكّرك إن {{facility}} محجوز لك {{when}} ⏰ (حجز {{code}})`,
  },
  // ---------------------------------------------------------------- the nursery (M21)
  {
    key: 'nursery_checked_in',
    ar: 'الطفل وصل الحضانة',
    en: 'Child arrived',
    desc: 'لما الطفل يدخل من البوابة: لكل ولي أمر مفعّل عنده التحديثات.',
    descEn: 'When the child is checked in at the gate: to every guardian who receives updates.',
    audience: 'customer', since: 21, module: 'nursery', urgent: true,
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'time', ar: 'الوقت', en: 'Time', sample: '7:42 ص' }, { key: 'person', ar: 'مين وصّله', en: 'Dropped off by', sample: 'ماما' }],
    body: `*{{store}}*
{{child}} وصلت الحضانة بالسلامة الساعة {{time}} ✅`,
  },
  {
    key: 'nursery_checked_out',
    ar: 'الطفل اتسلّم',
    en: 'Child picked up',
    desc: 'لما الطفل يتسلّم من البوابة: مين استلمه وإمتى.',
    descEn: 'When the child is handed over at the gate: to whom and when.',
    audience: 'customer', since: 21, module: 'nursery', urgent: true,
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'time', ar: 'الوقت', en: 'Time', sample: '2:55 م' }, { key: 'person', ar: 'مين استلمه', en: 'Picked up by', sample: 'جدّو محمود' }],
    body: `*{{store}}*
{{child}} اتسلّمت لـ {{person}} الساعة {{time}} 👋`,
  },
  {
    key: 'nursery_absent',
    ar: 'الطفل ماوصلش',
    en: 'Child not arrived',
    desc: 'لو الطفل ماوصلش لحد الساعة المحددة ومفيش إذن غياب — مرة واحدة في اليوم.',
    descEn: 'If an expected child has not arrived by the set hour and no absence was reported — once a day.',
    audience: 'customer', since: 21, module: 'nursery',
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'link', ar: 'لينك التطبيق', en: 'App link', sample: 'https://retail.uplinko-tech.com/s/…' }],
    body: `*{{store}}*
{{child}} لسه ماوصلتش النهارده. لو مش جاية، عرّفنا من التطبيق عشان نطمّن: {{link}}`,
  },
  {
    key: 'nursery_day_report',
    ar: 'تقرير يوم الطفل',
    en: 'Day report',
    desc: 'آخر اليوم: أكل ونوم ونشاط ومزاج الطفل، ولينك الصور في التطبيق.',
    descEn: 'At the end of the day: meals, nap, activities and mood, with a link to the photos in the app.',
    audience: 'customer', since: 21, module: 'nursery',
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'report', ar: 'ملخص اليوم', en: 'The day', sample: '🍽 الفطار: كله\n😴 نامت ساعة وربع\n🎨 رسم بالألوان' }, { key: 'photos', ar: 'عدد الصور', en: 'Photos', sample: '3' }, { key: 'link', ar: 'لينك التطبيق', en: 'App link', sample: 'https://retail.uplinko-tech.com/s/…' }],
    body: `*يوم {{child}} في {{store}}* 🌼
{{report}}
الصور والتفاصيل: {{link}}`,
  },
  {
    key: 'nursery_incident',
    ar: 'حصل موقف للطفل',
    en: 'Incident report',
    desc: 'أول ما يتسجّل موقف (وقعة، عضّة، تعب): إيه اللي حصل وإيه اللي اتعمل، وولي الأمر يأكد إنه شافه من التطبيق.',
    descEn: 'As soon as an incident is recorded: what happened and what was done; the guardian acknowledges it in the app.',
    audience: 'customer', since: 21, module: 'nursery', urgent: true,
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'what', ar: 'اللي حصل', en: 'What happened', sample: 'وقعت في الجنينة وخبطت ركبتها' }, { key: 'action', ar: 'اللي اتعمل', en: 'What was done', sample: 'اتغسل الجرح واتحط عليه لزقة' }, { key: 'link', ar: 'لينك التطبيق', en: 'App link', sample: 'https://retail.uplinko-tech.com/s/…' }],
    body: `*{{store}}*
حبينا نطمّنك: {{child}} — {{what}}.
اللي عملناه: {{action}}.
التفاصيل وتأكيد إنك شفت الرسالة: {{link}}`,
  },
  {
    key: 'nursery_medicine',
    ar: 'الطفل أخد الدوا',
    en: 'Medicine given',
    desc: 'كل جرعة دوا بتتسجّل: اسم الدوا والجرعة والوقت.',
    descEn: 'Every dose given: the medicine, the dose and the time.',
    audience: 'customer', since: 21, module: 'nursery', off: true,
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'medicine', ar: 'الدوا', en: 'Medicine', sample: 'شراب الكحة' }, { key: 'dose', ar: 'الجرعة', en: 'Dose', sample: '5 مل' }, { key: 'time', ar: 'الوقت', en: 'Time', sample: '12:00 م' }],
    body: `*{{store}}*
{{child}} أخدت {{medicine}} ({{dose}}) الساعة {{time}} 💊`,
  },
  {
    key: 'nursery_bill',
    ar: 'مطالبة المصروفات',
    en: 'Fees bill',
    desc: 'لما مطالبة الشهر تطلع: الإجمالي وآخر ميعاد.',
    descEn: 'When the month\'s bill is issued: the total and the due date.',
    audience: 'customer', since: 21, module: 'nursery_fees',
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'period', ar: 'الشهر', en: 'Month', sample: 'نوفمبر 2026' }, { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '2,400.00' }, { key: 'due', ar: 'آخر ميعاد', en: 'Due', sample: 'الخميس 7 نوفمبر' }, { key: 'code', ar: 'رقم المطالبة', en: 'Bill number', sample: 'NB-000123' }, { key: 'link', ar: 'لينك التطبيق', en: 'App link', sample: 'https://retail.uplinko-tech.com/s/…' }],
    body: `*{{store}}*
مصروفات {{child}} عن شهر {{period}}: {{total}} {{currency}}
آخر ميعاد للسداد: {{due}} (مطالبة {{code}})
التفاصيل: {{link}}`,
  },
  {
    key: 'nursery_bill_overdue',
    ar: 'تذكير بالمصروفات المتأخرة',
    en: 'Fees overdue',
    desc: 'بعد آخر ميعاد بـ 3 أيام لو لسه فيه باقي — مرة واحدة.',
    descEn: 'Three days after the due date if something is still owed — once.',
    audience: 'customer', since: 21, module: 'nursery_fees',
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'period', ar: 'الشهر', en: 'Month', sample: 'نوفمبر 2026' }, { key: 'remaining', ar: 'الباقي', en: 'Left to pay', sample: '1,200.00' }, { key: 'code', ar: 'رقم المطالبة', en: 'Bill number', sample: 'NB-000123' }],
    body: `*{{store}}*
فكّرك بمصروفات {{child}} عن {{period}} — الباقي {{remaining}} {{currency}} (مطالبة {{code}}). شكرًا لتعاونك 🌷`,
  },
  {
    key: 'nursery_bus_near',
    ar: 'الباص قرّب',
    en: 'Bus is near',
    desc: 'لما مشرفة الباص تدوس «قرّبنا» قبل المحطة: الصبح «جهّز الطفل»، الضهر «الطفل قرّب يوصل».',
    descEn: 'When the bus supervisor taps «nearly there» before a stop: in the morning get the child ready, in the afternoon the child is nearly home.',
    audience: 'customer', since: 21, module: 'nursery_bus', urgent: true,
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'stop', ar: 'المحطة', en: 'Stop', sample: 'ميدان الحرية' }, { key: 'note', ar: 'الرسالة', en: 'Message', sample: 'جهّزوا ليلى، الباص على بعد دقايق 🚌' }],
    body: `*{{store}}*
{{note}}
المحطة: {{stop}}`,
  },
  {
    key: 'nursery_pickup_pass',
    ar: 'تصريح الاستلام',
    en: 'Pickup pass',
    desc: 'لينك تصريح الاستلام اللي بيتعرض على البوابة (بالصورة والكود) — بيتبعت بإيدك من ملف الطفل.',
    descEn: 'The pickup pass link shown at the gate (with photo and code) — sent by hand from the child\'s file.',
    audience: 'customer', since: 21, module: 'nursery', urgent: true, manual: true,
    vars: [V.store, { key: 'person', ar: 'اسم الشخص', en: 'Person', sample: 'محمود عبد الله' }, { key: 'children', ar: 'الأطفال', en: 'Children', sample: 'ليلى ويوسف' }, { key: 'code', ar: 'كود التصريح', en: 'Pass code', sample: 'P-482913' }, { key: 'link', ar: 'لينك التصريح', en: 'Pass link', sample: 'https://retail.uplinko-tech.com/pass/…' }],
    body: `*{{store}}*
أهلاً {{person}} — ده تصريح استلام {{children}}. افتحه على البوابة:
{{link}}
كود التصريح: {{code}}`,
  },
  {
    key: 'hr_staff_link',
    ar: 'لينك الحضور للموظف',
    en: 'Staff attendance link',
    desc: 'لينك صفحة الموظف على موبايله: يسجّل حضوره وانصرافه وهو في المحل برقمه السري، ويشوف أيامه ويطلب إجازة. بيتبعت بإيدك من ملف الموظف.',
    descEn: 'The employee\'s own page on their phone: clock in and out at the shop with their PIN, see their days and ask for leave. Sent by hand from the employee\'s file.',
    audience: 'customer', since: 38, module: 'hr', manual: true,
    vars: [V.store, { key: 'person', ar: 'اسم الموظف', en: 'Employee', sample: 'محمد علي' }, { key: 'link', ar: 'اللينك', en: 'Link', sample: 'https://retail.uplinko-tech.com/e/abc' }],
    body: `*{{store}}*
أهلاً {{person}} 👋
ده لينك الحضور بتاعك. افتحه من موبايلك وانت في المحل، واكتب رقمك السري وصوّر نفسك عشان تسجّل حضورك أو انصرافك.
{{link}}
(احفظه على الشاشة الرئيسية، ومتبعتهوش لحد)`,
  },
  {
    key: 'hr_payslip',
    ar: 'قسيمة المرتب',
    en: 'Payslip',
    desc: 'تفاصيل مرتب الشهر للموظف بعد تقفيل الشهر: الأساسي، أيام الشغل والغياب، التأخير، الإضافي والمكافآت، الخصومات، وأقساط السلف. بتتبعت من صفحة المرتبات.',
    descEn: 'The month\'s pay for an employee once the month is closed: base, days worked and absent, lateness, overtime and bonuses, deductions and advance instalments. Sent from the payroll page.',
    audience: 'customer', since: 38, module: 'hr', manual: true,
    vars: [V.store, { key: 'person', ar: 'اسم الموظف', en: 'Employee', sample: 'محمد علي' }, { key: 'month', ar: 'الشهر', en: 'Month', sample: 'مارس 2026' },
      { key: 'details', ar: 'التفاصيل', en: 'Details', sample: 'المرتب الأساسي: 6,000.00\nأيام الشغل: 26 · حضر 25 · غاب 1\n➖ خصم غياب (1 يوم): 200.00' }, { key: 'net', ar: 'الصافي', en: 'Net', sample: '5,800.00' }],
    body: `*{{store}}*
قسيمة مرتب {{month}}
{{person}}
━━━━━━━━━━━━
{{details}}
━━━━━━━━━━━━
💰 *الصافي: {{net}}*
لو عندك أي استفسار كلّم الإدارة.`,
  },
  {
    key: 'nursery_app_invite',
    ar: 'لينك تطبيق ولي الأمر',
    en: 'Parent app link',
    desc: 'لينك تطبيق ولي الأمر (الحضور وتقرير اليوم بالصور والصحة والمصروفات) — بيتبعت بإيدك من ملف الطفل أو لكل أولياء الأمور من صفحة الأطفال.',
    descEn: 'The parent app link (attendance, the day report with photos, health, fees) — sent by hand from the child\'s file or to all parents from the children page.',
    audience: 'customer', since: 21, module: 'nursery', manual: true,
    vars: [V.store, { key: 'person', ar: 'اسم ولي الأمر', en: 'Parent', sample: 'منى عبد الرحمن' }, { key: 'children', ar: 'الأطفال', en: 'Children', sample: 'ليلى ويوسف' }, { key: 'link', ar: 'لينك التطبيق', en: 'App link', sample: 'https://retail.uplinko-tech.com/s/hager' }],
    body: `*{{store}}*
أهلاً {{person}} 👋
تقدر تتابع {{children}} من موبايلك: الحضور، تقرير اليوم بالصور، الصحة، والمصروفات.
افتح اللينك وادخل برقم موبايلك ده:
{{link}}
(احفظه على الشاشة الرئيسية عشان تفتحه زي أي تطبيق)`,
  },
  {
    key: 'nursery_pickup_refused',
    ar: 'رفض تسليم طفل',
    en: 'Pickup refused',
    desc: 'للمالك: حد حاول يستلم طفل وهو مش في قائمته.',
    descEn: 'To the owner: somebody tried to collect a child they are not listed for.',
    audience: 'owner', since: 21, module: 'nursery', urgent: true,
    vars: [V.store, { key: 'child', ar: 'اسم الطفل', en: 'Child', sample: 'ليلى' }, { key: 'person', ar: 'اللي حاول يستلم', en: 'Who tried', sample: 'شخص بكود P-118274' }, { key: 'by', ar: 'موظف البوابة', en: 'Gate officer', sample: 'منى' }, { key: 'time', ar: 'الوقت', en: 'Time', sample: '2:40 م' }],
    body: `⚠️ *{{store}}*
اترفض تسليم {{child}} لـ {{person}} الساعة {{time}} (البوابة: {{by}}). راجع سجل البوابة.`,
  },
  // ---------------------------------------------------------------- the events hall (M22) and rental (M23)
  {
    key: 'event_hold', ar: 'حجز مبدئي', en: 'Booking on hold',
    desc: 'لما يتعمل حجز مبدئي: لحد إمتى التاريخ محجوز.', descEn: 'When a hold is made: until when the date is kept.',
    audience: 'customer', since: 22, module: 'events_hall', urgent: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'EVT-00012' }, { key: 'hall', ar: 'القاعة', en: 'Hall', sample: 'القاعة الكبرى' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 7:00 م' }, { key: 'title', ar: 'المناسبة', en: 'Event', sample: 'فرح أحمد ونورهان' }, { key: 'until', ar: 'لحد', en: 'Until', sample: 'السبت 2 نوفمبر، 2:00 م' }],
    body: `*{{store}}*
{{customer}}، حجزنالك {{hall}} — {{when}} حجز مبدئي لحد {{until}}.
ادفع العربون عشان الحجز يتأكد. رقم الحجز {{code}}`,
  },
  {
    key: 'event_confirmed', ar: 'تأكيد الحجز', en: 'Booking confirmed',
    desc: 'لما الحجز يتأكد.', descEn: 'When the booking is confirmed.',
    audience: 'customer', since: 22, module: 'events_hall', urgent: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'EVT-00012' }, { key: 'hall', ar: 'القاعة', en: 'Hall', sample: 'القاعة الكبرى' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 7:00 م' }, { key: 'title', ar: 'المناسبة', en: 'Event', sample: 'فرح أحمد ونورهان' }, { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '45,000.00' }],
    body: `*{{store}}*
مبروك 🎉 حجز {{title}} اتأكد.
{{hall}} — {{when}}
رقم الحجز {{code}} — الإجمالي {{total}} {{currency}}`,
  },
  {
    key: 'event_payment', ar: 'استلام دفعة', en: 'Payment received',
    desc: 'كل ما العميل يدفع دفعة: المدفوع والباقي.', descEn: 'Each payment: what is paid and what is left.',
    audience: 'customer', since: 22, module: 'events_hall', urgent: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'EVT-00012' }, { key: 'hall', ar: 'القاعة', en: 'Hall', sample: 'القاعة الكبرى' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 7:00 م' }, { key: 'title', ar: 'المناسبة', en: 'Event', sample: 'فرح أحمد ونورهان' }, { key: 'amount', ar: 'المبلغ', en: 'Amount', sample: '10,000.00' }, { key: 'paid', ar: 'المدفوع', en: 'Paid', sample: '20,000.00' }, { key: 'left', ar: 'الباقي', en: 'Left', sample: '25,000.00' }],
    body: `*{{store}}*
وصلتنا {{amount}} {{currency}} لحجز {{code}}.
المدفوع {{paid}} — الباقي {{left}}`,
  },
  {
    key: 'event_reminder', ar: 'تذكير بالمناسبة', en: 'Event reminder',
    desc: 'قبل المناسبة بأسبوع وبيوم.', descEn: 'A week and a day before the event.',
    audience: 'customer', since: 22, module: 'events_hall',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'EVT-00012' }, { key: 'hall', ar: 'القاعة', en: 'Hall', sample: 'القاعة الكبرى' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 7:00 م' }, { key: 'title', ar: 'المناسبة', en: 'Event', sample: 'فرح أحمد ونورهان' }, { key: 'days', ar: 'فاضل', en: 'Left', sample: 'أسبوع' }],
    body: `*{{store}}*
فاضل {{days}} على {{title}} 🎊
{{hall}} — {{when}}`,
  },
  {
    key: 'event_balance', ar: 'تذكير بالباقي', en: 'Balance reminder',
    desc: 'قبل المناسبة بـ 3 أيام لو فيه باقي.', descEn: 'Three days before, if something is left to pay.',
    audience: 'customer', since: 22, module: 'events_hall',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'EVT-00012' }, { key: 'hall', ar: 'القاعة', en: 'Hall', sample: 'القاعة الكبرى' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 7:00 م' }, { key: 'title', ar: 'المناسبة', en: 'Event', sample: 'فرح أحمد ونورهان' }, { key: 'left', ar: 'الباقي', en: 'Left', sample: '25,000.00' }],
    body: `*{{store}}*
فكّرك إن الباقي على حجز {{code}} هو {{left}} {{currency}}. شكرًا 🌷`,
  },
  {
    key: 'event_cancelled', ar: 'إلغاء الحجز', en: 'Booking cancelled',
    desc: 'لما الحجز يتلغي.', descEn: 'When the booking is cancelled.',
    audience: 'customer', since: 22, module: 'events_hall', urgent: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'EVT-00012' }, { key: 'hall', ar: 'القاعة', en: 'Hall', sample: 'القاعة الكبرى' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 7:00 م' }, { key: 'title', ar: 'المناسبة', en: 'Event', sample: 'فرح أحمد ونورهان' }],
    body: `*{{store}}*
اتلغى حجز {{code}} ({{title}}).`,
  },
  {
    key: 'rental_reserved', ar: 'تأكيد حجز التأجير', en: 'Rental booked',
    desc: 'لما الحجز يتأكد بالقطع والأيام.', descEn: 'When the rental is booked, with the pieces and the days.',
    audience: 'customer', since: 23, module: 'rental', urgent: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'RNT-00042' }, { key: 'items', ar: 'القطع', en: 'Pieces', sample: 'فستان سواريه (38)' }, { key: 'from', ar: 'الاستلام', en: 'Pick up', sample: 'الخميس 12 نوفمبر' }, { key: 'to', ar: 'الرجوع', en: 'Back', sample: 'السبت 14 نوفمبر' }],
    body: `*{{store}}*
{{customer}}، اتحجزلك: {{items}}
الاستلام {{from}} — الرجوع {{to}}
رقم الحجز {{code}}`,
  },
  {
    key: 'rental_fitting', ar: 'تذكير بالبروفة', en: 'Fitting reminder',
    desc: 'قبل البروفة بيوم.', descEn: 'The day before the fitting.',
    audience: 'customer', since: 23, module: 'rental',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'RNT-00042' }, { key: 'items', ar: 'القطع', en: 'Pieces', sample: 'فستان سواريه (38)' }, { key: 'from', ar: 'الاستلام', en: 'Pick up', sample: 'الخميس 12 نوفمبر' }, { key: 'to', ar: 'الرجوع', en: 'Back', sample: 'السبت 14 نوفمبر' }, { key: 'fitting', ar: 'البروفة', en: 'Fitting', sample: 'الثلاثاء 10 نوفمبر' }],
    body: `*{{store}}*
فكّرك بالبروفة بكرة {{fitting}} 👗 (حجز {{code}})`,
  },
  {
    key: 'rental_pickup', ar: 'تذكير بالاستلام', en: 'Pick-up reminder',
    desc: 'قبل يوم الاستلام بيوم.', descEn: 'The day before pick-up.',
    audience: 'customer', since: 23, module: 'rental',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'RNT-00042' }, { key: 'items', ar: 'القطع', en: 'Pieces', sample: 'فستان سواريه (38)' }, { key: 'from', ar: 'الاستلام', en: 'Pick up', sample: 'الخميس 12 نوفمبر' }, { key: 'to', ar: 'الرجوع', en: 'Back', sample: 'السبت 14 نوفمبر' }],
    body: `*{{store}}*
حجزك جاهز للاستلام بكرة {{from}}: {{items}}`,
  },
  {
    key: 'rental_return', ar: 'تذكير بالرجوع', en: 'Return reminder',
    desc: 'قبل يوم الرجوع بيوم.', descEn: 'The day before it is due back.',
    audience: 'customer', since: 23, module: 'rental',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'RNT-00042' }, { key: 'items', ar: 'القطع', en: 'Pieces', sample: 'فستان سواريه (38)' }, { key: 'from', ar: 'الاستلام', en: 'Pick up', sample: 'الخميس 12 نوفمبر' }, { key: 'to', ar: 'الرجوع', en: 'Back', sample: 'السبت 14 نوفمبر' }],
    body: `*{{store}}*
فكّرك ترجّع {{items}} بكرة {{to}}. شكرًا 🌷`,
  },
  {
    key: 'rental_late', ar: 'تأخير في الرجوع', en: 'Late return',
    desc: 'بعد ميعاد الرجوع بيوم لو لسه مارجعش — مرة واحدة.', descEn: 'The day after it was due, if still out — once.',
    audience: 'customer', since: 23, module: 'rental',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'RNT-00042' }, { key: 'items', ar: 'القطع', en: 'Pieces', sample: 'فستان سواريه (38)' }, { key: 'from', ar: 'الاستلام', en: 'Pick up', sample: 'الخميس 12 نوفمبر' }, { key: 'to', ar: 'الرجوع', en: 'Back', sample: 'السبت 14 نوفمبر' }],
    body: `*{{store}}*
{{items}} كان ميعاد رجوعها {{to}}. ياريت ترجعها النهارده عشان التأخير بيتحسب.`,
  },
  {
    key: 'rental_returned', ar: 'استلام القطع', en: 'Pieces returned',
    desc: 'لما القطع ترجع.', descEn: 'When the pieces come back.',
    audience: 'customer', since: 23, module: 'rental',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الحجز', en: 'Booking', sample: 'RNT-00042' }, { key: 'items', ar: 'القطع', en: 'Pieces', sample: 'فستان سواريه (38)' }, { key: 'from', ar: 'الاستلام', en: 'Pick up', sample: 'الخميس 12 نوفمبر' }, { key: 'to', ar: 'الرجوع', en: 'Back', sample: 'السبت 14 نوفمبر' }],
    body: `*{{store}}*
استلمنا {{items}} — شكرًا لتعاملك معانا 🌷`,
  },
  // ---------------------------------------------------------------- auto parts (M29)
  {
    key: 'part_request_arrived', ar: 'القطعة وصلت', en: 'Your part arrived',
    desc: 'لما قطعة طلبها العميل توصل المحل.', descEn: 'When a part a customer asked for arrives.',
    audience: 'customer', since: 29, module: 'auto_parts',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'part', ar: 'القطعة', en: 'Part', sample: 'تيل فرامل قدام' },
      { key: 'car', ar: 'العربية', en: 'Car', sample: 'هيونداي فيرنا 2015' }, { key: 'code', ar: 'رقم الطلب', en: 'Request', sample: 'R-00042' }],
    body: `*{{store}}*
{{customer}}، القطعة اللي طلبتها وصلت ✅ ({{part}} — {{car}})
تقدر تعدّي تستلمها، رقم الطلب {{code}}.`,
  },
  // ---------------------------------------------------------------- the bookshop (M28)
  {
    key: 'book_list_ready', ar: 'القايمة جاهزة', en: 'School list ready',
    desc: 'لما قايمة طلبها ولي الأمر تتجهز وحاجتها تتحجز على الرف.', descEn: 'When a school list a parent asked for is packed and held.',
    audience: 'customer', since: 28, module: 'bookshop',
    vars: [V.store, { key: 'customer', ar: 'ولي الأمر', en: 'Parent', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الطلب', en: 'Order', sample: 'Q-00042' }, { key: 'total', ar: 'الحساب', en: 'Total', sample: '1,240.00' }],
    body: `*{{store}}*
{{customer}}، القايمة جاهزة ✅ (طلب {{code}})
الحساب {{total}} — تقدر تعدّي تستلمها.`,
  },
  {
    key: 'book_hold_arrived', ar: 'الكتاب اللي حجزته وصل', en: 'Your book arrived',
    desc: 'لما كتاب خارجي محجوز يوصل ونسخة تتحجز باسم ولي الأمر.', descEn: 'When a queued outside book arrives and a copy is held for the parent.',
    audience: 'customer', since: 28, module: 'bookshop',
    vars: [V.store, { key: 'customer', ar: 'ولي الأمر', en: 'Parent', sample: 'أحمد محمود' }, { key: 'book', ar: 'الكتاب', en: 'Book', sample: 'الأضواء رياضيات 3 إعدادي' }, { key: 'days', ar: 'أيام الحجز', en: 'Days held', sample: '3' }, { key: 'code', ar: 'رقم الحجز', en: 'Hold', sample: 'H-00042' }],
    body: `*{{store}}*
{{customer}}، «{{book}}» وصل 📚 ونسختك محجوزة باسمك {{days}} أيام (حجز {{code}}).`,
  },
  {
    key: 'print_ready', ar: 'التصوير جاهز', en: 'Copies ready',
    desc: 'لما شغلانة تصوير أو طباعة تخلص.', descEn: 'When a copy or print job is done.',
    audience: 'customer', since: 28, module: 'bookshop', manual: true,
    vars: [V.store, { key: 'customer', ar: 'العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الشغلانة', en: 'Job', sample: 'T-00042' }, { key: 'total', ar: 'الحساب', en: 'Total', sample: '85.00' }],
    body: `*{{store}}*
{{customer}}، التصوير جاهز 🖨️ (شغلانة {{code}}) — الحساب {{total}}.`,
  },
  // ---------------------------------------------------------------- the vet clinic (M27)
  {
    key: 'vet_vaccine_due', ar: 'ميعاد التطعيم قرّب', en: 'Vaccine due',
    desc: 'قبل ميعاد تطعيم أو طارد ديدان بالأيام اللي في إعداد العيادة — مرة لكل جرعة.', descEn: 'Before a vaccine or dewormer is due, by the days set — once per dose.',
    audience: 'customer', since: 27, module: 'vet_clinic', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم صاحب الحيوان', en: 'Owner', sample: 'أحمد محمود' }, { key: 'pet', ar: 'اسم الحيوان', en: 'Pet', sample: 'لوسي' },
      { key: 'vaccine', ar: 'التطعيم', en: 'Vaccine', sample: 'الثلاثي (قطط)' }, { key: 'due', ar: 'الميعاد', en: 'When', sample: 'بعد 3 أيام (2026-11-02)' }],
    body: `*{{store}}*
{{customer}}، ميعاد {{vaccine}} لـ{{pet}} {{due}} 🐾
ابعتلنا أو كلّمنا نحجزلك.`,
  },
  {
    key: 'vet_followup', ar: 'ميعاد المتابعة بكرة', en: 'Follow-up tomorrow',
    desc: 'قبل ميعاد المتابعة اللي الدكتور كتبه بيوم.', descEn: 'The day before the follow-up the doctor set.',
    audience: 'customer', since: 27, module: 'vet_clinic',
    vars: [V.store, { key: 'customer', ar: 'اسم صاحب الحيوان', en: 'Owner', sample: 'أحمد محمود' }, { key: 'pet', ar: 'اسم الحيوان', en: 'Pet', sample: 'لوسي' }, { key: 'note', ar: 'ملاحظة الدكتور', en: 'Doctor note', sample: 'فك الغرز' }],
    body: `*{{store}}*
{{customer}}، فكّرناك إن ميعاد متابعة {{pet}} بكرة {{note}} 🐾`,
  },
  {
    key: 'vet_pet_ready', ar: 'حيوانك جاهز', en: 'Your pet is ready',
    desc: 'لما تضغط «ابعت إنه جاهز» بعد الجرومينج أو الكشف.', descEn: 'When staff press «send ready» after grooming or a visit.',
    audience: 'customer', since: 27, module: 'vet_clinic', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم صاحب الحيوان', en: 'Owner', sample: 'أحمد محمود' }, { key: 'pet', ar: 'اسم الحيوان', en: 'Pet', sample: 'لوسي' }],
    body: `*{{store}}*
{{customer}}، {{pet}} جاهز وتقدر تيجي تستلمه 🐾`,
  },
  // ---------------------------------------------------------------- the perfume shop (M26)
  {
    key: 'perfume_ready', ar: 'تركيبتك جاهزة', en: 'Your mix is ready',
    desc: 'لما تركيبة طلبها العميل من التطبيق تتعمل.', descEn: 'When a mix the customer asked for in the app is made.',
    audience: 'customer', since: 26, module: 'perfume_bar',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'mix', ar: 'التركيبة', en: 'The mix', sample: 'سوفاج — 50 مل مركّز' }, { key: 'total', ar: 'السعر', en: 'Price', sample: '210.00' }, { key: 'code', ar: 'الرقم', en: 'Number', sample: 'P-00042' }],
    body: `*{{store}}*
{{customer}}، تركيبتك جاهزة ✨ ({{mix}})
تقدر تعدّي تستلمها.`,
  },
  // ---------------------------------------------------------------- the laundry (M24)
  {
    key: 'laundry_received', ar: 'استلمنا الهدوم', en: 'Laundry received',
    desc: 'لما القطع تتسجل في المغسلة: رقم التذكرة وعدد القطع والميعاد.', descEn: 'When the pieces are logged: ticket number, how many, when ready.',
    audience: 'customer', since: 24, module: 'laundry', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم التذكرة', en: 'Ticket', sample: 'L-00042' }, { key: 'pieces', ar: 'عدد القطع', en: 'Pieces', sample: '7' },
      { key: 'total', ar: 'الحساب', en: 'Total', sample: '245.00' }, { key: 'left', ar: 'الباقي', en: 'Left to pay', sample: '145.00' }, { key: 'due', ar: 'ميعاد الاستلام', en: 'Ready by', sample: 'الخميس 12 نوفمبر، 6:00 م' }],
    body: `*{{store}}*
أهلاً {{customer}} — استلمنا {{pieces}} قطعة، تذكرة رقم {{code}}.
هتكون جاهزة: {{due}}
الحساب: {{total}}`,
  },
  {
    key: 'laundry_ready', ar: 'الهدوم جاهزة', en: 'Laundry ready',
    desc: 'لما آخر قطعة في التذكرة تجهز.', descEn: 'When the last piece of the ticket is ready.',
    audience: 'customer', since: 24, module: 'laundry', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم التذكرة', en: 'Ticket', sample: 'L-00042' }, { key: 'pieces', ar: 'عدد القطع', en: 'Pieces', sample: '7' },
      { key: 'left', ar: 'الباقي', en: 'Left to pay', sample: '145.00' }],
    body: `*{{store}}*
{{customer}}، هدومك جاهزة ✅ ({{pieces}} قطعة — تذكرة {{code}})
تقدر تستلمها في أي وقت.`,
  },
  {
    key: 'laundry_reminder', ar: 'تذكير باستلام الهدوم', en: 'Collection reminder',
    desc: 'لو الهدوم جاهزة ومحدش استلمها بعد الأيام اللي محددها في الإعدادات — مرة واحدة.', descEn: 'If a ready ticket is not collected after the days set — once.',
    audience: 'customer', since: 24, module: 'laundry',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم التذكرة', en: 'Ticket', sample: 'L-00042' }, { key: 'pieces', ar: 'عدد القطع', en: 'Pieces', sample: '7' }],
    body: `*{{store}}*
{{customer}}، فكّرناك إن هدومك جاهزة ومستنياك ({{pieces}} قطعة — تذكرة {{code}}) 🌷`,
  },
  // ---------------------------------------------------------------- the workshop (M32)
  {
    key: 'job_quote', ar: 'عرض السعر', en: 'Quote',
    desc: 'لما تبعت عرض السعر للعميل بإيدك من صفحة الشغلانة: الإجمالي والعربون.', descEn: 'When you send the quote by hand from the job page: the total and the deposit.',
    audience: 'customer', since: 32, module: 'workshop', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الشغلانة', en: 'Job', sample: 'J-00042' }, { key: 'title', ar: 'الشغلانة', en: 'Job title', sample: 'شبابيك الدور التاني' },
      { key: 'total', ar: 'الإجمالي', en: 'Total', sample: '18,500.00' }, { key: 'deposit', ar: 'العربون', en: 'Deposit', sample: '9,250.00' }],
    body: `*{{store}}*
أهلاً {{customer}} — عرض سعر {{title}} (رقم {{code}}):
الإجمالي: {{total}}
العربون للبدء: {{deposit}}
لو موافق كلّمنا وهنبدأ على طول.`,
  },
  {
    key: 'job_payment', ar: 'استلام دفعة', en: 'Payment received',
    desc: 'لما تستلم عربون أو دفعة على الشغلانة: المبلغ والباقي.', descEn: 'When a deposit or a payment is taken on a job: the amount and what is left.',
    audience: 'customer', since: 32, module: 'workshop',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الشغلانة', en: 'Job', sample: 'J-00042' }, { key: 'amount', ar: 'المبلغ', en: 'Amount', sample: '9,250.00' }, { key: 'left', ar: 'الباقي', en: 'Left to pay', sample: '9,250.00' }],
    body: `*{{store}}*
{{customer}}، استلمنا {{amount}} على شغلانة {{code}} ✅
الباقي: {{left}}`,
  },
  {
    key: 'job_ready', ar: 'الشغلانة جاهزة', en: 'Job ready',
    desc: 'لما الشغلانة تعدّي آخر مرحلة.', descEn: 'When the job passes its last stage.',
    audience: 'customer', since: 32, module: 'workshop',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الشغلانة', en: 'Job', sample: 'J-00042' }, { key: 'title', ar: 'الشغلانة', en: 'Job title', sample: 'شبابيك الدور التاني' }, { key: 'left', ar: 'الباقي', en: 'Left to pay', sample: '9,250.00' }],
    body: `*{{store}}*
{{customer}}، {{title}} جاهزة ✅ (رقم {{code}})
هنتواصل معاك لميعاد التركيب أو التسليم. الباقي: {{left}}`,
  },
  {
    key: 'job_install', ar: 'ميعاد التركيب', en: 'Fitting appointment',
    desc: 'لما تحدد ميعاد التركيب أو التسليم.', descEn: 'When the fitting or delivery appointment is set.',
    audience: 'customer', since: 32, module: 'workshop',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الشغلانة', en: 'Job', sample: 'J-00042' }, { key: 'title', ar: 'الشغلانة', en: 'Job title', sample: 'شبابيك الدور التاني' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 10:00 ص' }],
    body: `*{{store}}*
{{customer}}، ميعاد تركيب {{title}}: {{when}} 🔧
لو الميعاد مش مناسب كلّمنا.`,
  },
  {
    key: 'job_balance', ar: 'تذكير بالباقي', en: 'Balance reminder',
    desc: 'تذكير بإيدك بالباقي على الشغلانة.', descEn: 'A reminder, sent by hand, of what is left on a job.',
    audience: 'customer', since: 32, module: 'workshop', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الشغلانة', en: 'Job', sample: 'J-00042' }, { key: 'title', ar: 'الشغلانة', en: 'Job title', sample: 'شبابيك الدور التاني' }, { key: 'left', ar: 'الباقي', en: 'Left to pay', sample: '9,250.00' }],
    body: `*{{store}}*
{{customer}}، فكّرناك إن الباقي على {{title}} (رقم {{code}}): {{left}} 🌷`,
  },
  // ---------------------------------------------------------------- the tailor (M33) and the print shop (M34)
  {
    key: 'job_fitting', ar: 'ميعاد البروفة', en: 'Fitting appointment',
    desc: 'لما تحدد ميعاد البروفة للعميل.', descEn: 'When the fitting appointment is set.',
    audience: 'customer', since: 33, module: 'tailoring',
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الطلبية', en: 'Order', sample: 'J-00042' }, { key: 'title', ar: 'الطلبية', en: 'Order title', sample: 'بدلة رجالي' }, { key: 'when', ar: 'الميعاد', en: 'When', sample: 'الخميس 12 نوفمبر، 6:00 م' }],
    body: `*{{store}}*
{{customer}}، ميعاد بروفة {{title}}: {{when}} ✂️
لو الميعاد مش مناسب كلّمنا.`,
  },
  {
    key: 'press_proof', ar: 'البروفة جاهزة للمراجعة', en: 'Proof ready',
    desc: 'لما تبعت البروفة للعميل: رابط يفتحه من تطبيقه يشوف التصميم ويوافق أو يطلب تعديل.', descEn: 'When a proof is sent: a link to see the design in the customer app and approve it or ask for changes.',
    audience: 'customer', since: 34, module: 'print_shop', manual: true,
    vars: [V.store, { key: 'customer', ar: 'اسم العميل', en: 'Customer', sample: 'أحمد محمود' }, { key: 'code', ar: 'رقم الطلب', en: 'Order', sample: 'J-00042' }, { key: 'title', ar: 'الطلب', en: 'Order title', sample: 'لافتة المحل' }, { key: 'link', ar: 'الرابط', en: 'Link', sample: 'https://…' }],
    body: `*{{store}}*
{{customer}}، بروفة {{title}} (رقم {{code}}) جاهزة للمراجعة 👀
افتح الرابط وقول لنا «موافق» أو إيه اللي عايز يتعدّل:
{{link}}`,
  },
  // ---------------------------------------------------------------- the tutoring centre (M35)
  {
    key: 'tutor_absent', ar: 'غياب طالب', en: 'Student absent',
    desc: 'لولي الأمر لما الطالب يغيب عن حصة مجموعته (من زرار «ابعت الغياب»).', descEn: 'To the parent when a student misses their group\'s lesson (from «send absences»).',
    audience: 'customer', since: 35, module: 'tutoring', manual: true,
    vars: [V.store, { key: 'student', ar: 'اسم الطالب', en: 'Student', sample: 'يوسف أحمد' }, { key: 'group', ar: 'المجموعة', en: 'Group', sample: 'فيزياء تالتة ثانوي' }, { key: 'date', ar: 'اليوم', en: 'Day', sample: '2026-11-09' }],
    body: `*{{store}}*
نحيطكم علمًا إن {{student}} غاب النهارده عن حصة {{group}} ({{date}}).
لو فيه ظرف، يا ريت تبلّغونا.`,
  },
  {
    key: 'tutor_grade', ar: 'درجة امتحان', en: 'Test mark',
    desc: 'لولي الأمر لما تتسجل درجة امتحان للطالب.', descEn: 'To the parent when a test mark is recorded.',
    audience: 'customer', since: 35, module: 'tutoring', manual: true,
    vars: [V.store, { key: 'student', ar: 'اسم الطالب', en: 'Student', sample: 'يوسف أحمد' }, { key: 'group', ar: 'المجموعة', en: 'Group', sample: 'فيزياء تالتة ثانوي' }, { key: 'test', ar: 'الامتحان', en: 'Test', sample: 'امتحان الشهر' }, { key: 'score', ar: 'الدرجة', en: 'Mark', sample: '18 / 20' }],
    body: `*{{store}}*
درجة {{student}} في {{test}} ({{group}}): *{{score}}*`,
  },
];

export const EVENT_KEYS = EVENTS.map((e) => e.key);
const BY_KEY = new Map(EVENTS.map((e) => [e.key, e]));
export function eventDef(key: string): EventDef | undefined { return BY_KEY.get(key); }
/** Events aimed at the store's own people rather than at a customer. */
export const OWNER_EVENTS = EVENTS.filter((e) => e.audience === 'owner').map((e) => e.key);
