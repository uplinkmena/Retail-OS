import { LookKey } from './themes';
import { withDependencies } from './modules';

/**
 * Business templates: one core engine, configured per kind of business.
 * A template decides the starting modules, roles, look, units and behaviour. After onboarding the store
 * owns its configuration and can change any of it; switching template later only re-applies modules.
 */
export type BusinessTemplate = {
  code: string; ar: string; en: string; desc: string; icon: string; look: LookKey;
  modules: string[]; roles: string[]; units: string[];
  settings: { sells_products: boolean; sells_services: boolean; sell_by_weight: boolean; track_expiry: boolean; track_serials: boolean; appointments: boolean; repairs: boolean; tax_inclusive: boolean };
  categories: string[];
};

const S = (o: Partial<BusinessTemplate['settings']>): BusinessTemplate['settings'] => ({ sells_products: true, sells_services: false, sell_by_weight: false, track_expiry: false, track_serials: false, appointments: false, repairs: false, tax_inclusive: true, ...o });

const RAW: BusinessTemplate[] = [
  { code: 'SUPERMARKET', ar: 'سوبر ماركت', en: 'Supermarket', icon: 'cart', look: 'wardiya',
    desc: 'كاشير سريع بالباركود والميزان، صلاحية وتشغيلات، عروض، طلبات من البيت بتوصيل أو استلام.',
    modules: ['pos', 'cash_register', 'customer_display', 'approvals', 'inventory', 'warehouses', 'weights', 'batches_expiry', 'labels', 'promotions', 'crm', 'credit_accounts', 'loyalty', 'rewards', 'reviews', 'customer_requests', 'back_in_stock', 'online_store', 'pickup', 'delivery', 'recurring_orders', 'whatsapp', 'owner_daily_report', 'suppliers', 'purchasing', 'representatives', 'multi_branch', 'smart_alerts', 'analytics', 'cashier_risk'],
    roles: ['owner', 'manager', 'branch_manager', 'cashier', 'inventory_manager', 'accountant', 'delivery_agent', 'representative'],
    units: ['piece', 'box', 'carton', 'pack', 'bottle', 'kg', 'gram', 'liter'], settings: S({ sell_by_weight: true, track_expiry: true }),
    categories: ['بقالة جافة', 'ألبان وأجبان', 'مشروبات', 'منظفات', 'خضار وفاكهة', 'مخبوزات', 'لحوم ودواجن', 'مجمدات'] },
  { code: 'GROCERY', ar: 'بقالة', en: 'Grocery', icon: 'basket', look: 'souq',
    desc: 'بقالة الحي: بيع سريع، وزن، دفتر آجل، طلبات واتساب وتوصيل قريب.',
    modules: ['pos', 'cash_register', 'inventory', 'weights', 'batches_expiry', 'labels', 'crm', 'credit_accounts', 'loyalty', 'online_store', 'pickup', 'delivery', 'whatsapp', 'owner_daily_report', 'suppliers', 'purchasing'],
    roles: ['owner', 'cashier', 'delivery_agent'],
    units: ['piece', 'pack', 'carton', 'kg', 'gram', 'liter', 'bottle'], settings: S({ sell_by_weight: true, track_expiry: true }),
    categories: ['بقالة', 'ألبان', 'مشروبات', 'منظفات', 'حلويات وسناكس'] },
  { code: 'ROASTERY', ar: 'محمصة ومكسرات', en: 'Roastery & nuts', icon: 'coffee', look: 'souq',
    desc: 'بيع بالوزن وخلطات، صلاحية، جملة وقطاعي، طلبات وتوصيل.',
    modules: ['pos', 'cash_register', 'customer_display', 'inventory', 'weights', 'batches_expiry', 'labels', 'variants', 'promotions', 'crm', 'credit_accounts', 'loyalty', 'rewards', 'online_store', 'pickup', 'delivery', 'whatsapp', 'suppliers', 'purchasing', 'wholesale'],
    roles: ['owner', 'manager', 'cashier', 'delivery_agent'],
    units: ['kg', 'gram', 'pack', 'box', 'piece'], settings: S({ sell_by_weight: true, track_expiry: true }),
    categories: ['بن', 'مكسرات', 'لب وتسالي', 'توابل وبهارات', 'حلويات', 'شاي وأعشاب'] },
  { code: 'FASHION', ar: 'ملابس وأحذية', en: 'Fashion & shoes', icon: 'shirt', look: 'raff',
    desc: 'مقاسات وألوان لكل صنف، صور، استبدال، عروض، الرف اللانهائي بين الفروع.',
    modules: ['pos', 'cash_register', 'customer_display', 'approvals', 'inventory', 'warehouses', 'variants', 'labels', 'promotions', 'crm', 'loyalty', 'rewards', 'referrals', 'reviews', 'back_in_stock', 'online_store', 'pickup', 'delivery', 'whatsapp', 'suppliers', 'purchasing', 'multi_branch', 'endless_aisle', 'analytics'],
    roles: ['owner', 'manager', 'branch_manager', 'cashier', 'sales', 'inventory_manager'],
    units: ['piece', 'pack', 'box'], settings: S({}),
    categories: ['رجالي', 'حريمي', 'أطفال', 'أحذية', 'شنط وإكسسوارات'] },
  { code: 'ELECTRONICS', ar: 'إلكترونيات وموبايلات', en: 'Electronics & phones', icon: 'phone', look: 'raff',
    desc: 'سيريال وIMEI، ضمان، تقسيط وآجل، شراء المستعمل، إكسسوارات مقترحة.',
    modules: ['pos', 'cash_register', 'customer_display', 'approvals', 'inventory', 'warehouses', 'serials', 'variants', 'labels', 'warranty', 'trade_in', 'installments', 'credit_accounts', 'promotions', 'crm', 'loyalty', 'reviews', 'online_store', 'pickup', 'delivery', 'whatsapp', 'suppliers', 'purchasing', 'multi_branch'],
    roles: ['owner', 'manager', 'cashier', 'sales', 'inventory_manager', 'accountant'],
    units: ['piece', 'box', 'pack'], settings: S({ track_serials: true, tax_inclusive: true }),
    categories: ['موبايلات', 'تابلت', 'لابتوب', 'إكسسوارات', 'سماعات', 'شواحن وكابلات'] },
  { code: 'MOBILE_REPAIR', ar: 'صيانة موبايلات', en: 'Phone repair', icon: 'tool', look: 'wardiya',
    desc: 'تذكرة صيانة بالـ IMEI، تشخيص وموافقة العميل، قطع غيار، ضمان، رسالة «جهازك جاهز».',
    modules: ['pos', 'cash_register', 'inventory', 'serials', 'services', 'repairs', 'warranty', 'appointments', 'trade_in', 'crm', 'reviews', 'whatsapp', 'suppliers', 'purchasing'],
    roles: ['owner', 'manager', 'cashier', 'technician'],
    units: ['piece', 'service', 'hour'], settings: S({ sells_services: true, track_serials: true, repairs: true }),
    categories: ['شاشات', 'بطاريات', 'سوفت وير', 'قطع غيار', 'إكسسوارات'] },
  { code: 'COMPUTER_SERVICE', ar: 'شركة كمبيوتر وصيانة', en: 'Computer company & service', icon: 'laptop', look: 'wardiya',
    desc: 'بيع أجهزة بالسيريال، صيانة وضمان، عقود وخدمات، مناديب وجملة، موافقات.',
    modules: ['pos', 'cash_register', 'approvals', 'inventory', 'warehouses', 'serials', 'services', 'repairs', 'warranty', 'appointments', 'credit_accounts', 'installments', 'crm', 'reviews', 'whatsapp', 'suppliers', 'purchasing', 'representatives', 'wholesale', 'multi_branch', 'analytics'],
    roles: ['owner', 'manager', 'cashier', 'sales', 'technician', 'accountant', 'representative', 'support_agent'],
    units: ['piece', 'box', 'service', 'hour'], settings: S({ sells_services: true, track_serials: true, repairs: true }),
    categories: ['أجهزة كمبيوتر', 'لابتوب', 'طابعات', 'شبكات', 'قطع غيار', 'برامج وخدمات'] },
  { code: 'SALON', ar: 'صالون تجميل وسبا', en: 'Beauty salon & spa', icon: 'sparkle', look: 'raff',
    desc: 'مواعيد بالموظفة والخدمة، باقات واشتراكات، عمولات، تذكير واتساب، تقييم.',
    modules: ['pos', 'cash_register', 'services', 'appointments', 'queue', 'memberships', 'inventory', 'crm', 'loyalty', 'rewards', 'referrals', 'reviews', 'promotions', 'whatsapp', 'owner_daily_report'],
    roles: ['owner', 'manager', 'cashier', 'stylist'],
    units: ['session', 'service', 'piece'], settings: S({ sells_services: true, appointments: true }),
    categories: ['شعر', 'بشرة', 'أظافر', 'مكياج', 'منتجات'] },
  { code: 'BARBER', ar: 'حلاق', en: 'Barber shop', icon: 'scissors', look: 'souq',
    desc: 'دور انتظار وحجز، خدمات بمدة، باقات، تذكير «دورك قرّب» على واتساب.',
    modules: ['pos', 'cash_register', 'services', 'appointments', 'queue', 'memberships', 'crm', 'loyalty', 'reviews', 'whatsapp'],
    roles: ['owner', 'cashier', 'stylist'],
    units: ['session', 'service', 'piece'], settings: S({ sells_services: true, appointments: true }),
    categories: ['حلاقة', 'دقن', 'عناية', 'منتجات'] },
  { code: 'RESTAURANT', ar: 'مطعم وكافيه', en: 'Restaurant & café', icon: 'coffee', look: 'wardiya',
    desc: 'منيو باختيارات وإضافات، صالة بترابيزات وتقسيم حساب، شاشة مطبخ، وصفات بتخصم الخامات وتكلفة كل طبق، وتيك أواي ودليفري وطلب بالشات.',
    modules: ['pos', 'cash_register', 'modifiers', 'restaurant', 'kitchen', 'recipes', 'inventory', 'crm', 'loyalty', 'promotions', 'reviews', 'online_store', 'pickup', 'delivery', 'whatsapp', 'chat_ordering', 'owner_daily_report', 'suppliers', 'purchasing', 'analytics', 'smart_alerts'],
    roles: ['owner', 'manager', 'captain', 'cashier', 'waiter', 'chef', 'inventory_manager', 'delivery_agent'],
    units: ['piece', 'kg', 'gram', 'liter', 'bottle', 'box', 'pack'], settings: S({ track_expiry: true }),
    categories: ['المشويات', 'السندوتشات', 'الأطباق الرئيسية', 'السلطات والمقبلات', 'المشروبات الساخنة', 'المشروبات الباردة', 'الحلو', 'خامات المطبخ'] },
  { code: 'SWEETS', ar: 'حلواني وهريسة', en: 'Sweets & pastry', icon: 'gift', look: 'souq',
    desc: 'بيع بالقطعة والكيلو والصينية، طلبيات تورت بميعاد وعربون وتذكير، إنتاج يومي من الوصفات بتكلفته وصلاحيته، وهالك آخر اليوم بضغطة.',
    modules: ['pos', 'cash_register', 'inventory', 'weights', 'batches_expiry', 'labels', 'recipes', 'production', 'custom_orders', 'modifiers', 'kitchen', 'crm', 'loyalty', 'promotions', 'reviews', 'online_store', 'pickup', 'delivery', 'whatsapp', 'chat_ordering', 'owner_daily_report', 'suppliers', 'purchasing', 'analytics', 'smart_alerts'],
    roles: ['owner', 'manager', 'cashier', 'baker', 'inventory_manager', 'delivery_agent'],
    units: ['piece', 'kg', 'gram', 'tray', 'box', 'liter', 'pack'], settings: S({ sell_by_weight: true, track_expiry: true }),
    categories: ['هريسة وبسبوسة', 'حلويات شرقية', 'حلويات غربية', 'تورت', 'مخبوزات', 'شيكولاتة وهدايا', 'خامات الإنتاج'] },
  { code: 'SPORTS_CLUB', ar: 'صالة ألعاب رياضية', en: 'Sports complex', icon: 'dumbbell', look: 'wardiya',
    desc: 'جيم وملاعب كرة وألعاب قتالية في مكان واحد: اشتراكات وكارت عضو على الموبايل، دخول من الباب، حجز ملاعب بسعر نهاري وليلي وعربون، حصص وأكاديميات أطفال بالحضور والأحزمة، وحساب المدربين.',
    modules: ['pos', 'cash_register', 'crm', 'memberships', 'sports_club', 'facility_booking', 'classes', 'whatsapp', 'online_store', 'loyalty', 'promotions', 'inventory', 'analytics', 'owner_daily_report'],
    roles: ['owner', 'manager', 'receptionist', 'coach', 'cashier'],
    units: ['piece', 'session', 'hour', 'bottle'], settings: S({ sells_services: true }),
    categories: ['مكملات غذائية', 'مشروبات', 'ملابس ومعدات'] },
  { code: 'NURSERY', ar: 'حضانة', en: 'Nursery', icon: 'baby', look: 'raff',
    desc: 'حضانة أطفال: ملف لكل طفل بالحساسية والأدوية، بوابة بتسلّم الطفل لحد من قائمته بس، يوم الطفل بالصور لولي الأمر، حوادث بموافقة، مصروفات شهرية بخصم إخوات، باص بمحطات، وتطبيق لولي الأمر.',
    modules: ['pos', 'cash_register', 'crm', 'whatsapp', 'online_store', 'nursery', 'nursery_fees', 'nursery_bus', 'inventory', 'analytics', 'owner_daily_report'],
    roles: ['owner', 'manager', 'nursery_admin', 'teacher', 'gate_officer', 'bus_supervisor', 'accountant'],
    units: ['piece', 'service', 'pack'], settings: S({ sells_services: true }),
    categories: ['الزي', 'كتب وأدوات', 'أنشطة ورحلات'] },
  { code: 'GENERAL_RETAIL', ar: 'محل تجاري عام', en: 'General retail', icon: 'store', look: 'raff',
    desc: 'بيع ومخزون وعملاء وآجل وطلبات من البيت، تبدأ بسيط وتكبر.',
    modules: ['pos', 'cash_register', 'inventory', 'labels', 'promotions', 'crm', 'credit_accounts', 'loyalty', 'online_store', 'pickup', 'delivery', 'whatsapp', 'suppliers', 'purchasing'],
    roles: ['owner', 'manager', 'cashier'],
    units: ['piece', 'box', 'carton', 'pack', 'kg', 'liter', 'meter'], settings: S({}),
    categories: ['عام'] },
  { code: 'ENTERPRISE_RETAIL', ar: 'سلسلة فروع أو مول كبير', en: 'Retail chain / mall', icon: 'building', look: 'wardiya',
    desc: 'فروع ومخازن كثيرة، شراء مركزي، توجيه الطلبات، موافقات، تحليلات مجمّعة وربط API.',
    modules: ['pos', 'cash_register', 'customer_display', 'approvals', 'offline_pos', 'inventory', 'warehouses', 'variants', 'weights', 'batches_expiry', 'serials', 'labels', 'promotions', 'crm', 'credit_accounts', 'loyalty', 'rewards', 'referrals', 'reviews', 'customer_requests', 'online_store', 'pickup', 'delivery', 'whatsapp', 'owner_daily_report', 'suppliers', 'purchasing', 'representatives', 'wholesale', 'multi_branch', 'orchestration', 'endless_aisle', 'analytics', 'smart_alerts', 'automation', 'auto_purchase', 'cashier_risk', 'api_access', 'e_invoice'],
    roles: ['owner', 'manager', 'branch_manager', 'cashier', 'sales', 'inventory_manager', 'accountant', 'delivery_agent', 'representative', 'support_agent'],
    units: ['piece', 'box', 'carton', 'pack', 'bottle', 'kg', 'gram', 'liter', 'meter'], settings: S({ track_expiry: true }),
    categories: ['عام'] },
  { code: 'CUSTOM', ar: 'مخصص', en: 'Custom', icon: 'sliders', look: 'wardiya',
    desc: 'ابدأ بالأساسيات (كاشير ومخزون وعملاء) واختار باقي الخصائص بنفسك.',
    modules: ['pos', 'cash_register', 'inventory', 'crm'],
    roles: ['owner', 'manager', 'cashier'],
    units: ['piece', 'box', 'carton', 'pack', 'kg', 'gram', 'liter', 'meter', 'hour', 'session', 'service'], settings: S({}),
    categories: ['عام'] },
];

/** Templates with their module lists closed over dependencies (so a template can never enable a module without what it needs). */
export const TEMPLATES: BusinessTemplate[] = RAW.map((t) => ({ ...t, modules: withDependencies(t.modules) }));
export const templateByCode = (c: string) => TEMPLATES.find((t) => t.code === c);
