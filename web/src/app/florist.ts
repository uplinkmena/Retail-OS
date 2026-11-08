import { t } from '../i18n';

/** Words the florist's screens share. */
export const FL_STATUS = () => ({ new: t('جديد'), preparing: t('بيتجهز'), ready: t('جاهز'), out: t('في الطريق'), delivered: t('اتسلّم'), cancelled: t('اتلغى') } as Record<string, string>);
export const FL_TONE: Record<string, any> = { new: 'warning', preparing: 'info', ready: 'primary', out: 'info', delivered: 'success', cancelled: 'danger' };
/** The next step a button takes an order to, and its words. */
export function nextStep(o: any): { to: string; label: string } | null {
  if (o.status === 'new') return { to: 'preparing', label: t('ابدأ التجهيز') };
  if (o.status === 'preparing') return { to: 'ready', label: t('جاهز') };
  if (o.status === 'ready') return o.pickup ? { to: 'delivered', label: t('اتسلّم في المحل') } : { to: 'out', label: t('طلع للتوصيل') };
  if (o.status === 'out') return { to: 'delivered', label: t('اتسلّم') };
  return null;
}
export const MONTHS = () => [t('يناير'), t('فبراير'), t('مارس'), t('أبريل'), t('مايو'), t('يونيو'), t('يوليو'), t('أغسطس'), t('سبتمبر'), t('أكتوبر'), t('نوفمبر'), t('ديسمبر')];
