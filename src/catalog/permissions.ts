/**
 * Every permission that exists in Retail OS. Roles store subsets of these keys.
 * Server routes check them with need(); the UI only hides what the server would refuse anyway.
 */
export const PERMISSION_GROUPS = [
  { key: 'settings', ar: 'الإعدادات والهوية', en: 'Settings & branding', perms: [
    ['settings.view', 'عرض الإعدادات', 'View store settings'],
    ['settings.manage', 'تعديل البيانات والهوية والضرائب', 'Edit store profile, branding and tax'],
    ['modules.manage', 'تفعيل وإيقاف خصائص النظام', 'Turn features on and off'],
  ] },
  { key: 'branches', ar: 'الفروع والمخازن', en: 'Branches & warehouses', perms: [
    ['branch.view', 'عرض الفروع والمخازن', 'View branches and warehouses'],
    ['branch.manage', 'إضافة وتعديل الفروع والمخازن', 'Manage branches and warehouses'],
  ] },
  { key: 'staff', ar: 'الموظفون والصلاحيات', en: 'Staff & roles', perms: [
    ['user.view', 'عرض الموظفين', 'View staff'],
    ['user.manage', 'إضافة وتعديل وإيقاف الموظفين', 'Add, edit and deactivate staff'],
    ['user.password', 'تعيين كلمة مرور جديدة لموظف', 'Reset staff passwords'],
    ['role.view', 'عرض الأدوار', 'View roles'],
    ['role.manage', 'إنشاء وتعديل الأدوار والصلاحيات', 'Create and edit roles'],
  ] },
  { key: 'payments', ar: 'الدفع الإلكتروني', en: 'Online payments', perms: [
    ['payment.view', 'عرض المدفوعات الإلكترونية', 'View online payments'],
    ['payment.confirm', 'تأكيد أو رفض تحويل عميل', 'Confirm or reject a customer transfer'],
  ] },
  { key: 'integrations', ar: 'الربط البرمجي', en: 'Integrations', perms: [
    ['api.view', 'عرض مفاتيح الربط والـ webhooks', 'View API keys and webhooks'],
    ['api.manage', 'إنشاء وإلغاء مفاتيح الربط والـ webhooks', 'Create and revoke API keys and webhooks'],
  ] },
  { key: 'audit', ar: 'سجل التدقيق', en: 'Audit log', perms: [
    ['audit.view', 'عرض سجل التدقيق', 'View audit log'],
    ['audit.export', 'تصدير سجل التدقيق', 'Export audit log'],
  ] },
  { key: 'catalog', ar: 'المنتجات والخدمات', en: 'Products & services', perms: [
    ['product.view', 'عرض المنتجات والخدمات', 'View products and services'],
    ['product.manage', 'إضافة وتعديل المنتجات والخدمات', 'Manage products and services'],
    ['product.price', 'تعديل الأسعار', 'Change prices'],
    ['product.cost', 'رؤية سعر التكلفة والربح', 'See cost and margin'],
    ['media.manage', 'رفع صور المنتجات', 'Upload product photos'],
  ] },
  { key: 'inventory', ar: 'المخزون', en: 'Inventory', perms: [
    ['inventory.view', 'عرض المخزون', 'View stock'],
    ['inventory.adjust', 'تسوية المخزون والتالف', 'Adjust stock and write off damage'],
    ['inventory.transfer', 'تحويل بين الفروع والمخازن', 'Transfer between locations'],
    ['inventory.count', 'الجرد', 'Stock counts'],
  ] },
  { key: 'pos', ar: 'الكاشير', en: 'Point of sale', perms: [
    ['pos.sell', 'البيع من الكاشير', 'Sell at the POS'],
    ['pos.discount', 'خصم في حدود المسموح', 'Discount within the limit'],
    ['pos.discount_override', 'خصم فوق الحد المسموح', 'Discount above the limit'],
    ['pos.price_override', 'تغيير السعر وقت البيع', 'Override a price at sale'],
    ['pos.return', 'المرتجعات والاستبدال', 'Returns and exchanges'],
    ['pos.void', 'إلغاء فاتورة', 'Void an invoice'],
    ['pos.reprint', 'إعادة طباعة فاتورة', 'Reprint a receipt'],
  ] },
  { key: 'cash', ar: 'الخزنة', en: 'Cash', perms: [
    ['cash.shift', 'فتح وتقفيل الوردية', 'Open and close a shift'],
    ['cash.move', 'إيداع وسحب ومصروفات', 'Cash in, cash out and expenses'],
    ['cash.view_all', 'رؤية ورديات كل الموظفين', 'See every shift'],
  ] },
  { key: 'customers', ar: 'العملاء', en: 'Customers', perms: [
    ['customer.view', 'عرض العملاء', 'View customers'],
    ['customer.manage', 'إضافة وتعديل العملاء', 'Manage customers'],
    ['customer.credit', 'البيع الآجل وحدود الائتمان', 'Credit sales and limits'],
    ['customer.export', 'تصدير بيانات العملاء', 'Export customers'],
  ] },
  { key: 'loyalty', ar: 'الولاء والمكافآت', en: 'Loyalty & rewards', perms: [
    ['loyalty.manage', 'إعداد برنامج الولاء', 'Configure loyalty'],
    ['promotion.manage', 'العروض والكوبونات', 'Promotions and coupons'],
    ['rewards.send', 'إرسال مكافآت وهدايا', 'Send rewards'],
    ['referral.manage', 'إدارة الإحالات', 'Manage referrals'],
    ['membership.manage', 'الاشتراكات والباقات', 'Memberships and packages'],
    ['review.moderate', 'مراجعة ونشر التقييمات', 'Moderate reviews'],
    ['request.manage', 'الرد على طلبات واقتراحات العملاء', 'Handle customer requests'],
  ] },
  { key: 'orders', ar: 'الطلبات والتوصيل', en: 'Orders & delivery', perms: [
    ['order.view', 'عرض الطلبات', 'View orders'],
    ['order.manage', 'تأكيد وتجهيز الطلبات', 'Confirm and prepare orders'],
    ['order.cancel', 'إلغاء الطلبات', 'Cancel orders'],
    ['delivery.assign', 'توزيع الطلبات على المناديب', 'Assign deliveries'],
    ['delivery.perform', 'تنفيذ التوصيل (المندوب)', 'Carry out deliveries (driver)'],
  ] },
  { key: 'messaging', ar: 'الواتساب والإشعارات', en: 'WhatsApp & notifications', perms: [
    ['whatsapp.manage', 'ربط وإعداد الواتساب', 'Connect and configure WhatsApp'],
    ['template.manage', 'تعديل قوالب الرسائل', 'Edit message templates'],
    ['campaign.send', 'إرسال حملات ورسائل جماعية', 'Send campaigns'],
  ] },
  { key: 'suppliers', ar: 'الموردون والمشتريات', en: 'Suppliers & purchasing', perms: [
    ['supplier.view', 'عرض الموردين', 'View suppliers'],
    ['supplier.manage', 'إدارة الموردين والمناديب', 'Manage suppliers and reps'],
    ['purchase.request', 'إنشاء طلبات شراء', 'Create purchase requests'],
    ['purchase.approve', 'اعتماد طلبات الشراء', 'Approve purchase requests'],
  ] },
  { key: 'services', ar: 'المواعيد والصيانة', en: 'Appointments & repairs', perms: [
    ['appointment.view', 'عرض المواعيد', 'View appointments'],
    ['appointment.manage', 'حجز وتعديل المواعيد', 'Book and edit appointments'],
    ['repair.view', 'عرض تذاكر الصيانة', 'View repair tickets'],
    ['repair.manage', 'إدارة الصيانة والتشخيص', 'Manage repairs and diagnosis'],
    ['warranty.manage', 'إدارة الضمانات', 'Manage warranties'],
    ['trade_in.manage', 'شراء الأجهزة المستعملة', 'Buy used devices in'],
  ] },
  { key: 'restaurant', ar: 'الصالة والمطبخ', en: 'Floor & kitchen', perms: [
    ['table.serve', 'فتح ترابيزة وتسجيل الأصناف وبعتها للمطبخ', 'Open tables, take orders and send them to the kitchen'],
    ['table.void', 'إلغاء صنف راح المطبخ أو إلغاء حساب', 'Void an item the kitchen has, or a whole check'],
    ['kitchen.view', 'شاشة المطبخ', 'See the kitchen screen'],
    ['kitchen.bump', 'تحريك التذاكر (بيتجهّز / جاهز / اتقدّم)', 'Move tickets along (preparing / ready / served)'],
    ['restaurant.manage', 'إعداد المنيو والإضافات والوصفات والترابيزات والمحطات', 'Set up menu choices, recipes, tables and stations'],
    ['production.view', 'عرض خطة الإنتاج', 'See the production plan'],
    ['production.manage', 'تسجيل الإنتاج والهالك', 'Record production and waste'],
  ] },
  { key: 'sports', ar: 'الصالة الرياضية', en: 'Sports complex', perms: [
    ['sports.desk', 'الاستقبال: دخول الأعضاء وبيع الاشتراكات والتجميد والكارت', 'Front desk: check members in, sell subscriptions, freeze, cards'],
    ['booking.manage', 'حجز الملاعب والعربون والتحصيل', 'Book pitches and courts, take deposits and settle'],
    ['class.manage', 'الحصص والأكاديميات: الحضور والمستويات والمجموعات', 'Classes and academies: attendance, levels and groups'],
    ['sports.manage', 'إعداد الرياضات والباقات والملاعب والحصص وأجور المدربين', 'Set up sports, plans, pitches, classes and trainer pay'],
  ] },
  { key: 'nursery', ar: 'الحضانة', en: 'Nursery', perms: [
    ['nursery.view', 'عرض الأطفال والفصول وحضور النهارده', 'See children, rooms and today\'s attendance'],
    ['nursery.gate', 'البوابة: دخول الأطفال وتسليمهم', 'The gate: check children in and hand them over'],
    ['nursery.daybook', 'يوم الطفل: الأكل والنوم والأنشطة والصور وإرسال التقرير', 'The day book: meals, naps, activities, photos and the day report'],
    ['nursery.health', 'الأدوية والحوادث والتطعيمات', 'Medicine, incidents and vaccines'],
    ['nursery.children', 'تسجيل الأطفال وأولياء الأمور وقائمة الاستلام', 'Enrol children, guardians and the pickup list'],
    ['nursery.fees', 'المصروفات: إصدار المطالبات والتحصيل', 'Fees: issue bills and collect'],
    ['nursery.bus', 'تشغيل رحلات الباص', 'Run the bus trips'],
    ['nursery.manage', 'إعداد الحضانة: الفصول والمصروفات والمواعيد والباص', 'Set up the nursery: rooms, fees, hours and the bus'],
  ] },
  { key: 'events', ar: 'قاعة المناسبات', en: 'Events hall', perms: [
    ['events.view', 'عرض التقويم والحجوزات', 'See the calendar and bookings'],
    ['events.book', 'الحجز والدفعات وتقفيل الحجز', 'Book, take payments and close bookings'],
    ['events.manage', 'إعداد القاعات والباقات وإلغاء الحجوزات', 'Set up halls and packages, cancel bookings'],
  ] },
  { key: 'rental', ar: 'التأجير', en: 'Rental', perms: [
    ['rental.view', 'عرض التأجيرات والقطع', 'See rentals and pieces'],
    ['rental.book', 'حجز تأجير وأخذ العربون', 'Book rentals and take deposits'],
    ['rental.handover', 'التسليم والاستلام', 'Hand over and take back'],
    ['rental.manage', 'إعداد الأصناف والقطع وإلغاء التأجيرات', 'Set up items and pieces, cancel rentals'],
  ] },
  { key: 'job', ar: 'الورشة', en: 'Workshop', perms: [
    ['job.view', 'عرض الشغلانات', 'See the jobs'],
    ['job.manage', 'المعاينات وعروض الأسعار والإعداد', 'Visits, quotes and setup'],
    ['job.work', 'نقل الشغلانة بين المراحل والصور', 'Move jobs through the stages, add photos'],
    ['job.money', 'العربون والدفعات والتسليم والأجور', 'Deposits, payments, handover and wages'],
  ] },
  { key: 'laundry', ar: 'المغسلة', en: 'Laundry', perms: [
    ['laundry.view', 'عرض التذاكر والشغل', 'See tickets and the work'],
    ['laundry.counter', 'الاستلام والتسليم والدفع', 'Receive, collect and take payments'],
    ['laundry.work', 'نقل القطع بين المراحل', 'Move pieces through the work'],
    ['laundry.manage', 'الأسعار والاشتراكات والإعدادات وإلغاء التذاكر', 'Prices, subscriptions, settings and cancelling tickets'],
  ] },
  { key: 'supply', ar: 'التوريد اليومي', en: 'Daily supply', perms: [
    ['supply.view', 'عرض كشوف التوريد والحسابات', 'See supply sheets and accounts'],
    ['supply.deliver', 'تسليم الكشوف وتسجيل المرتجع', 'Deliver sheets and record returns'],
    ['supply.manage', 'عملاء التوريد وكمياتهم وأسعارهم', 'Supply accounts, their quantities and prices'],
  ] },
  { key: 'parts', ar: 'قطع الغيار', en: 'Auto parts', perms: [
    ['parts.view', 'البحث عن القطع وعربيات العملاء والطلبات', 'Find parts, see customers\' cars and part requests'],
    ['parts.sell', 'البيع بالعربية وتسجيل العربيات وطلبات القطع', 'Sell by car, record cars and part requests'],
    ['parts.manage', 'أرقام القطع والتوافق والعربيات وسعر الميكانيكي', 'Part numbers, fitment, the car list and the mechanic\'s price'],
  ] },
  { key: 'book', ar: 'المكتبة', en: 'Bookshop', perms: [
    ['book.view', 'عرض القوايم والطلبات والحجوزات', 'See school lists, orders and holds'],
    ['book.sell', 'بيع القوايم وتجهيز الطلبات وحجز الكتب', 'Sell lists, prepare orders and hold books'],
    ['book.manage', 'القوايم وبنودها والكتب الخارجية والأسعار', 'Lists and their lines, outside books and prices'],
    ['print.counter', 'عداد التصوير والطباعة', 'The copy and print counter'],
  ] },
  { key: 'vet', ar: 'العيادة البيطرية', en: 'Vet clinic', perms: [
    ['vet.view', 'عرض الحيوانات والدور والتطعيمات', 'See pets, the queue and vaccines'],
    ['vet.reception', 'الاستقبال: أصحاب الحيوانات والدور والاستضافة', 'Reception: owners, the queue and boarding'],
    ['vet.treat', 'الكشف والتشخيص والروشتة والتطعيمات', 'Exams, diagnoses, prescriptions and vaccines'],
    ['vet.manage', 'خدمات العيادة وأسعارها وجدول التطعيمات والإعدادات', 'Clinic services and prices, the vaccine schedule and settings'],
  ] },
  { key: 'perfume', ar: 'تركيب العطور', en: 'Perfume mixing', perms: [
    ['perfume.view', 'عرض الروايح والتركيبات', 'See scents and mixes'],
    ['perfume.mix', 'تركيب وبيع العطور', 'Mix and sell perfumes'],
    ['perfume.manage', 'الروايح والأحجام والتركيزات والأسعار', 'Scents, sizes, strengths and prices'],
  ] },
  { key: 'insight', ar: 'التقارير والتنبيهات', en: 'Reports & alerts', perms: [
    ['report.view', 'عرض التقارير التشغيلية', 'View operational reports'],
    ['report.financial', 'عرض الأرباح والتقارير المالية', 'View profit and financial reports'],
    ['report.export', 'تصدير التقارير', 'Export reports'],
    ['alert.view', 'استلام التنبيهات الذكية', 'Receive smart alerts'],
    ['automation.manage', 'إعداد الأتمتة وقواعد التنبيه', 'Configure automation and alert rules'],
    ['approval.decide', 'الموافقة على العمليات الحساسة', 'Approve sensitive actions'],
    ['ai.use', 'استخدام المساعد الذكي', 'Use the AI assistant'],
  ] },
] as const;

