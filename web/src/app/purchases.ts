import { t } from '../i18n';

/** The words and the colours a purchase order is shown in — one list, so every screen says the same thing. */
export const PO_STATUS: Record<string, string> = {
  draft: t('مسودة'),
  sent: t('اتبعت للمورد'),
  confirmed: t('المورد وافق'),
  declined: t('المورد اعتذر'),
  receiving: t('وصل جزء منه'),
  received: t('استلمناه'),
  closed: t('اتقفل'),
  cancelled: t('اتلغى'),
};
export const PO_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral', sent: 'info', confirmed: 'success', declined: 'danger',
  receiving: 'warning', received: 'success', closed: 'neutral', cancelled: 'danger',
};
/** The stages an order is still alive in — the ones a buyer has something left to do about. */
export const PO_OPEN = ['draft', 'sent', 'confirmed', 'receiving'];
