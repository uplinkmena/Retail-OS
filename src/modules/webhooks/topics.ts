import type { Permission } from '../../catalog/permissions';

/**
 * What a shop can tell the outside world about. The list is a contract, so it is short, literal, and every
 * entry names the permission a person must hold to subscribe to it — a cashier cannot point the shop's
 * takings at a URL. Payloads carry no phone, no address, no cost and no margin: a webhook has no human
 * whose permission can be checked when the data is read, so it carries only what the weakest possible
 * subscriber may already see.
 */
export type TopicDef = { key: string; ar: string; en: string; permission: Permission; module: string };

export const TOPICS: TopicDef[] = [
  { key: 'sale.completed', ar: 'فاتورة اتقفلت', en: 'A sale was completed', permission: 'report.view', module: 'pos' },
  { key: 'sale.returned', ar: 'مرتجع اتعمل', en: 'A return was made', permission: 'report.view', module: 'pos' },
  { key: 'order.created', ar: 'طلب جديد', en: 'An order was placed', permission: 'order.view', module: 'online_store' },
  { key: 'order.status_changed', ar: 'حالة طلب اتغيّرت', en: 'An order changed status', permission: 'order.view', module: 'online_store' },
  { key: 'appointment.booked', ar: 'ميعاد اتحجز', en: 'An appointment was booked', permission: 'appointment.view', module: 'appointments' },
  { key: 'appointment.status_changed', ar: 'حالة ميعاد اتغيّرت', en: 'An appointment changed status', permission: 'appointment.view', module: 'appointments' },
  { key: 'payment.confirmed', ar: 'دفعة إلكترونية اتأكدت', en: 'An online payment was confirmed', permission: 'payment.view', module: 'online_payments' },
  { key: 'customer.created', ar: 'عميل جديد', en: 'A customer was created', permission: 'customer.view', module: 'crm' },
];

const BY_KEY = new Map(TOPICS.map((t) => [t.key, t]));
export const topicDef = (k: string) => BY_KEY.get(k);
export const isTopic = (k: string) => BY_KEY.has(k);

/** The one topic that is not on the list: a test delivery, addressed to one endpoint, made from the screen. */
export const TEST_TOPIC = 'webhook.test';
