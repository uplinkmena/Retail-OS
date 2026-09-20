import { t } from '../i18n';

/** The words the customer sees for each step, and the colour that goes with it. Shared by every shop screen. */
export const STATUS: Record<string, string> = {
  placed: t('استلمنا طلبك'), confirmed: t('اتأكد'), preparing: t('بيتجهز'), ready: t('جاهز'),
  out_for_delivery: t('في الطريق ليك'), completed: t('اتسلّم'), cancelled: t('اتلغى'),
};
export const TONE: Record<string, any> = {
  placed: 'warning', confirmed: 'info', preparing: 'info', ready: 'primary',
  out_for_delivery: 'accent', completed: 'success', cancelled: 'neutral',
};
/** The journey, in order, so a tracking screen can show what has happened and what is still coming. */
export const STEPS = ['placed', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed'];
