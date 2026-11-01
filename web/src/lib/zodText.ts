/**
 * What a rejected form says.
 *
 * The server answers a bad request with the list of what was wrong (zod's issues). The screen used to show only «بيانات الطلب غير صحيحة»,
 * which tells a shop owner nothing about which box. This names the box and says what is wrong with it, in plain words.
 * Pure on purpose: the translator is handed in, so a test can run it without a browser.
 */
export type Issue = { code?: string; path?: (string | number)[]; message?: string; type?: string; minimum?: number; maximum?: number; expected?: string; received?: string; validation?: string };
type T = (key: string, args?: any[]) => string;

/** The box a path points at, by the last word in the path. A word not listed is shown as it is. */
export const FIELD_AR: Record<string, string> = {
  name: 'الاسم', name_en: 'الاسم بالإنجليزي', description: 'الوصف', sku: 'كود الصنف (SKU)', price: 'السعر', cost: 'التكلفة', wholesale_price: 'سعر الجملة',
  barcodes: 'الباركود', barcode: 'الباركود', category_id: 'التصنيف', brand_id: 'الماركة', base_unit_id: 'الوحدة الأساسية', unit_id: 'الوحدة', tax_rate_id: 'الضريبة',
  factor: 'العدد', scale_plu: 'كود الميزان (PLU)', warranty_months: 'الضمان', duration_minutes: 'مدة الخدمة', phone: 'الموبايل', email: 'الإيميل',
  username: 'اسم المستخدم', password: 'كلمة السر', qty: 'الكمية', quantity: 'الكمية', amount: 'المبلغ', note: 'الملاحظة', notes: 'الملاحظات', address: 'العنوان',
  city: 'المدينة', credit_limit: 'حد الآجل', tax_number: 'الرقم الضريبي', legal_name: 'الاسم القانوني', reason: 'السبب', title: 'العنوان', code: 'الكود',
  date: 'التاريخ', status: 'الحالة', variants: 'النسخ', units: 'الوحدات', lines: 'البنود', warehouse_id: 'المخزن', branch_id: 'الفرع', customer_id: 'العميل',
  supplier_id: 'المورد', register_id: 'نقطة البيع', opening_float: 'رصيد أول الوردية',
};

/** Why one box was refused. The wording of every case is a short sentence a shop owner would say. */
export function issueReason(i: Issue, t: T): string {
  switch (i.code) {
    case 'invalid_type':
      if (i.received === 'undefined' || i.received === 'null') return t('مطلوب');
      return i.expected === 'number' ? t('لازم يكون رقم') : i.expected === 'string' ? t('لازم يكون كلام') : i.expected === 'boolean' ? t('اختيار مش صحيح') : t('القيمة مش صحيحة');
    case 'too_small':
      if (i.type === 'string') return (i.minimum ?? 1) <= 1 ? t('مطلوب') : t('لازم يكون {0} حروف على الأقل', [i.minimum]);
      if (i.type === 'number') return t('لازم يكون {0} أو أكتر', [i.minimum]);
      return t('اختار واحد على الأقل');
    case 'too_big':
      if (i.type === 'string') return t('طويل أوي، أقصى {0} حرف', [i.maximum]);
      if (i.type === 'number') return t('كبير أوي، أقصى {0}', [i.maximum]);
      return t('كتير أوي، أقصى {0}', [i.maximum]);
    case 'invalid_string':
      return i.validation === 'uuid' ? t('اختار من القايمة') : i.validation === 'email' ? t('الإيميل مش صحيح') : t('الصيغة مش صحيحة');
    case 'invalid_enum_value':
    case 'invalid_literal':
      return t('اختيار مش صحيح');
    default:
      return t('القيمة مش صحيحة');
  }
}

/** «الباركود»: لازم يكون 3 حروف على الأقل — the first three problems, or null when the server sent none. */
export function zodText(issues: Issue[] | undefined | null, t: T): string | null {
  if (!Array.isArray(issues) || !issues.length) return null;
  const parts = issues.slice(0, 3).map((i) => {
    const last = [...(i.path || [])].reverse().find((p) => typeof p === 'string') as string | undefined;
    const label = last ? (FIELD_AR[last] ? t(FIELD_AR[last]) : last) : '';
    return `${label ? `«${label}»: ` : ''}${issueReason(i, t)}`;
  });
  return parts.join(' — ') + (issues.length > 3 ? ' …' : '');
}
