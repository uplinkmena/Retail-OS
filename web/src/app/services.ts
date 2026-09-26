import { t } from '../i18n';

/** The words and colours every service screen uses, in one place so they never drift apart. */
export const APPT_STATUS: Record<string, string> = {
  booked: t('محجوز'), confirmed: t('مؤكد'), arrived: t('وصل'), in_progress: t('بيتعمل'),
  done: t('خلص'), no_show: t('ماجاش'), cancelled: t('اتلغى'),
};
export const APPT_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  booked: 'info', confirmed: 'info', arrived: 'warning', in_progress: 'warning',
  done: 'success', no_show: 'danger', cancelled: 'neutral',
};
export const QUEUE_STATUS: Record<string, string> = {
  waiting: t('مستني'), called: t('اتنادى عليه'), serving: t('بيتعمل'), done: t('خلص'), left: t('مشي'),
};
export const REPAIR_STATUS: Record<string, string> = {
  received: t('استلمناه'), diagnosing: t('بيتفحص'), waiting_approval: t('مستني موافقة العميل'), approved: t('العميل وافق'),
  declined: t('العميل رفض'), repairing: t('بيتصلّح'), ready: t('جاهز للتسليم'), delivered: t('اتسلّم'),
  irreparable: t('مايتصلّحش'), cancelled: t('اتلغى'),
};
export const REPAIR_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  received: 'neutral', diagnosing: 'info', waiting_approval: 'warning', approved: 'info', declined: 'danger',
  repairing: 'info', ready: 'success', delivered: 'success', irreparable: 'danger', cancelled: 'neutral',
};
export const GRADE: Record<string, string> = {
  new: t('جديد'), excellent: t('ممتاز'), good: t('كويس'), fair: t('مقبول'), poor: t('ضعيف'), parts: t('قطع غيار'),
};
export const TRADE_STATUS: Record<string, string> = {
  quoted: t('اتقيّم'), accepted: t('العميل وافق'), rejected: t('العميل رفض'), received: t('استلمناه'), cancelled: t('اتلغى'),
};
export const WEEKDAYS = [t('الأحد'), t('الاتنين'), t('التلات'), t('الأربع'), t('الخميس'), t('الجمعة'), t('السبت')];
