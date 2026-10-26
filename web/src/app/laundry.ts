import { t } from '../i18n';

/** The laundry's words, shared by every screen: services, stages, statuses — short and the same everywhere. */
export const SERVICE = (): Record<string, string> => ({ wash_iron: t('غسيل ومكوى'), iron: t('مكوى بس'), dry: t('دراي كلين'), wash: t('غسيل بس') });
export const SERVICE_KEYS = ['wash_iron', 'iron', 'dry', 'wash'] as const;
export const STAGE = (): Record<string, string> => ({ received: t('استلام'), washing: t('غسيل'), ironing: t('مكوى'), ready: t('جاهزة'), delivered: t('اتسلّمت'), cancelled: t('اتلغت') });
export const STAGE_TONE: Record<string, any> = { received: 'neutral', washing: 'info', ironing: 'accent', ready: 'success', delivered: 'neutral', cancelled: 'neutral' };
export const STATUS = (): Record<string, string> => ({ request: t('طلب استلام من البيت'), received: t('في الشغل'), ready: t('جاهزة'), delivered: t('اتسلّمت'), cancelled: t('اتلغت') });
export const STATUS_TONE: Record<string, any> = { request: 'info', received: 'warning', ready: 'success', delivered: 'neutral', cancelled: 'neutral' };
export const UNIT = (): Record<string, string> => ({ piece: t('قطعة'), sqm: t('متر'), kg: t('كيلو') });
export const METHODS = () => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('فيزا') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل / إنستاباي') }];
export const methodText = (m: string) => METHODS().find((x) => x.value === m)?.label || m;
