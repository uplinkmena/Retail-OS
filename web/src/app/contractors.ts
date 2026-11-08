import { t } from '../i18n';

/** Words the contractor screens share (building materials and timber). */
export const QUOTE_STATUS = () => ({ draft: t('مسودة'), sent: t('اتبعت'), converted: t('اتحوّل فاتورة'), cancelled: t('اتلغى') } as Record<string, string>);
export const QUOTE_TONE: Record<string, any> = { draft: 'neutral', sent: 'info', converted: 'success', cancelled: 'danger' };
export const TRIP_STATUS = () => ({ scheduled: t('متجهزة'), on_way: t('في الطريق'), delivered: t('اتسلّمت'), cancelled: t('اتلغت') } as Record<string, string>);
export const TRIP_TONE: Record<string, any> = { scheduled: 'warning', on_way: 'info', delivered: 'success', cancelled: 'danger' };
export const toNum = (s: any) => { const v = Number(String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.')); return Number.isFinite(v) ? v : 0; };
/** A wa.me link with the text, for the shop's own WhatsApp on the PC or the phone. */
export function waLink(phone: string | null | undefined, text: string): string {
  let p = String(phone || '').replace(/\D/g, '');
  if (p.startsWith('0')) p = '2' + p;
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}
/** A line a quote screen can be handed from another screen (the timber calculator): kept for one hop. */
export const PENDING_KEY = 'ros.quote.pending';
