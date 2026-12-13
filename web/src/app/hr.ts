import { computed, ref } from 'vue';
import { api } from '../api';
import { t } from '../i18n';

/** Words and small helpers shared by the staff & attendance pages. */
export const HR_STATUS: Record<string, string> = {
  in: t('موجود'), late_in: t('موجود · اتأخر'), out: t('مشي'), absent: t('غايب'), not_yet: t('لسه مجاش'), off: t('يوم راحته'),
  holiday: t('إجازة رسمية'), leave: t('في إجازة'), off_worked: t('اشتغل يوم راحته'), missing_out: t('مفيش انصراف'),
};
export const HR_TONE: Record<string, any> = {
  in: 'success', late_in: 'warning', out: 'neutral', absent: 'danger', not_yet: 'info', off: 'neutral', holiday: 'neutral', leave: 'info', off_worked: 'accent', missing_out: 'warning',
};
export const LEAVE_KIND: Record<string, string> = { annual: t('اعتيادي'), casual: t('عارضة'), sick: t('مرضي'), unpaid: t('بدون مرتب'), other: t('أخرى') };
export const LEAVE_STATUS: Record<string, string> = { pending: t('مستني الرد'), approved: t('موافق عليها'), rejected: t('مرفوضة'), cancelled: t('اتلغت') };
export const LEAVE_TONE: Record<string, any> = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
export const ADV_STATUS: Record<string, string> = { open: t('عليه باقي'), done: t('اتسددت'), cancelled: t('اتلغت') };
export const ADV_TONE: Record<string, any> = { open: 'warning', done: 'success', cancelled: 'neutral' };
export const ADV_MOVE: Record<string, string> = { paid_out: t('اتصرفت'), repaid: t('سداد'), deducted: t('اتخصمت من المرتب'), cancelled: t('اتلغت') };
export const SOURCE: Record<string, string> = { screen: t('شاشة المحل'), phone: t('الموبايل'), device: t('جهاز البصمة'), manual: t('بإيد المدير') };
export const SOURCE_ICON: Record<string, string> = { screen: 'laptop', phone: 'phone', device: 'activity', manual: 'edit' };
export const FLAG: Record<string, string> = { no_photo: t('من غير صورة'), typed: t('اتكتبت بالإيد') };
export const NETWORK: Record<string, string> = { lan: t('شبكة المحل'), shop: t('نت المحل'), other: t('نت تاني') };
export const WEEKDAYS = [t('الأحد'), t('الاتنين'), t('التلات'), t('الأربع'), t('الخميس'), t('الجمعة'), t('السبت')];
export const options = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

/** «7 س 45 د», «20 د». */
export function fmtMinutes(m: number | null | undefined): string {
  const v = Math.max(0, Math.round(Number(m) || 0));
  if (v < 60) return t('{0} د', [v]);
  const h = Math.floor(v / 60), r = v % 60;
  return r ? t('{0} س {1} د', [h, r]) : t('{0} س', [h]);
}
/** «09:30» → «9:30 ص». */
export function time12(hm?: string | null): string {
  if (!hm) return '—';
  const [h, m] = hm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? t('ص') : t('م')}`;
}
export const shiftText = (e: { shift_start: string; shift_end: string }) => `${time12(e.shift_start)} – ${time12(e.shift_end)}`;
export const daysOffText = (d: number[]) => (d?.length ? d.map((x) => WEEKDAYS[x]).join('، ') : t('مفيش'));
export const initials = (name: string) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('');

/** Branches the signed-in person may pick (staff pages filter by one, or show all). */
const branches = ref<any[]>([]); let loaded: Promise<void> | null = null;
export function useHrBranches() {
  if (!loaded) loaded = api.get('/api/v1/branches').then((r: any) => { branches.value = (r.branches || []).filter((b: any) => b.status !== 'inactive'); }).catch(() => { branches.value = []; });
  const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
  return { branches, branchOptions, ready: () => loaded! };
}
