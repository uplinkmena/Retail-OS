import { t } from '../i18n';

/** The wallets desk's words: each kind of wallet, each operation, and what the cashier hands over or takes. */
export const KINDS = () => [
  { value: 'vodafone_cash', label: t('فودافون كاش'), tint: '#C8102E' },
  { value: 'etisalat_cash', label: t('اتصالات كاش (e&)'), tint: '#4A8B2C' },
  { value: 'orange_cash', label: t('أورنج كاش'), tint: '#E0700F' },
  { value: 'we_pay', label: t('WE Pay'), tint: '#5B2C83' },
  { value: 'instapay', label: t('انستا باي'), tint: '#4F3A8F' },
  { value: 'fawry', label: t('مكنة فوري'), tint: '#B88A00' },
  { value: 'aman', label: t('مكنة أمان'), tint: '#0F6E86' },
  { value: 'masary', label: t('مكنة مصاري'), tint: '#1F5FA8' },
  { value: 'bank', label: t('حساب بنك'), tint: '#334155' },
  { value: 'other', label: t('محفظة تانية'), tint: '#64748B' },
];
export const kindOf = (k: string) => KINDS().find((x) => x.value === k) || KINDS()[KINDS().length - 1];
export const isMachine = (k: string) => ['fawry', 'aman', 'masary'].includes(k);
export const isLine = (k: string) => ['vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'other'].includes(k);

export const OP_LABEL = (): Record<string, string> => ({
  send: t('تحويل لعميل'), cash_out: t('سحب كاش'), topup: t('شحن رصيد'), bill: t('دفع فاتورة'), receive: t('دفع للمحل'),
  fund: t('تمويل المحفظة'), withdraw: t('سحب للمحل'), adjust: t('تصحيح رصيد'),
});
/** The operations a counter does with each kind of wallet, most used first. */
export function opsFor(kind: string): string[] {
  if (isMachine(kind)) return ['topup', 'bill'];
  if (kind === 'instapay' || kind === 'bank') return ['send', 'receive'];
  return ['send', 'cash_out', 'topup', 'receive'];
}
/** What the cashier does with cash, said the way they would say it. */
export function cashWord(op: string, amount: number, fee: number): { label: string; value: number; tone: 'in' | 'out' | 'none' } {
  if (op === 'cash_out') return { label: t('ادّي العميل'), value: Math.max(0, amount - fee), tone: 'out' };
  if (op === 'send' || op === 'topup' || op === 'bill') return { label: t('خد من العميل'), value: amount + fee, tone: 'in' };
  return { label: t('مفيش كاش'), value: 0, tone: 'none' };
}
/** The template the forwarder app on the shop's phone sends for each message. */
export const FORWARD_TEMPLATE = '{"from":"%from%","text":"%text%","sentStamp":%sentStamp%,"receivedStamp":%receivedStamp%,"sim":"%sim%"}';
