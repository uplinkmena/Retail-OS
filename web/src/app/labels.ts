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
};
export function actionLabel(a: string) { return ACTIONS[a] ? t(ACTIONS[a]) : a; }
export const ACTION_OPTIONS = Object.entries(ACTIONS).map(([value, label]) => ({ value, label: t(label) }));

const REASONS: Record<string, string> = {
  unknown_user: 'اسم مستخدم غير موجود', bad_password: 'كلمة مرور خاطئة', bad_password_locked: 'كلمة مرور خاطئة وتم القفل مؤقتًا', disabled: 'حساب موقوف',
};
export function reasonLabel(r?: string | null) { return r ? (REASONS[r] ? t(REASONS[r]) : r) : ''; }

export const LOOK_NAMES: Record<string, string> = { wardiya: 'الوردية', raff: 'الرف', souq: 'السوق' };