type Group = (typeof PERMISSION_GROUPS)[number];
export type Permission = Group['perms'][number][0];
export const PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((g) => g.perms.map((p) => p[0])) as Permission[];
export const isPermission = (p: string): p is Permission => (PERMISSIONS as string[]).includes(p);

const ALL = PERMISSIONS;
const without = (prefixes: string[], list: Permission[] = ALL) => list.filter((p) => !prefixes.some((x) => p === x || p.startsWith(x)));
const only = (...keys: string[]) => ALL.filter((p) => keys.some((k) => p === k || (k.endsWith('.') && p.startsWith(k))));

/** Default roles a template can seed into a new store. Owners can edit every role except `owner`. */
export const ROLE_PRESETS: Record<string, { ar: string; en: string; perms: Permission[] }> = {
  owner: { ar: 'المالك', en: 'Owner', perms: ALL },
  manager: { ar: 'مدير', en: 'Manager', perms: without(['modules.manage', 'role.manage', 'audit.export', 'api.manage']) },
  branch_manager: { ar: 'مدير فرع', en: 'Branch manager', perms: only('job.', 'table.', 'kitchen.', 'restaurant.manage', 'production.', 'sports.desk', 'booking.manage', 'class.manage', 'nursery.', 'laundry.', 'supply.', 'perfume.', 'vet.', 'book.', 'print.', 'parts.', 'settings.view', 'branch.view', 'user.view', 'user.password', 'role.view', 'audit.view', 'product.', 'media.manage', 'inventory.', 'pos.', 'cash.', 'customer.view', 'customer.manage', 'customer.credit', 'review.moderate', 'request.manage', 'order.', 'delivery.assign', 'supplier.view', 'purchase.request', 'appointment.', 'repair.', 'warranty.manage', 'trade_in.manage', 'membership.manage', 'report.view', 'alert.view', 'approval.decide', 'payment.') },
  cashier: { ar: 'كاشير', en: 'Cashier', perms: only('product.view', 'media.manage', 'inventory.view', 'pos.sell', 'pos.discount', 'pos.reprint', 'cash.shift', 'customer.view', 'customer.manage', 'order.view', 'order.manage', 'appointment.view', 'payment.view') },
  sales: { ar: 'مبيعات', en: 'Sales', perms: only('product.view', 'media.manage', 'inventory.view', 'pos.sell', 'pos.discount', 'customer.view', 'customer.manage', 'order.view', 'order.manage', 'appointment.view', 'appointment.manage') },
  inventory_manager: { ar: 'مسؤول مخزن', en: 'Inventory manager', perms: only('branch.view', 'product.view', 'product.manage', 'product.cost', 'media.manage', 'inventory.', 'supplier.view', 'supplier.manage', 'purchase.request', 'report.view', 'alert.view') },
  accountant: { ar: 'محاسب', en: 'Accountant', perms: only('settings.view', 'branch.view', 'audit.view', 'product.view', 'product.cost', 'inventory.view', 'cash.view_all', 'customer.view', 'customer.credit', 'supplier.view', 'purchase.approve', 'report.', 'order.view', 'payment.') },
  technician: { ar: 'فني صيانة', en: 'Technician', perms: only('product.view', 'inventory.view', 'customer.view', 'repair.view', 'repair.manage', 'warranty.manage', 'trade_in.manage', 'appointment.view') },
  stylist: { ar: 'مصفف / حلاق', en: 'Stylist / barber', perms: only('product.view', 'customer.view', 'appointment.view', 'appointment.manage', 'membership.manage', 'pos.sell') },
  delivery_agent: { ar: 'مندوب توصيل', en: 'Delivery agent', perms: only('order.view', 'delivery.perform') },
  representative: { ar: 'مندوب مبيعات', en: 'Sales representative', perms: only('product.view', 'inventory.view', 'customer.view', 'customer.manage', 'order.view', 'order.manage', 'supplier.view', 'purchase.request') },
  waiter: { ar: 'ويتر', en: 'Waiter', perms: only('product.view', 'customer.view', 'table.serve', 'kitchen.view') },
  captain: { ar: 'كابتن صالة', en: 'Floor captain', perms: only('product.view', 'customer.view', 'customer.manage', 'table.', 'kitchen.view', 'pos.sell', 'pos.discount', 'pos.reprint', 'cash.shift') },
  baker: { ar: 'صنايعي / إنتاج', en: 'Baker / production', perms: only('product.view', 'inventory.view', 'production.', 'kitchen.view', 'kitchen.bump', 'order.view', 'supply.view') },
  chef: { ar: 'شيف / مطبخ', en: 'Chef / kitchen', perms: only('product.view', 'inventory.view', 'kitchen.view', 'kitchen.bump') },
  receptionist: { ar: 'موظف استقبال', en: 'Receptionist', perms: only('product.view', 'customer.view', 'customer.manage', 'sports.desk', 'booking.manage', 'membership.manage', 'pos.sell', 'pos.reprint', 'cash.shift') },
  coach: { ar: 'مدرب', en: 'Coach', perms: only('customer.view', 'class.manage', 'sports.desk') },
  nursery_admin: { ar: 'إدارية الحضانة', en: 'Nursery administrator', perms: only('nursery.', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift', 'product.view', 'report.view') },
  booking_agent: { ar: 'موظف حجوزات', en: 'Booking agent', perms: only('events.view', 'events.book', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift', 'product.view') },
  coordinator: { ar: 'منسّق حفلات', en: 'Event coordinator', perms: only('events.view', 'customer.view') },
  parts_seller: { ar: 'بيّاع قطع غيار', en: 'Parts seller', perms: only('parts.view', 'parts.sell', 'pos.sell', 'pos.reprint', 'cash.shift', 'customer.view', 'customer.manage', 'customer.credit', 'product.view', 'inventory.view') },
  bookseller: { ar: 'بيّاع مكتبة', en: 'Bookseller', perms: only('book.view', 'book.sell', 'print.counter', 'pos.sell', 'pos.reprint', 'cash.shift', 'customer.view', 'customer.manage', 'product.view', 'inventory.view') },
  copy_operator: { ar: 'موظف تصوير', en: 'Copy operator', perms: only('book.view', 'print.counter', 'pos.sell', 'cash.shift', 'customer.view', 'product.view') },
  vet_doctor: { ar: 'دكتور بيطري', en: 'Vet', perms: only('vet.view', 'vet.reception', 'vet.treat', 'pos.sell', 'pos.reprint', 'cash.shift', 'customer.view', 'customer.manage', 'product.view', 'inventory.view', 'appointment.view', 'appointment.manage') },
  vet_receptionist: { ar: 'استقبال العيادة', en: 'Clinic reception', perms: only('vet.view', 'vet.reception', 'pos.sell', 'pos.reprint', 'cash.shift', 'customer.view', 'customer.manage', 'product.view', 'inventory.view', 'appointment.view', 'appointment.manage') },
  groomer: { ar: 'جرومر', en: 'Groomer', perms: only('vet.view', 'vet.treat', 'customer.view', 'product.view') },
  perfumer: { ar: 'موظف تركيب عطور', en: 'Perfumer', perms: only('perfume.view', 'perfume.mix', 'pos.sell', 'pos.reprint', 'cash.shift', 'customer.view', 'customer.manage', 'product.view', 'inventory.view') },
  supply_driver: { ar: 'مندوب توريد', en: 'Supply driver', perms: only('supply.view', 'supply.deliver', 'pos.sell', 'customer.view', 'customer.credit', 'cash.shift', 'product.view') },
  laundry_counter: { ar: 'موظف استقبال مغسلة', en: 'Laundry counter', perms: only('laundry.view', 'laundry.counter', 'laundry.work', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift') },
  laundry_worker: { ar: 'عامل مغسلة', en: 'Laundry worker', perms: only('laundry.view', 'laundry.work') },
  workshop_lead: { ar: 'معاين / مهندس الورشة', en: 'Workshop lead', perms: only('job.view', 'job.manage', 'job.work', 'job.money', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift', 'cash.move', 'product.view', 'inventory.view') },
  craftsman: { ar: 'صنايعي', en: 'Craftsman', perms: only('job.view', 'job.work') },
  tailor_master: { ar: 'المعلم (ترزي)', en: 'Master tailor', perms: only('job.view', 'job.manage', 'job.work', 'job.money', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift', 'cash.move', 'product.view', 'inventory.view') },
  tailor_worker: { ar: 'خياط / قصّاص', en: 'Tailor / cutter', perms: only('job.view', 'job.work') },
  press_lead: { ar: 'مسؤول المطبعة', en: 'Print shop lead', perms: only('job.view', 'job.manage', 'job.work', 'job.money', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift', 'cash.move', 'product.view', 'inventory.view') },
  press_operator: { ar: 'عامل مطبعة', en: 'Press operator', perms: only('job.view', 'job.work') },
  rental_agent: { ar: 'موظف تأجير', en: 'Rental agent', perms: only('rental.view', 'rental.book', 'rental.handover', 'customer.view', 'customer.manage', 'pos.sell', 'pos.reprint', 'cash.shift', 'product.view') },
  teacher: { ar: 'مدرّسة', en: 'Teacher', perms: only('nursery.view', 'nursery.daybook', 'nursery.health') },
  gate_officer: { ar: 'موظف بوابة', en: 'Gate officer', perms: only('nursery.view', 'nursery.gate') },
  bus_supervisor: { ar: 'مشرفة باص', en: 'Bus supervisor', perms: only('nursery.view', 'nursery.bus') },
  support_agent: { ar: 'خدمة عملاء', en: 'Support agent', perms: only('customer.view', 'customer.manage', 'order.view', 'review.moderate', 'request.manage', 'repair.view', 'appointment.view', 'appointment.manage') },
};
