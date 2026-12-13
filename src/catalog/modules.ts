/**
 * Feature modules a store can switch on or off without code changes.
 * `since` is the roadmap milestone that ships the module (docs/ROADMAP.md). A module whose milestone
 * has not shipped yet can still be enabled — the choice is stored and takes effect when it ships —
 * but the UI labels it honestly as "under construction" and nothing pretends it works.
 */
export const BUILT_MILESTONE = 38;

export type ModuleDef = { key: string; ar: string; en: string; desc: string; group: string; since: number; core?: boolean; requires?: string[] };

export const MODULE_GROUPS: { key: string; ar: string; en: string }[] = [
  { key: 'sell', ar: 'البيع', en: 'Selling' },
  { key: 'stock', ar: 'المنتجات والمخزون', en: 'Products & stock' },
  { key: 'customers', ar: 'العملاء والولاء', en: 'Customers & loyalty' },
  { key: 'orders', ar: 'الطلبات والتوصيل', en: 'Orders & delivery' },
  { key: 'food', ar: 'المطاعم والحلواني والإنتاج', en: 'Restaurants, sweets & production' },
  { key: 'sports', ar: 'الصالات الرياضية والأكاديميات', en: 'Sports, gyms & academies' },
  { key: 'education', ar: 'الحضانات والتعليم', en: 'Nurseries & education' },
  { key: 'bookings', ar: 'القاعات والتأجير', en: 'Halls & rental' },
  { key: 'services', ar: 'الخدمات والمواعيد والصيانة', en: 'Services, bookings & repairs' },
  { key: 'supply', ar: 'الموردون والمشتريات', en: 'Suppliers & purchasing' },
  { key: 'comms', ar: 'الواتساب والتواصل', en: 'WhatsApp & messaging' },
  { key: 'org', ar: 'المؤسسة والتحكم', en: 'Organisation & control' },
  { key: 'intel', ar: 'الذكاء والتحليلات', en: 'Intelligence & analytics' },
];

