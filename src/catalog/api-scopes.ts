import type { Permission } from './permissions';

/**
 * What a key may ask for, and the permissions each ask turns into.
 *
 * There is exactly one mapping, here, and it feeds `req.staff.permissions` — so the routes on the machine
 * door are gated by the same `need()` every staff route uses. A second authorisation layer would mean every
 * route written after this one has two gates to remember, and one of them would be forgotten.
 *
 * The list is short on purpose. A scope reaches reading, and the few writes a shop's own system genuinely
 * needs to do from outside; everything to do with money in a drawer, credit, staff, roles, settings, the
 * audit log and WhatsApp is reachable by no scope at all, and a test says so.
 */
export type ApiScope =
  | 'catalog.read' | 'catalog.write' | 'catalog.cost'
  | 'inventory.read'
  | 'customers.read' | 'customers.write'
  | 'orders.read' | 'orders.write'
  | 'sales.read';

export type ScopeDef = { key: ApiScope; ar: string; en: string; perms: Permission[]; module?: string };

export const API_SCOPES: ScopeDef[] = [
  { key: 'catalog.read', ar: 'قراءة المنتجات', en: 'Read products', perms: ['product.view'], module: 'catalog' },
  { key: 'catalog.write', ar: 'إضافة وتعديل المنتجات', en: 'Write products', perms: ['product.view', 'product.manage', 'product.price'], module: 'catalog' },
  // cost is the one field the staff API already hides behind its own permission, and a key is handed out
  // more casually than a login — so it is asked for by name, never bundled
  { key: 'catalog.cost', ar: 'رؤية التكلفة والربح', en: 'See cost and margin', perms: ['product.cost'], module: 'catalog' },
  { key: 'inventory.read', ar: 'قراءة الأرصدة', en: 'Read stock', perms: ['inventory.view'], module: 'inventory' },
  { key: 'customers.read', ar: 'قراءة العملاء', en: 'Read customers', perms: ['customer.view'], module: 'crm' },
  { key: 'customers.write', ar: 'إضافة وتعديل العملاء', en: 'Write customers', perms: ['customer.view', 'customer.manage'], module: 'crm' },
  { key: 'orders.read', ar: 'قراءة الطلبات', en: 'Read orders', perms: ['order.view'], module: 'online_orders' },
  { key: 'orders.write', ar: 'تحريك حالة الطلبات', en: 'Move order status', perms: ['order.view', 'order.manage'], module: 'online_orders' },
  { key: 'sales.read', ar: 'قراءة الفواتير', en: 'Read invoices', perms: ['report.view'], module: 'pos' },
];

const BY_KEY = new Map(API_SCOPES.map((s) => [s.key, s]));
export const SCOPE_KEYS = API_SCOPES.map((s) => s.key);
export const isScope = (k: string): k is ApiScope => BY_KEY.has(k as ApiScope);
export const scopeDef = (k: string) => BY_KEY.get(k as ApiScope);

/** The permissions a set of scopes adds up to. Nothing else ever decides what a key may do. */
export function permissionsForScopes(scopes: string[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const s of scopes) for (const p of BY_KEY.get(s as ApiScope)?.perms || []) out.add(p);
  return out;
}

/**
 * The permissions no scope may ever reach. Kept as a list rather than a comment because a test reads it,
 * and because the day somebody adds a scope for "just one more thing" this is what refuses.
 */
export const NEVER_REACHABLE = [
  'pos.', 'cash.', 'customer.credit', 'user.', 'role.', 'modules.manage', 'settings.manage',
  'audit.', 'approval.decide', 'whatsapp.', 'campaign.send', 'rewards.send', 'api.',
];
