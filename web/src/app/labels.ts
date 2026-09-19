import { t } from '../i18n';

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
  'product.image_from_catalog': 'صورة من كتالوج UPLINK',
  'product.imported': 'استيراد أصناف',
  'category.created': 'إضافة تصنيف', 'category.updated': 'تعديل تصنيف', 'category.deleted': 'حذف تصنيف',
  'brand.created': 'إضافة ماركة', 'brand.updated': 'تعديل ماركة', 'brand.deleted': 'حذف ماركة',
  'unit.created': 'إضافة وحدة', 'unit.updated': 'تعديل وحدة',
  'tax_rate.created': 'إضافة نسبة ضريبة', 'tax_rate.updated': 'تعديل نسبة ضريبة',
  'catalog.settings_updated': 'تعديل إعدادات الكتالوج',
  'labels.printed': 'طباعة لافتات أسعار',
};
export function actionLabel(a: string) { return ACTIONS[a] ? t(ACTIONS[a]) : a; }
export const ACTION_OPTIONS = Object.entries(ACTIONS).map(([value, label]) => ({ value, label: t(label) }));

const REASONS: Record<string, string> = {
  unknown_user: 'اسم مستخدم غير موجود', bad_password: 'كلمة مرور خاطئة', bad_password_locked: 'كلمة مرور خاطئة وتم القفل مؤقتًا', disabled: 'حساب موقوف',
};
export function reasonLabel(r?: string | null) { return r ? (REASONS[r] ? t(REASONS[r]) : r) : ''; }

export const LOOK_NAMES: Record<string, string> = { wardiya: t('الوردية'), raff: t('الرف'), souq: t('السوق') };
