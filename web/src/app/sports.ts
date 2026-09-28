import { t } from '../i18n';

/** Words the sports screens share. */
export const SUB_STATUS: Record<string, string> = { active: t('شغّال'), frozen: t('متجمّد'), used_up: t('خلصت جلساته'), expired: t('خلص'), cancelled: t('اتلغى') };
export const SUB_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = { active: 'success', frozen: 'info', used_up: 'warning', expired: 'neutral', cancelled: 'neutral' };
export const BOOKING_STATUS: Record<string, string> = { booked: t('محجوز'), arrived: t('وصل'), done: t('اتحاسب'), no_show: t('ماجاش'), cancelled: t('اتلغى') };
export const BOOKING_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = { booked: 'info', arrived: 'warning', done: 'success', no_show: 'danger', cancelled: 'neutral' };
export const PAY_METHODS = [{ key: 'cash', label: t('كاش') }, { key: 'card', label: t('فيزا') }, { key: 'wallet', label: t('محفظة') }, { key: 'transfer', label: t('تحويل') }];
export const planKind = (p: { kind: string; sessions?: number | null; validity_days?: number | null }) =>
  p.kind === 'period' ? t('{0} يوم', [p.validity_days]) : t('{0} حصة', [p.sessions]) + (p.validity_days ? ` · ${t('خلال {0} يوم', [p.validity_days])}` : '');