export const MODULES: ModuleDef[] = [
  // selling
  { key: 'pos', ar: 'نقطة البيع (الكاشير)', en: 'Point of sale', desc: 'بيع سريع بالباركود والبحث واللمس، مرتجعات، تعليق فواتير، إيصال رقمي.', group: 'sell', since: 4 },
  { key: 'cash_register', ar: 'الخزنة والورديات', en: 'Cash register & shifts', desc: 'رصيد افتتاحي، إيداع وسحب ومصروفات، تقفيل الوردية وفرق الخزنة.', group: 'sell', since: 4, requires: ['pos'] },
  { key: 'promotions', ar: 'العروض والكوبونات', en: 'Promotions & coupons', desc: 'خصم نسبة أو مبلغ، اشترِ واحصل، باقات، عروض بالوقت أو اليوم أو الفرع أو المستوى، وكوبونات بميعاد وحد.', group: 'sell', since: 7 },
  { key: 'credit_accounts', ar: 'البيع الآجل (دفتر الشُكك)', en: 'Customer credit book', desc: 'حساب آجل لكل عميل بحد ائتماني وتذكير بالسداد على واتساب ولينك دفع.', group: 'sell', since: 4, requires: ['crm'] },
  { key: 'installments', ar: 'التقسيط', en: 'Installments', desc: 'خطة أقساط بجدول شهور وتذكير قبل كل قسط، والدين نفسه على دفتر الآجل مش دفتر تاني.', group: 'sell', since: 9, requires: ['crm', 'credit_accounts'] },
  { key: 'e_invoice', ar: 'الفاتورة والإيصال الإلكتروني (ETA)', en: 'ETA e-invoice & e-receipt', desc: 'إرسال الفواتير والإيصالات لمنظومة مصلحة الضرائب المصرية.', group: 'sell', since: 14 },
  { key: 'customer_display', ar: 'شاشة العميل والأجهزة', en: 'Customer display & hardware', desc: 'شاشة للعميل عند الكاشير، طابعات حرارية، درج نقود، أجهزة Sunmi، الموبايل كسكانر.', group: 'sell', since: 4, requires: ['pos'] },
  { key: 'offline_pos', ar: 'الكاشير بدون إنترنت', en: 'Offline POS', desc: 'البيع يستمر وقت انقطاع الإنترنت ويتزامن بدون تكرار لما يرجع.', group: 'sell', since: 10, requires: ['pos'] },
  { key: 'kiosk', ar: 'كشك الخدمة الذاتية وفاحص الأسعار', en: 'Self-service kiosk & price checker', desc: 'شاشة يطلب منها العميل أو يعرف السعر بنفسه.', group: 'sell', since: 15 },
  // products & stock
  { key: 'catalog', ar: 'المنتجات والخدمات', en: 'Products & services', desc: 'المنتجات والتصنيفات والماركات والوحدات والأسعار والصور المشتركة.', group: 'stock', since: 2, core: true },
  { key: 'services', ar: 'بيع الخدمات', en: 'Service items', desc: 'خدمات بمدة وسعر وتكلفة وعمولة (قص شعر، صيانة، تركيب…).', group: 'stock', since: 2 },
  { key: 'variants', ar: 'المقاسات والألوان', en: 'Variants', desc: 'منتج واحد بمقاسات وألوان لكل واحد باركود ومخزون.', group: 'stock', since: 2 },
  { key: 'weights', ar: 'البيع بالوزن وباركود الميزان', en: 'Weighed items & scale barcodes', desc: 'كجم وجرام، قراءة الوزن والسعر من ملصق الميزان.', group: 'stock', since: 2 },
  { key: 'labels', ar: 'ملصقات الباركود ولافتات الأسعار', en: 'Barcode labels & shelf tags', desc: 'طباعة ملصقات الباركود، وأي تغيير في السعر يطلّع اللافتة الجديدة.', group: 'stock', since: 2 },
  { key: 'inventory', ar: 'المخزون', en: 'Inventory', desc: 'دفتر حركة لكل صنف، تسويات، تالف، محجوز، جرد، نواقص وراكد.', group: 'stock', since: 3 },
  { key: 'warehouses', ar: 'المخازن والتحويلات', en: 'Warehouses & transfers', desc: 'مخازن مركزية وتحويل بين الفروع بمتابعة كاملة.', group: 'stock', since: 3, requires: ['inventory'] },
  { key: 'batches_expiry', ar: 'التشغيلات والصلاحية', en: 'Batches & expiry', desc: 'رقم التشغيلة وتاريخ الإنتاج والانتهاء، صرف الأقرب انتهاءً، تنبيهات وعروض قرب الانتهاء.', group: 'stock', since: 3, requires: ['inventory'] },
  { key: 'serials', ar: 'السيريال وIMEI', en: 'Serial numbers & IMEI', desc: 'تتبع كل قطعة برقمها التسلسلي أو IMEI من الشراء للبيع للضمان.', group: 'stock', since: 3, requires: ['inventory'] },
  // customers
  { key: 'crm', ar: 'العملاء وملف العميل', en: 'Customers & Customer 360', desc: 'بيانات العميل ومشترياته ومدفوعاته وخط زمني بكل تعاملاته.', group: 'customers', since: 4 },
  { key: 'loyalty', ar: 'نقاط الولاء والمستويات', en: 'Loyalty points & tiers', desc: 'نقاط على المشتريات ومستويات بأسماء وقواعد تحددها أنت.', group: 'customers', since: 7, requires: ['crm'] },
  { key: 'rewards', ar: 'المكافآت والمفاجآت', en: 'Rewards & surprises', desc: 'هدايا وخصومات وكوبونات لكل العملاء أو شريحة أو عميل محدد.', group: 'customers', since: 7, requires: ['crm'] },
  { key: 'referrals', ar: 'برنامج الإحالة', en: 'Referral program', desc: 'كود دعوة لكل عميل، ومكافأة للطرفين بعد أول شراء، مع منع التلاعب.', group: 'customers', since: 7, requires: ['crm'] },
  { key: 'reviews', ar: 'تقييم المحل والمنتجات', en: 'Ratings & reviews', desc: 'تقييم من 1 لـ 5 للمحل والطلب والمنتج والتوصيل، مع مراجعة قبل النشر.', group: 'customers', since: 7, requires: ['crm'] },
  { key: 'customer_requests', ar: 'طلبات واقتراحات العملاء', en: 'Customer request centre', desc: 'اقتراحات وشكاوى وطلب منتجات، بحالات ورد من المحل.', group: 'customers', since: 7, requires: ['crm'] },
  { key: 'back_in_stock', ar: 'بلّغني لما يرجع', en: 'Back-in-stock alerts', desc: 'العميل يطلب إشعار لما منتج ناقص يتوفر، فتوصله رسالة.', group: 'customers', since: 7, requires: ['crm', 'inventory'] },
  // orders
  { key: 'online_store', ar: 'الطلب أونلاين وتطبيق العميل', en: 'Online ordering & customer app', desc: 'تطبيق للعميل بهوية محلك: تصفح وسلة وطلب وتتبع. الدخول بكود واتساب، فمحتاج الواتساب مربوط.', group: 'orders', since: 6, requires: ['crm', 'whatsapp'] },
  { key: 'pickup', ar: 'الاستلام من الفرع', en: 'Click & collect', desc: 'العميل يطلب ويستلم من الفرع بكود استلام، وزر «أنا وصلت».', group: 'orders', since: 6, requires: ['online_store'] },
  { key: 'delivery', ar: 'التوصيل والمناديب', en: 'Delivery & drivers', desc: 'مناطق ورسوم وحد أدنى، توزيع على المناديب، تطبيق المندوب، إثبات التسليم، عهدة الكاش.', group: 'orders', since: 6, requires: ['online_store'] },
  { key: 'recurring_orders', ar: 'الطلبات المتكررة', en: 'Recurring orders', desc: 'سلة تتكرر أسبوعيًا: رسالة في ميعادها بلينك العميل يأكد منه بضغطة، والأسعار بتتحسب يوم التأكيد.', group: 'orders', since: 9, requires: ['online_store', 'whatsapp'] },
  { key: 'orchestration', ar: 'توجيه الطلبات بين الفروع', en: 'Order orchestration', desc: 'كل الطلبات في محرك واحد يختار أنسب فرع أو مخزن للتجهيز.', group: 'orders', since: 11, requires: ['inventory'] },
  { key: 'endless_aisle', ar: 'الرف اللانهائي (Endless Aisle)', en: 'Endless aisle', desc: 'لو الصنف مش موجود في الفرع، الموظف يحجزه أو يحوّله أو يوصّله من فرع تاني.', group: 'orders', since: 11, requires: ['inventory'] },
  { key: 'mall_mode', ar: 'وضع المول', en: 'Mall mode', desc: 'سلة واحدة من أكثر من محل وتوصيل واحد.', group: 'orders', since: 16, requires: ['online_store'] },
  { key: 'modifiers', ar: 'الإضافات والاختيارات', en: 'Menu choices & extras', desc: 'الصنف ليه اختيارات بسعرها: الحجم، الصوص، «من غير بصل»، إضافات — في الكاشير والتطبيق والترابيزة.', group: 'food', since: 18 },
  { key: 'restaurant', ar: 'الصالة والترابيزات', en: 'Tables & dine-in', desc: 'ترابيزات في أماكن، حساب لكل ترابيزة بيكبر على دفعات، ودفع كامل أو تقسيم الحساب، وخدمة صالة.', group: 'food', since: 18, requires: ['pos'] },
  { key: 'kitchen', ar: 'شاشة المطبخ', en: 'Kitchen display', desc: 'كل طلب من الترابيزة أو التيك أواي أو الأونلاين بيبقى تذكرة على محطة المطبخ اللي بتعمله.', group: 'food', since: 18 },
  { key: 'recipes', ar: 'الوصفات وتكلفة الطبق', en: 'Recipes & plate cost', desc: 'الطبق بيخصم خاماته من المخزن وقت البيع، وتعرف تكلفة كل طبق ونسبة الخامات.', group: 'food', since: 18, requires: ['inventory'] },
  { key: 'custom_orders', ar: 'الطلبيات الخاصة (تورت ومناسبات)', en: 'Special orders (cakes & events)', desc: 'طلبية بميعاد تسليم وتفاصيل (الكتابة، عدد الأفراد، صورة) وعربون في الدرج، وتذكير واتساب قبلها بيوم.', group: 'food', since: 19, requires: ['online_store'] },
  { key: 'production', ar: 'الإنتاج اليومي والهالك', en: 'Daily production & waste', desc: 'اقتراح كميات الإنتاج من المبيعات والطلبيات، تسجيل الإنتاج بيخصم الخامات ويدخّل الصواني بتكلفتها وصلاحيتها، والهالك آخر اليوم بضغطة.', group: 'food', since: 19, requires: ['inventory', 'recipes'] },
  { key: 'bakery_supply', ar: 'التوريد اليومي للمحلات والكافيهات', en: 'Daily supply to cafés & shops', desc: 'كل محل أو كافيه بكمياته الثابتة لكل يوم في الأسبوع، كشف توريد كل صبح مقسّم على الخطوط، فاتورة آجل على حسابه وقت التسليم، مرتجع البايت تاني يوم، وكشف حساب شهري. والكميات بتدخل خطة الخَبز لوحدها.', group: 'food', since: 25, requires: ['crm', 'pos', 'credit_accounts'] },
  { key: 'auto_parts', ar: 'قطع الغيار: العربيات والتوافق والبدايل', en: 'Auto parts: cars, fitment & alternatives', desc: 'دوّر على القطعة بالعربية (ماركة وموديل وسنة) أو برقمها الأصلي أو أي رقم بديل، وشوف بدايلها (أصلي وتايواني وصيني) بالسعر والرصيد. عربيات العملاء بلوحاتها وتاريخ كل عربية، سعر الميكانيكي وحسابه، والقطعة المش موجودة تتطلب وتوصل للعميل واتساب.', group: 'sell', since: 29, requires: ['pos', 'inventory', 'crm'] },
  { key: 'bookshop', ar: 'المكتبة: القوايم والتصوير والكتب الخارجية', en: 'Bookshop: school lists, copies & outside books', desc: 'قوايم المدارس بالصف: تتباع بضغطة وتتطلب من التطبيق وتتجهز وحاجتها تتحجز على الرف، وكام شنطة تقدر تجهز. عداد التصوير بالوش واللون والتجليد والورق من المخزون. حجز الكتب الخارجية قبل ما تنزل، ولما توصل بتتوزع على اللي حاجزين بالترتيب.', group: 'sell', since: 28, requires: ['pos', 'inventory', 'crm'] },
  { key: 'vet_clinic', ar: 'العيادة البيطرية', en: 'Vet clinic', desc: 'ملف لكل حيوان بصاحبه، دور اليوم، الكشف بالوزن والحرارة والتشخيص والروشتة، الأدوية والتطعيمات بتتخصم من المخزون، كارنيه تطعيمات بمواعيد وتذكير واتساب، استضافة بالليلة، وتطبيق لصاحب الحيوان.', group: 'sell', since: 27, requires: ['pos', 'inventory', 'crm'] },
  { key: 'perfume_bar', ar: 'تركيب العطور', en: 'Perfume mixing bar', desc: 'تركيبة بضغطة: الريحة والحجم والتركيز، والسعر من جدولك. الزيت والكحول والمثبت والإزازة بيتخصموا من المخزون بالملّي والقطعة، والتكلفة على الفاتورة. تركيبات كل عميل محفوظة «زي آخر مرة»، تعبئة بخصم، وطلب تركيبة من التطبيق.', group: 'sell', since: 26, requires: ['pos', 'inventory', 'crm'] },
  // 2026-11-08: eight more trades (M35)
  { key: 'butchery', ar: 'الجزارة: التشفية وأسعار اليوم والهالك', en: 'Butchery: breakdown, daily prices & waste', desc: 'تشفية الذبيحة أو الفراخ أو السمك لقطعيات بالوزن، وتكلفة كيلو كل قطعية بتتحسب لوحدها من سعر الشراء، أسعار النهارده تتعدل في دقيقة وشاشة أسعار للمحل، التنضيف والتتبيل على الكيلو، والهالك آخر اليوم بضغطة.', group: 'sell', since: 35, requires: ['pos', 'inventory', 'weights'] },
  { key: 'contractors', ar: 'المقاولين والمواقع وعروض الأسعار والنقلات', en: 'Contractors, sites, quotes & site delivery', desc: 'حساب كل مقاول أو نجار بالآجل وبمواقعه، عرض سعر بيتطبع ويتبعت ويتحول فاتورة بضغطة، البيع بالطن والشكارة والمتر والكرتونة، ونقلات للموقع بالعربية والسواق.', group: 'customers', since: 35, requires: ['pos', 'inventory', 'crm', 'credit_accounts'] },
  { key: 'timber', ar: 'الأخشاب: التكعيب والتقطيع', en: 'Timber: volume calculator & cutting lists', desc: 'الخشب بالمتر المكعب من الطول والعرض والتخانة والعدد، الألواح باللوح، وقايمة تقطيع على المقاس بتتحسب خدمة وبتتطبع للورشة.', group: 'sell', since: 35, requires: ['contractors'] },
  { key: 'optics', ar: 'النظارات: المقاس والمعمل والاستلام', en: 'Optics: prescriptions, lab & pickup', desc: 'مقاس النظر لكل شخص بتاريخ كل كشف، طلب نظارة بإطار وعدسات، المعمل بمراحل، عربون، وميعاد الاستلام ورسالة «نظارتك جاهزة».', group: 'services', since: 35, requires: ['workshop', 'crm'] },
  { key: 'florist', ar: 'الورد: التوصيلات والكروت والمناسبات', en: 'Florist: deliveries, cards & occasions', desc: 'طلب ورد بميعاد توصيل وكارت رسالة، لوحة توصيلات اليوم، كارت بيتطبع، ومناسبات العملاء بتذكير قبلها.', group: 'orders', since: 35, requires: ['pos', 'inventory', 'crm', 'recipes'] },
  // a pharmacy and a top-up shop (M36)
  { key: 'pharmacy', ar: 'الصيدلية: المادة الفعالة والبدائل والروشتات', en: 'Pharmacy: ingredients, alternatives & prescriptions', desc: 'كل دوا بمادته الفعالة وتركيزه وشكله، البحث في الكاشير بالمادة، البدائل المتوفرة بضغطة، روشتة بصورتها، صرف شهري للمزمن بتذكير، نواقص بتبلّغ العميل، ودفتر الأدوية المراقبة.', group: 'services', since: 36, requires: ['pos', 'inventory', 'crm', 'batches_expiry'] },
  { key: 'wallets', ar: 'المحافظ والشحن', en: 'Wallets & top-up', desc: 'رصيد كل محفظة (فودافون كاش، اتصالات، أورنج، وي، انستا باي، فوري)، كل عملية بعمولتها، رسايل التحويل بتتسجل لوحدها من موبايل المحل، وتقفيل آخر اليوم يطابق الدرج والمحافظ.', group: 'sell', since: 36, requires: ['pos'] },
  // sports
  { key: 'sports_club', ar: 'الأعضاء والاستقبال', en: 'Members & front desk', desc: 'اشتراكات بالمدة أو بالحصص لرياضة أو أكتر، كارت عضو على الموبايل بباركود، دخول من الباب يرفض المنتهي، تجميد، ومستويات وأحزمة لكل لاعب.', group: 'sports', since: 20, requires: ['crm', 'memberships', 'pos'] },
  { key: 'facility_booking', ar: 'حجز الملاعب', en: 'Pitch & court booking', desc: 'ملاعب بسعر نهاري وليلي للساعة، لوحة اليوم بالمواعيد، عربون اختياري، حجز من تطبيق العميل وتأكيد وتذكير على واتساب.', group: 'sports', since: 20, requires: ['crm'] },
  { key: 'classes', ar: 'الحصص والأكاديميات', en: 'Classes & academies', desc: 'جدول حصص أسبوعي بمدرب وسعة، حجز بالاشتراك، أكاديميات أطفال بمجموعات ثابتة وولي أمر، حضور وغياب، وحساب المدربين.', group: 'sports', since: 20, requires: ['sports_club'] },
  // nurseries
  { key: 'nursery', ar: 'الحضانة: الأطفال والبوابة واليوم', en: 'Nursery: children, gate & day book', desc: 'ملف لكل طفل بالحساسية والأدوية، فصول بسعة ونسبة مدرّسات، بوابة دخول وخروج بالكارت مابتسلّمش الطفل غير لحد في قائمته، يوم الطفل بالأكل والنوم والصور، حوادث وأدوية بموافقة ولي الأمر، وتطبيق لولي الأمر.', group: 'education', since: 21, requires: ['crm'] },
  { key: 'nursery_fees', ar: 'مصروفات الحضانة', en: 'Nursery fees', desc: 'مطالبة شهرية لكل طفل بالمصروفات والباص والأنشطة، خصم إخوات، غرامة تأخير الاستلام، تحصيل جزئي أو كامل من الخزنة، وتذكير بالمتأخر على واتساب.', group: 'education', since: 21, requires: ['nursery', 'pos'] },
  { key: 'nursery_bus', ar: 'باص الحضانة', en: 'Nursery bus', desc: 'خطوط بمحطات ومواعيد، مين بيركب منين الصبح والضهر، ومشرفة الباص بتعدّي المحطات من موبايلها ورسالة «الباص قرّب» بتوصل لكل بيت.', group: 'education', since: 21, requires: ['nursery'] },
  { key: 'tutoring', ar: 'سنتر الدروس', en: 'Tutoring centre', desc: 'مجموعات بالمادة والمدرس والصف ومواعيدها، حضور بكارنيه الطالب، اشتراك شهري بيتحصّل، نسبة المدرس، ورسالة لولي الأمر بالغياب والدرجات.', group: 'education', since: 35, requires: ['pos', 'crm'] },
  // halls and rental
  { key: 'events_hall', ar: 'قاعة المناسبات', en: 'Events hall', desc: 'تقويم القاعات بالفترات، حجز مبدئي بيتفك لوحده، باقات وإضافات بالسعر، عربون ودفعات، عقد للطباعة، وتذكير على واتساب.', group: 'bookings', since: 22, requires: ['crm', 'pos'] },
  { key: 'rental', ar: 'التأجير', en: 'Rental', desc: 'فساتين وبدل ومعدات: كل قطعة بكودها ومقاسها، الحجز مايتكررش على نفس الأيام، تسليم بتأمين، ورجوع بيحسب التأخير والتلف.', group: 'bookings', since: 23, requires: ['crm', 'pos'] },
  { key: 'stays', ar: 'الشقق المفروشة والفندق', en: 'Furnished stays & small hotel', desc: 'حجز بالليلة على تقويم الوحدات، دخول وخروج، سجل النزلاء ببطاقاتهم، وحالة التنضيف لكل وحدة بين ضيف والتاني.', group: 'bookings', since: 35, requires: ['rental'] },
  // the workshop: a job made to order (M32)
  { key: 'workshop', ar: 'الورشة والشغل بالطلب', en: 'Workshop & made-to-order jobs', desc: 'معاينة ومقاس وعرض سعر بالمتر أو القطعة، عربون محجوز، مراحل تنفيذ لكل حرفة بصور، تركيب أو تسليم بفاتورة واحدة، وأجور الصنايعية بالشغلانة. لورش الألوميتال والحدادة والنجارة وأي ورشة.', group: 'services', since: 32, requires: ['crm', 'pos'] },
  // the tailor and the print shop: two products on the workshop's job engine (M33, M34)
  { key: 'tailoring', ar: 'الترزي والتفصيل', en: 'Tailoring', desc: 'ملف مقاسات لكل عميل وأشخاصه بتاريخ كل مرة، كارت المقاس، طلبية بعدة قطع وقماش من العميل أو من المحل، بروفة بميعاد، مراحل التفصيل، وأجور الخياطين بالقطعة.', group: 'services', since: 33, requires: ['workshop'] },
  { key: 'print_shop', ar: 'المطبعة والدعاية', en: 'Print shop & signage', desc: 'عرض سعر بالمقاس وشرائح الكمية، بروفة بتتبعت للعميل ويوافق عليها من تطبيقه، وماتطبعش من غير موافقة، مراحل الطباعة والتشطيب، وتركيب اللافتات.', group: 'services', since: 34, requires: ['workshop'] },
  // the laundry
  { key: 'laundry', ar: 'المغسلة والدراي كلين', en: 'Laundry & dry cleaning', desc: 'استلام القطع بتيكت لكل قطعة وعيوبها، شغل بالمراحل (غسيل، كوي، جاهز) بالمسح، تسليم بفاتورة واحدة، مستعجل، استلام وتوصيل من البيت، اشتراكات بالقطعة، وتذكير على واتساب.', group: 'services', since: 24, requires: ['crm', 'pos'] },
  // services
  { key: 'appointments', ar: 'المواعيد والحجوزات', en: 'Appointments', desc: 'حجز بخدمة وموظف ووقت، الأوقات المتاحة بتتحسب من مواعيد العمل والإجازات، عربون وتذكير وحجز من تطبيق العميل.', group: 'services', since: 9, requires: ['services'] },
  { key: 'queue', ar: 'دور الانتظار', en: 'Walk-in queue', desc: 'أرقام بتبدأ من أول كل يوم، ترتيب مايتغيّرش، ورسالة «دورك قرّب» مرة واحدة.', group: 'services', since: 9, requires: ['appointments'] },
  { key: 'memberships', ar: 'الاشتراكات والباقات', en: 'Memberships & packages', desc: 'باقات بجلسات أو برصيد، بتتخصم جلسة جلسة في دفتر مايتعدلش، والمتبقي دايمًا مفهوم.', group: 'services', since: 9, requires: ['crm'] },
  { key: 'repairs', ar: 'الصيانة', en: 'Repairs', desc: 'تذكرة بالجهاز والـIMEI، تشخيص وسعر العميل يوافق عليه، قطع بتخرج من المخزن وقت التسليم، وضمان.', group: 'services', since: 9, requires: ['crm'] },
  { key: 'warranty', ar: 'الضمان', en: 'Warranty', desc: 'ضمان رقمي لكل جهاز وتنبيه قبل انتهائه.', group: 'services', since: 9 },
  { key: 'used_goods', ar: 'المستعمل (حسابات لوحدها)', en: 'Used goods (separate books)', desc: 'شراء وبيع الأجهزة المستعملة كنشاط لوحده: فاتورة شراء لكذا جهاز، فحص وتكاليف وربح كل جهاز، فاتورة بيع بترقيم لوحدها، خزنة وحسابات بائعين وعملاء منفصلة عن المحل.', group: 'services', since: 37 },
  { key: 'trade_in', ar: 'شراء المستعمل', en: 'Trade-in', desc: 'تقييم بفحص وIMEI، والجهاز بيدخل المخزن برقمه، والدفع كاش من الدرج أو رصيد على حساب العميل.', group: 'services', since: 9, requires: ['inventory'] },
  { key: 'gaming', ar: 'صالة البلايستيشن', en: 'Gaming lounge', desc: 'عداد بالساعة لكل جهاز بسعر الفردي والزوجي والمالتي، تغيير وسط الوقت، حجز جهاز، والطلبات على حساب الجهاز لحد ما يقفل.', group: 'services', since: 35, requires: ['pos', 'inventory'] },
  // supply
  { key: 'suppliers', ar: 'الموردون', en: 'Suppliers', desc: 'بيانات الموردين ومناديبهم، أصنافهم بأكوادهم وأسعارهم، ودفتر حساب لكل مورد بالسداد والمرتجع.', group: 'supply', since: 8 },
  { key: 'purchasing', ar: 'طلبات الشراء على واتساب', en: 'Purchase requests via WhatsApp', desc: 'طلب مفصل للمورد يوصله واتساب، وبوابة برابط آمن يرد منها بحالة لكل صنف، والاستلام بيدخل المخزن ويتحسب على حساب المورد.', group: 'supply', since: 8, requires: ['suppliers', 'inventory'] },
  { key: 'representatives', ar: 'مناديب المبيعات', en: 'Field representatives', desc: 'مندوب بياخد أوردرات من المحلات في الشارع، بخط سير وزيارات وتحصيل على دفتر الآجل.', group: 'supply', since: 8, requires: ['crm', 'online_store'] },
  { key: 'wholesale', ar: 'الجملة وقوائم الأسعار', en: 'Wholesale price lists', desc: 'قوائم أسعار بكميات (من 10 فوق بسعر تاني)، وكل عميل على القائمة بتاعته في الكاشير وأونلاين.', group: 'supply', since: 8, requires: ['crm'] },
  // comms
  { key: 'whatsapp', ar: 'الواتساب', en: 'WhatsApp', desc: 'ربط رقم المحل، قوالب رسائل لكل حدث، إيصالات وتنبيهات ومتابعة العميل.', group: 'comms', since: 5 },
  { key: 'owner_daily_report', ar: 'تقرير آخر اليوم للمالك', en: 'Owner daily report', desc: 'المبيعات والربح وفرق الخزنة والنواقص على واتساب كل يوم.', group: 'comms', since: 5, requires: ['whatsapp'] },
  { key: 'chat_ordering', ar: 'الطلب بالشات', en: 'Chat ordering', desc: 'العميل يكتب طلبه على واتساب فيتحول لسلة جاهزة يأكدها بضغطة.', group: 'comms', since: 17, requires: ['whatsapp', 'online_store'] },
  // organisation
  { key: 'hr', ar: 'الموظفين والحضور', en: 'Staff & attendance', desc: 'كل موظف برقم سري: إثبات حضور من شاشة المحل بصورة، أو من موبايله وهو في المحل. التأخير، السلف من الدرج بالأقساط، والإجازات برصيدها.', group: 'org', since: 38 },
  { key: 'multi_branch', ar: 'الفروع المتعددة', en: 'Multiple branches', desc: 'أكثر من فرع بموظفين وخزنة ومخزون وتقارير لكل فرع.', group: 'org', since: 1 },
  { key: 'approvals', ar: 'الموافقات', en: 'Approvals', desc: 'خصم كبير أو مرتجع أو تسوية تحتاج موافقة مدير، مع تسجيل كامل.', group: 'org', since: 4 },
  { key: 'online_payments', ar: 'الدفع الإلكتروني', en: 'Online payments', desc: 'العميل يدفع الطلب أو العربون أو القسط قبل ما يوصل — بتحويل بيتأكد، أو ببوابة دفع.', group: 'orders', since: 13, requires: ['online_store'] },
  { key: 'api_access', ar: 'الربط البرمجي (API)', en: 'API access', desc: 'مفاتيح API وwebhooks للربط مع أنظمة أخرى.', group: 'org', since: 12 },
  // intelligence
  { key: 'analytics', ar: 'التحليلات', en: 'Analytics', desc: 'الإيراد والربح ومتوسط الفاتورة وأداء الفروع والموظفين.', group: 'intel', since: 11 },
  { key: 'smart_alerts', ar: 'التنبيهات الذكية', en: 'Smart alerts', desc: 'تنبيه قبل نفاد الصنف، فرق خزنة، طلبات متأخرة، مورد لم يرد.', group: 'intel', since: 11 },
  { key: 'automation', ar: 'الأتمتة (لو حصل كذا اعمل كذا)', en: 'Automation rules', desc: 'قواعد تلقائية: عميل غاب 60 يوم ← عرض، اشتراك قرب يخلص ← تذكير.', group: 'intel', since: 11 },
  { key: 'auto_purchase', ar: 'طلب الشراء التلقائي', en: 'Auto purchasing', desc: 'توقع النفاد وتجهيز طلب للمورد تبعته بضغطة.', group: 'intel', since: 11, requires: ['inventory', 'purchasing'] },
  { key: 'cashier_risk', ar: 'مؤشر مخاطر الكاشير', en: 'Cashier risk score', desc: 'تنبيه على المرتجعات والحذف والخصومات وفتح الدرج غير الطبيعي.', group: 'intel', since: 11, requires: ['pos'] },
  { key: 'ai', ar: 'المساعد الذكي', en: 'AI copilot', desc: 'اسأل عن مبيعاتك ومخزونك بالعربي، في حدود صلاحياتك فقط.', group: 'intel', since: 15 },
  { key: 'photo_entry', ar: 'صوّر وخلّص', en: 'Photo to product / invoice', desc: 'صورة المنتج تقترح اسمه وتصنيفه، وصورة فاتورة المورد تتحول لفاتورة مشتريات.', group: 'intel', since: 99 },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);
export const moduleByKey = (k: string) => MODULES.find((m) => m.key === k);
export const isBuilt = (m: ModuleDef) => m.since <= BUILT_MILESTONE;
export const CORE_MODULES = MODULES.filter((m) => m.core).map((m) => m.key);

/** Adds every module a selection depends on (transitively) and the core modules. */
export function withDependencies(keys: string[]): string[] {
  const out = new Set<string>([...CORE_MODULES]);
  const visit = (k: string) => {
    if (out.has(k) && !CORE_MODULES.includes(k)) return;
    const m = moduleByKey(k);
    if (!m) return;
    out.add(k);
    (m.requires || []).forEach(visit);
  };
  keys.forEach(visit);
  return MODULE_KEYS.filter((k) => out.has(k));
}
/** Modules that stop working if `key` is turned off. */
export function dependentsOf(key: string, enabled: string[]): string[] {
  return MODULES.filter((m) => enabled.includes(m.key) && (m.requires || []).includes(key)).map((m) => m.key);
}
