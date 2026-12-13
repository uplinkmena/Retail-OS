import { computed } from 'vue';
import { me, can, hasModule } from '../app/session';
import { t } from '../i18n';

/**
 * The side menu, built in one place for the shell and for Settings › «القايمة الجانبية»: what this business type shows (its own
 * work first, a laundry without products …), what this person may open, and what the owner chose to hide.
 */
/** Never hidden by the owner's choice: the first screen, and the page where the choice is undone. */
export const MENU_LOCKED = ['/', '/settings'];

export function useMenu() {
  const nursery = computed(() => hasModule('nursery'));
  /** which business owns the first screen: a nursery, then a hall, then a rental shop; anything else opens on the store */
  const homeKind = computed(() => (nursery.value ? 'nursery' : hasModule('events_hall') ? 'events' : hasModule('stays') ? 'stays' : hasModule('rental') ? 'rental' : hasModule('laundry') ? 'laundry' : me.value?.tenant.template === 'BAKERY' ? 'bakery' : me.value?.tenant.template === 'PERFUMES' && hasModule('perfume_bar') ? 'perfume' : hasModule('vet_clinic') ? 'vet' : hasModule('tutoring') ? 'tutor' : hasModule('gaming') ? 'gaming' : hasModule('butchery') ? 'butcher' : hasModule('florist') ? 'florist' : hasModule('pharmacy') ? 'pharmacy' : me.value?.tenant.template === 'MOBILE_WALLETS' && hasModule('wallets') ? 'wallets' : hasModule('contractors') ? 'contractors' : hasModule('bookshop') ? 'books' : hasModule('auto_parts') ? 'parts' : hasModule('optics') ? 'optics' : hasModule('tailoring') ? 'tailor' : hasModule('print_shop') ? 'press' : hasModule('workshop') ? 'workshop' : ''));
  /** A business that is not a shop sees only its own work: a laundry has no products, labels, till or online orders. */
  const HIDE: Record<string, string[]> = { laundry: ['/products', '/catalog', '/labels', '/pos', '/orders', '/delivery'], bakery: ['/production', '/custom-orders'], vet: ['/today', '/appointments', '/queue'] };
  const allGroups = computed(() => [
    // a nursery's own work comes first, in its own words
    { label: t('الحضانة'), items: [
      ...(nursery.value ? [{ to: '/', label: t('الرئيسية'), icon: 'home' }] : []),
      { to: '/gate', label: t('البوابة'), icon: 'door', perm: 'nursery.gate', mod: 'nursery' },
      { to: '/room', label: t('الفصل'), icon: 'baby', perm: 'nursery.daybook', mod: 'nursery' },
      { to: '/children', label: t('الأطفال'), icon: 'users', perm: 'nursery.view', mod: 'nursery' },
      { to: '/enquiries', label: t('طلبات التسجيل'), icon: 'message', perm: 'nursery.children', mod: 'nursery' },
      { to: '/nursery-fees', label: t('المصروفات'), icon: 'wallet', perm: 'nursery.fees', mod: 'nursery_fees' },
      { to: '/bus', label: t('الباص'), icon: 'bus', perm: 'nursery.bus|nursery.manage', mod: 'nursery_bus' },
      { to: '/nursery-setup', label: t('إعداد الحضانة'), icon: 'sliders', perm: 'nursery.manage', mod: 'nursery' },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // furnished stays: today's units, the calendar, the guest register, the units
    { label: t('الشقق والفندق'), items: [
      { to: homeKind.value === 'stays' ? '/' : '/stays/today', label: t('الوحدات النهارده'), icon: 'bed', perm: 'rental.view', mod: 'stays', own: true },
      { to: '/stays/calendar', label: t('تقويم الوحدات'), icon: 'calendar', perm: 'rental.view', mod: 'stays', own: true },
      { to: '/rentals', label: t('الحجوزات'), icon: 'bookmark', perm: 'rental.view', mod: 'stays', own: true },
      { to: '/stays/register', label: t('سجل النزلاء'), icon: 'file', perm: 'stay.desk', mod: 'stays', own: true },
      { to: '/stays/setup', label: t('إعداد الوحدات'), icon: 'sliders', perm: 'rental.manage', mod: 'stays', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a bakery: the bake plan, the morning's supply, the pre-orders — its own work first (own = kept by the hide list)
    { label: t('المخبز'), items: [
      ...(homeKind.value === 'bakery' ? [{ to: '/', label: t('الرئيسية'), icon: 'home', own: true }] : []),
      { to: '/production', label: t('خطة الخَبز والهالك'), icon: 'layers', perm: 'production.view', mod: 'production', own: true },
      { to: '/supply', label: t('التوريد اليومي'), icon: 'truck', perm: 'supply.view', mod: 'bakery_supply', own: true },
      { to: '/supply/accounts', label: t('عملاء التوريد'), icon: 'users', perm: 'supply.view', mod: 'bakery_supply', own: true },
      { to: '/custom-orders', label: t('الطلبيات'), icon: 'gift', perm: 'order.view', mod: 'custom_orders', own: true },
    ].filter((i) => homeKind.value === 'bakery' && (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a butcher: the day, the morning's prices and the wall board, breakdowns, setup
    { label: t('الجزارة'), items: [
      { to: homeKind.value === 'butcher' ? '/' : '/butcher/today', label: t('الرئيسية'), icon: 'home', perm: 'butcher.view', mod: 'butchery', own: true },
      { to: '/butcher/prices', label: t('أسعار النهارده'), icon: 'tag', perm: 'butcher.view|butcher.price', mod: 'butchery', own: true },
      { to: '/butcher/breakdowns', label: t('التشفية'), icon: 'layers', perm: 'butcher.view', mod: 'butchery', own: true },
      { to: '/butcher/board', label: t('شاشة الأسعار'), icon: 'external', perm: 'butcher.view', mod: 'butchery', own: true },
      { to: '/butcher/setup', label: t('إعداد الجزارة'), icon: 'sliders', perm: 'butcher.view', mod: 'butchery', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // building materials or a timber yard: contractors, quotes, trips — and the yard's cutting lists
    { label: hasModule('timber') ? t('الأخشاب') : t('المقاولين'), items: [
      { to: homeKind.value === 'contractors' ? '/' : '/contractors/today', label: t('الرئيسية'), icon: 'home', perm: 'contractor.view', mod: 'contractors', own: true },
      { to: '/quotes', label: t('عروض الأسعار'), icon: 'file', perm: 'contractor.view', mod: 'contractors', own: true },
      { to: '/contractors', label: t('المقاولين'), icon: 'users', perm: 'contractor.view', mod: 'contractors', own: true },
      { to: '/trips', label: t('النقلات'), icon: 'truck', perm: 'contractor.view', mod: 'contractors', own: true },
      { to: '/timber', label: t('التقطيع والتكعيب'), icon: 'cut', perm: 'timber.cut', mod: 'timber', own: true },
      { to: '/contractors/setup', label: hasModule('timber') ? t('إعداد الأخشاب') : t('إعداد المعرض'), icon: 'sliders', perm: 'contractor.view', mod: 'contractors', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a florist: the day's deliveries, new orders, customers' occasions
    { label: t('الورد'), items: [
      { to: homeKind.value === 'florist' ? '/' : '/florist/today', label: t('التوصيلات'), icon: 'truck', perm: 'florist.view', mod: 'florist', own: true },
      { to: '/florist/new', label: t('طلب ورد جديد'), icon: 'plus', perm: 'florist.order', mod: 'florist', own: true },
      { to: '/florist/occasions', label: t('مناسبات العملاء'), icon: 'calendar', perm: 'florist.view', mod: 'florist', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a pharmacy: the day and the drug lookup, prescriptions, shortages, drug data, the controlled register
    { label: t('الصيدلية'), items: [
      { to: homeKind.value === 'pharmacy' ? '/' : '/pharmacy/today', label: t('الصيدلية النهارده'), icon: 'pill', perm: 'pharmacy.view', mod: 'pharmacy', own: true },
      { to: '/pharmacy/rx', label: t('الروشتات'), icon: 'note', perm: 'pharmacy.view', mod: 'pharmacy', own: true },
      { to: '/pharmacy/shortages', label: t('النواقص'), icon: 'bell', perm: 'pharmacy.view', mod: 'pharmacy', own: true },
      { to: '/pharmacy/drugs', label: t('بيانات الأدوية'), icon: 'layers', perm: 'pharmacy.view', mod: 'pharmacy', own: true },
      { to: '/pharmacy/controlled', label: t('دفتر المراقب'), icon: 'shield', perm: 'pharmacy.controlled', mod: 'pharmacy', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // wallets and top-up: the desk, the day's closing, the wallets and the phone that hears them
    { label: t('المحافظ والشحن'), items: [
      { to: homeKind.value === 'wallets' ? '/' : '/wallets', label: t('المحافظ'), icon: 'wallet', perm: 'wallet.view', mod: 'wallets', own: true },
      { to: '/wallets/close', label: t('تقفيل اليوم'), icon: 'check', perm: 'wallet.close', mod: 'wallets', own: true },
      { to: '/wallets/setup', label: t('إعداد المحافظ'), icon: 'sliders', perm: 'wallet.manage', mod: 'wallets', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a tutoring centre: the door, groups and teachers, students, fees
    { label: t('السنتر'), items: [
      { to: homeKind.value === 'tutor' ? '/' : '/tutor/today', label: t('الرئيسية'), icon: 'home', perm: 'tutor.view', mod: 'tutoring', own: true },
      { to: '/tutor/attend', label: t('الحضور بالكارنيه'), icon: 'barcode', perm: 'tutor.attend', mod: 'tutoring', own: true },
      { to: '/tutor/groups', label: t('المجموعات والمدرسين'), icon: 'calendar', perm: 'tutor.view', mod: 'tutoring', own: true },
      { to: '/tutor/students', label: t('الطلاب'), icon: 'users', perm: 'tutor.view', mod: 'tutoring', own: true },
      { to: '/tutor/fees', label: t('الاشتراكات والحسابات'), icon: 'wallet', perm: 'tutor.view', mod: 'tutoring', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a gaming lounge: the board of consoles and their rates
    { label: t('الصالة'), items: [
      { to: homeKind.value === 'gaming' ? '/' : '/gaming/board', label: t('الأجهزة دلوقتي'), icon: 'gamepad', perm: 'gaming.view', mod: 'gaming', own: true },
      { to: '/gaming/setup', label: t('الأجهزة والأسعار'), icon: 'sliders', perm: 'gaming.manage', mod: 'gaming', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a bookshop: the school lists, their orders, the copier, the outside books
    { label: t('المكتبة'), items: [
      { to: homeKind.value === 'books' ? '/' : '/books', label: t('الرئيسية'), icon: 'home', perm: 'book.view', mod: 'bookshop', own: true },
      { to: '/lists', label: t('قوايم المدارس'), icon: 'book', perm: 'book.view', mod: 'bookshop', own: true },
      { to: '/list-orders', label: t('طلبات القوايم'), icon: 'file', perm: 'book.view', mod: 'bookshop', own: true },
      { to: '/print', label: t('التصوير والطباعة'), icon: 'printer', perm: 'print.counter', mod: 'bookshop', own: true },
      { to: '/holds', label: t('الكتب الخارجية'), icon: 'bookmark', perm: 'book.view', mod: 'bookshop', own: true },
      { to: '/book-setup', label: t('إعداد المكتبة'), icon: 'sliders', perm: 'book.view', mod: 'bookshop', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a workshop: the day, the board, measuring, wages, setup — a tailor and a print shop get the same engine under their own name and words
    { label: t('الورشة'), items: [
      { to: homeKind.value === 'workshop' ? '/' : '/jobs/today', label: t('الرئيسية'), icon: 'home', perm: 'job.view', mod: 'workshop', own: true },
      { to: '/jobs', label: t('الشغلانات'), icon: 'layers', perm: 'job.view', mod: 'workshop', own: true },
      { to: '/jobs/new', label: t('شغلانة جديدة'), icon: 'plus', perm: 'job.manage', mod: 'workshop', own: true },
      { to: '/jobs/wages', label: t('أجور الصنايعية'), icon: 'users', perm: 'job.money', mod: 'workshop', own: true },
      { to: '/jobs/setup', label: t('إعداد الورشة'), icon: 'sliders', perm: 'job.view', mod: 'workshop', own: true },
    ].filter((i) => !hasModule('tailoring') && !hasModule('print_shop') && !hasModule('optics') && (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    { label: t('النظارات'), items: [
      { to: homeKind.value === 'optics' ? '/' : '/optics/today', label: t('الرئيسية'), icon: 'home', perm: 'job.view', mod: 'optics', own: true },
      { to: '/optics/new', label: t('نظارة جديدة'), icon: 'plus', perm: 'job.manage', mod: 'optics', own: true },
      { to: '/optics', label: t('طلبات النظارات'), icon: 'layers', perm: 'job.view', mod: 'optics', own: true },
      { to: '/optics/rx', label: t('مقاسات النظر'), icon: 'eye', perm: 'optics.view', mod: 'optics', own: true },
      { to: '/optics/wages', label: t('أجور الفنيين'), icon: 'users', perm: 'job.money', mod: 'optics', own: true },
      { to: '/optics/setup', label: t('إعداد النظارات'), icon: 'sliders', perm: 'job.view', mod: 'optics', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الترزي'), items: [
      { to: homeKind.value === 'tailor' ? '/' : '/tailor/today', label: t('الرئيسية'), icon: 'home', perm: 'job.view', mod: 'tailoring', own: true },
      { to: '/tailor', label: t('طلبات التفصيل'), icon: 'layers', perm: 'job.view', mod: 'tailoring', own: true },
      { to: '/tailor/new', label: t('طلبية تفصيل جديدة'), icon: 'plus', perm: 'job.manage', mod: 'tailoring', own: true },
      { to: '/tailor/measures', label: t('ملف المقاسات'), icon: 'ruler', perm: 'job.view', mod: 'tailoring', own: true },
      { to: '/tailor/wages', label: t('أجور الخياطين'), icon: 'users', perm: 'job.money', mod: 'tailoring', own: true },
      { to: '/tailor/setup', label: t('إعداد الترزي'), icon: 'sliders', perm: 'job.view', mod: 'tailoring', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    { label: t('المطبعة'), items: [
      { to: homeKind.value === 'press' ? '/' : '/press/today', label: t('الرئيسية'), icon: 'home', perm: 'job.view', mod: 'print_shop', own: true },
      { to: '/press', label: t('الطلبات'), icon: 'layers', perm: 'job.view', mod: 'print_shop', own: true },
      { to: '/press/new', label: t('طلب جديد'), icon: 'plus', perm: 'job.manage', mod: 'print_shop', own: true },
      { to: '/press/wages', label: t('أجور الفريق'), icon: 'users', perm: 'job.money', mod: 'print_shop', own: true },
      { to: '/press/setup', label: t('إعداد المطبعة'), icon: 'sliders', perm: 'job.view', mod: 'print_shop', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // an auto parts shop: the counter's finder, the parts asked for, the customers' cars, the numbers and fitment
    { label: t('قطع الغيار'), items: [
      { to: homeKind.value === 'parts' ? '/' : '/parts/today', label: t('الرئيسية'), icon: 'home', perm: 'parts.view', mod: 'auto_parts', own: true },
      { to: '/parts', label: t('دوّر على قطعة'), icon: 'search', perm: 'parts.view', mod: 'auto_parts', own: true },
      { to: '/parts/requests', label: t('طلبات القطع'), icon: 'truck', perm: 'parts.view', mod: 'auto_parts', own: true },
      { to: '/parts/cars', label: t('عربيات العملاء'), icon: 'car', perm: 'parts.view', mod: 'auto_parts', own: true },
      { to: '/parts/catalog', label: t('القطع والتوافق'), icon: 'tool', perm: 'parts.view', mod: 'auto_parts', own: true },
      { to: '/parts/setup', label: t('إعداد قطع الغيار'), icon: 'sliders', perm: 'parts.view', mod: 'auto_parts', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a vet clinic: the day's queue, the pets, boarding — its own work first
    { label: t('العيادة'), items: [
      { to: homeKind.value === 'vet' ? '/' : '/vet/today', label: t('دور النهارده'), icon: 'stethoscope', perm: 'vet.view', mod: 'vet_clinic', own: true },
      { to: '/pets', label: t('الحيوانات'), icon: 'paw', perm: 'vet.view', mod: 'vet_clinic', own: true },
      { to: '/boarding', label: t('الاستضافة'), icon: 'home', perm: 'vet.view', mod: 'vet_clinic', own: true },
      { to: '/appointments', label: t('المواعيد'), icon: 'calendar', perm: 'appointment.view', mod: 'appointments', own: true },
      { to: '/vet/setup', label: t('إعداد العيادة'), icon: 'sliders', perm: 'vet.view', mod: 'vet_clinic', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a perfume shop: the mixing counter is the heart of it
    { label: t('العطور'), items: [
      { to: homeKind.value === 'perfume' ? '/' : '/perfume/today', label: t('الرئيسية'), icon: 'home', perm: 'perfume.view', mod: 'perfume_bar', own: true },
      { to: '/perfume', label: t('تركيب عطر'), icon: 'sparkle', perm: 'perfume.mix', mod: 'perfume_bar', own: true },
      { to: '/perfume/setup', label: t('الروايح والأسعار'), icon: 'droplet', perm: 'perfume.view', mod: 'perfume_bar', own: true },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a laundry: the counter, the tickets, the work floor, the price list
    { label: t('المغسلة'), items: [
      { to: homeKind.value === 'laundry' ? '/' : '/laundry/today', label: t('الرئيسية'), icon: 'home', perm: 'laundry.view', mod: 'laundry' },
      { to: '/laundry/new', label: t('استلام جديد'), icon: 'plus', perm: 'laundry.counter', mod: 'laundry' },
      { to: '/laundry', label: t('التذاكر'), icon: 'receipt', perm: 'laundry.view', mod: 'laundry' },
      { to: '/laundry/work', label: t('الشغل'), icon: 'refresh', perm: 'laundry.view', mod: 'laundry' },
      { to: '/laundry/setup', label: t('الأسعار والإعداد'), icon: 'sliders', perm: 'laundry.manage|laundry.counter', mod: 'laundry' },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // an events hall: the month, the bookings, the setup
    { label: t('القاعة'), items: [
      { to: homeKind.value === 'events' ? '/' : '/events/today', label: t('الرئيسية'), icon: 'home', perm: 'events.view', mod: 'events_hall' },
      { to: '/events/calendar', label: t('التقويم'), icon: 'calendar', perm: 'events.view', mod: 'events_hall' },
      { to: '/events', label: t('الحجوزات'), icon: 'file', perm: 'events.view', mod: 'events_hall' },
      { to: '/events/setup', label: t('إعداد القاعة'), icon: 'sliders', perm: 'events.manage', mod: 'events_hall' },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // a rental shop: today's pickups and returns, the bookings, the pieces
    { label: t('التأجير'), items: [
      { to: homeKind.value === 'rental' ? '/' : '/rental', label: homeKind.value === 'rental' ? t('الرئيسية') : t('التأجير النهارده'), icon: homeKind.value === 'rental' ? 'home' : 'shirt', perm: 'rental.view', mod: 'rental' },
      { to: '/rentals', label: t('حجوزات التأجير'), icon: 'file', perm: 'rental.view', mod: 'rental' },
      { to: '/rentals/calendar', label: t('جدول القطع'), icon: 'calendar', perm: 'rental.view', mod: 'rental' },
      { to: '/rental-items', label: t('قطع التأجير'), icon: 'shirt', perm: 'rental.view', mod: 'rental' },
    ].filter((i) => !hasModule('stays') && (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) }, // a hotel has its own units menu above
    { label: nursery.value ? t('الزي والأدوات') : homeKind.value === 'events' ? t('المنتجات والخدمات') : t('المتجر'), items: [
      ...(homeKind.value ? [] : [{ to: '/', label: t('الرئيسية'), icon: 'home' }]),
      { to: '/products', label: nursery.value ? t('الزي والأدوات') : t('المنتجات والخدمات'), icon: 'box', perm: 'product.view' },
      { to: '/catalog', label: t('التصنيفات والوحدات'), icon: 'layers', perm: 'product.view' },
      { to: '/labels', label: t('الملصقات والأسعار'), icon: 'barcode', perm: 'product.view', mod: 'labels' },
      { to: '/signage', label: t('شاشة الأسعار والبوسترات'), icon: 'laptop', perm: 'product.view' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('البيع'), items: [
      { to: '/pos', label: t('الكاشير'), icon: 'cash', perm: 'pos.sell', mod: 'pos' },
      { to: '/floor', label: t('الصالة'), icon: 'coffee', perm: 'table.serve', mod: 'restaurant' },
      { to: '/kitchen', label: t('شاشة المطبخ'), icon: 'clock', perm: 'kitchen.view', mod: 'kitchen' },
      { to: '/production', label: t('الإنتاج اليومي'), icon: 'layers', perm: 'production.view', mod: 'production' },
      { to: '/sales', label: t('الفواتير'), icon: 'receipt', perm: 'pos.reprint', mod: 'pos' },
      { to: '/einvoice', label: t('الفاتورة الإلكترونية'), icon: 'shield', perm: 'settings.view', mod: 'e_invoice' },
      { to: '/kiosks', label: t('الأكشاك'), icon: 'barcode', perm: 'branch.view', mod: 'kiosk' },
      { to: '/restaurant', label: homeKind.value === 'bakery' ? t('الوصفات') : t('إعداد المطعم'), icon: 'sliders', perm: 'restaurant.manage', mod: 'modifiers|restaurant|kitchen|recipes' },
      { to: '/shifts', label: t('الورديات والخزنة'), icon: 'wallet', perm: 'cash.shift', mod: 'cash_register' },
      // on the Windows program the system is on this PC: losing the internet never stops the till, so no page about it
      ...(me.value?.edition === 'desktop' ? [] : [{ to: '/offline', label: t('الشغل من غير نت'), icon: 'wifi_off', perm: 'pos.reprint', mod: 'offline_pos' }]),
      { to: '/customers', label: nursery.value ? t('أولياء الأمور') : t('العملاء'), icon: nursery.value ? 'user' : 'users', perm: 'customer.view', mod: 'crm' },
      { to: '/loyalty', label: t('النقط والمستويات'), icon: 'star', perm: 'loyalty.manage', mod: 'loyalty' },
      { to: '/coupons', label: t('الكوبونات'), icon: 'tag', perm: 'promotion.manage', mod: 'promotions' },
      { to: '/promotions', label: t('العروض'), icon: 'percent', perm: 'promotion.manage', mod: 'promotions' },
      { to: '/feedback', label: t('صوت العميل'), icon: 'message', perm: 'customer.view', mod: 'reviews' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الطلبات'), items: [
      { to: '/orders', label: t('الطلبات'), icon: 'cart', perm: 'order.view', mod: 'online_store' },
      { to: '/chat-orders', label: t('طلبات الشات'), icon: 'whatsapp', perm: 'order.view', mod: 'chat_ordering' },
      { to: '/custom-orders', label: t('الطلبيات'), icon: 'gift', perm: 'order.view', mod: 'custom_orders' },
      { to: '/payments', label: t('المدفوعات الإلكترونية'), icon: 'wallet', perm: 'payment.view', mod: 'online_payments' },
      { to: '/driver', label: t('رحلاتي'), icon: 'truck', perm: 'delivery.perform', mod: 'delivery' },
      { to: '/mall', label: t('المول'), icon: 'building', perm: 'settings.view', mod: 'mall_mode' },
      { to: '/delivery', label: t('مناطق التوصيل'), icon: 'pin', perm: 'settings.view', mod: 'online_store' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الشراء والجملة'), items: [
      { to: '/suppliers', label: t('الموردون'), icon: 'building', perm: 'supplier.view', mod: 'suppliers' },
      { to: '/purchases', label: t('طلبات الشراء'), icon: 'truck', perm: 'supplier.view', mod: 'purchasing' },
      { to: '/supplier-returns', label: t('مرتجع للمورد'), icon: 'refresh', perm: 'supplier.view', mod: 'purchasing' },
      { to: '/price-lists', label: t('الجملة وقوائم الأسعار'), icon: 'tag', perm: 'product.view', mod: 'wholesale' },
      { to: '/rep', label: t('خط سيري'), icon: 'pin', perm: 'customer.view', mod: 'representatives' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الصالة الرياضية'), items: [
      { to: '/desk', label: t('الاستقبال'), icon: 'qr', perm: 'sports.desk', mod: 'sports_club' },
      { to: '/pitches', label: t('الملاعب'), icon: 'ball', perm: 'booking.manage|sports.desk', mod: 'facility_booking' },
      { to: '/classes', label: t('الحصص والأكاديميات'), icon: 'calendar', perm: 'class.manage|sports.desk', mod: 'classes' },
      { to: '/sports-setup', label: t('إعداد الصالة'), icon: 'sliders', perm: 'sports.manage', mod: 'sports_club' },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // used goods: a business of its own inside the shop, with its own devices, invoices, box and accounts
    { label: t('المستعمل'), items: [
      { to: '/used', label: t('لوحة المستعمل'), icon: 'overview', perm: 'used.view', mod: 'used_goods' },
      { to: '/used/devices', label: t('الأجهزة'), icon: 'phone', perm: 'used.view', mod: 'used_goods' },
      { to: '/used/buy', label: t('شراء جهاز'), icon: 'download', perm: 'used.buy', mod: 'used_goods' },
      { to: '/used/sell', label: t('بيع جهاز'), icon: 'cart', perm: 'used.sell', mod: 'used_goods' },
      { to: '/used/invoices', label: t('الفواتير'), icon: 'receipt', perm: 'used.view', mod: 'used_goods' },
      { to: '/used/cash', label: t('خزنة المستعمل'), icon: 'wallet', perm: 'used.view', mod: 'used_goods' },
      { to: '/used/people', label: t('الحسابات'), icon: 'users', perm: 'used.view', mod: 'used_goods' },
      { to: '/used/counts', label: t('الجرد'), icon: 'barcode', perm: 'used.count|used.approve', mod: 'used_goods' },
      { to: '/used/reports', label: t('التقارير'), icon: 'chart', perm: 'used.view', mod: 'used_goods' },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    // staff & attendance: every kind of shop
    { label: t('الموارد البشرية'), items: [
      { to: '/hr', label: t('الحضور النهارده'), icon: 'clock', perm: 'hr.view', mod: 'hr' },
      { to: '/hr/staff', label: t('الموظفين'), icon: 'users', perm: 'hr.view', mod: 'hr' },
      { to: '/hr/attendance', label: t('البصمات'), icon: 'camera', perm: 'hr.view', mod: 'hr' },
      { to: '/hr/leaves', label: t('الإجازات'), icon: 'calendar', perm: 'hr.view', mod: 'hr' },
      { to: '/hr/advances', label: t('السلف'), icon: 'wallet', perm: 'hr.advances|hr.pay', mod: 'hr' },
      { to: '/hr/payroll', label: t('المرتبات'), icon: 'cash', perm: 'hr.pay', mod: 'hr' },
      { to: '/hr/clock', label: t('شاشة الحضور'), icon: 'laptop', perm: 'hr.clock', mod: 'hr' },
      { to: '/hr/settings', label: t('إعدادات الحضور'), icon: 'sliders', perm: 'hr.manage', mod: 'hr' },
    ].filter((i) => (!i.perm || i.perm.split('|').some(can)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الخدمات'), items: [
      { to: '/today', label: t('اليوم'), icon: 'calendar', perm: 'appointment.view', mod: 'appointments' },
      { to: '/appointments', label: t('المواعيد'), icon: 'clock', perm: 'appointment.view', mod: 'appointments' },
      { to: '/queue', label: t('الدور'), icon: 'users', perm: 'appointment.view', mod: 'queue' },
      { to: '/packages', label: t('الباكدجات والعضويات'), icon: 'star', perm: 'membership.manage', mod: 'memberships' },
      { to: '/repairs', label: t('الصيانة'), icon: 'tool', perm: 'repair.view', mod: 'repairs' },
      { to: '/warranties', label: t('الضمانات'), icon: 'shield_check', perm: 'warranty.manage', mod: 'warranty' },
      ...(hasModule('used_goods') ? [] : [{ to: '/trade-ins', label: t('شراء المستعمل'), icon: 'package', perm: 'trade_in.manage', mod: 'trade_in' }]),
      { to: '/installments', label: t('التقسيط'), icon: 'credit_card', perm: 'customer.credit', mod: 'installments' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('التواصل'), items: [
      { to: '/whatsapp/messages', label: t('سجل الرسايل'), icon: 'send', perm: 'campaign.send', mod: 'whatsapp' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الذكاء التشغيلي'), items: [
      { to: '/analytics', label: t('التحليلات'), icon: 'activity', perm: 'report.view', mod: 'analytics' },
      { to: '/automation', label: t('الأتمتة'), icon: 'modules', perm: 'settings.view', mod: 'automation' },
      { to: '/risk', label: t('مؤشر المخاطر'), icon: 'shield', perm: 'report.view', mod: 'cashier_risk' },
      { to: '/auto-purchase', label: t('الطلب التلقائي'), icon: 'truck', perm: 'purchase.request', mod: 'auto_purchase' },
      { to: '/assistant', label: t('المساعد'), icon: 'sparkle', perm: 'report.view', mod: 'ai' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('المخزون'), items: [
      { to: '/stock', label: t('الأرصدة'), icon: 'box', perm: 'inventory.view', mod: 'inventory' },
      { to: '/stock/adjustments', label: t('التسويات'), icon: 'layers', perm: 'inventory.view', mod: 'inventory' },
      { to: '/stock/transfers', label: t('التحويلات'), icon: 'truck', perm: 'inventory.view', mod: 'warehouses' },
      { to: '/stock/counts', label: t('الجرد'), icon: 'clock', perm: 'inventory.count', mod: 'inventory' },
      { to: '/stock/expiry', label: t('الصلاحية'), icon: 'calendar', perm: 'inventory.view', mod: 'batches_expiry' },
      { to: '/stock/serials', label: t('السيريال و IMEI'), icon: 'hash', perm: 'inventory.view', mod: 'serials' },
      { to: '/stock/moves', label: t('دفتر الحركة'), icon: 'activity', perm: 'inventory.view', mod: 'inventory' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الربط البرمجي'), items: [
      { to: '/api-keys', label: t('مفاتيح الـ API'), icon: 'hash', perm: 'api.view', mod: 'api_access' },
      { to: '/webhooks', label: t('الـ Webhooks'), icon: 'send', perm: 'api.view', mod: 'api_access' },
    ].filter((i) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
    { label: t('الإدارة'), items: [
      { to: '/staff', label: t('الموظفون'), icon: 'users', perm: 'user.view' },
      { to: '/roles', label: t('الأدوار والصلاحيات'), icon: 'shield', perm: 'role.view' },
      { to: '/branches', label: t('الفروع والمخازن'), icon: 'store', perm: 'branch.view' },
      { to: '/modules', label: t('خصائص النظام'), icon: 'modules', perm: 'settings.view' },
      { to: '/settings', label: t('الإعدادات والهوية'), icon: 'settings', perm: 'settings.view' },
      { to: '/devices', label: t('الطابعة والإيصال'), icon: 'printer', perm: 'settings.view' },
      { to: '/settings/whatsapp', label: t('ربط الواتساب'), icon: 'whatsapp', perm: 'whatsapp.manage', mod: 'whatsapp' },
      { to: '/audit', label: t('سجل التدقيق'), icon: 'activity', perm: 'audit.view' },
    ].filter((i: any) => (!i.perm || can(i.perm)) && (!i.mod || hasModule(i.mod))) },
  ]);
  const tradeGroups = computed(() => { const hide = HIDE[homeKind.value] || []; return allGroups.value.map((g) => ({ ...g, items: g.items.filter((i: any) => i.own || !hide.includes(i.to)) })); });
  /** what the owner hid (Settings › «القايمة الجانبية»), for everyone in the business; the pages stay open by their address */
  const hidden = computed<string[]>(() => (me.value?.tenant?.menu_hidden || []).filter((p: string) => !MENU_LOCKED.includes(p)));
  const groups = computed(() => tradeGroups.value.map((g) => ({ ...g, items: g.items.filter((i: any) => !hidden.value.includes(i.to)) })));
  return { homeKind, tradeGroups, groups, hidden };
}
