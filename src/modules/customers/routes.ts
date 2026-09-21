import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn, snapshot } from '../../platform/audit';
import { actorOf, idParam, like, optText, page, phone as phoneSchema } from '../../platform/http';
import { can, need, needModule, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { csvCell } from '../catalog/csv';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { onCreditPayment, onCustomerCreated } from '../messaging/hooks';
import { phoneCandidates, waPhone } from '../messaging/render';

/**
 * Customers as the till needs them: a name and a phone, what they bought, and the credit book — every change to
 * a balance is one append-only ledger row, so «حسابك كام؟» always has an answer with a date on it.
 */

const bodyIn = z.object({
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema,
  email: z.string().trim().email().max(120).nullish().or(z.literal('').transform(() => null)),
  address: optText(300),
  note: optText(500),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
  credit_limit: z.coerce.number().min(0).max(1e8).optional(),   // left out by anyone who may not touch it
  status: z.enum(['active', 'blocked']).default('active'),
  // M8: a shop that buys by the carton, the list it buys at, and the rep who carries it there
  kind: z.enum(['retail', 'wholesale']).optional(),
  price_list_id: z.string().uuid().nullish(),
  rep_id: z.string().uuid().nullish(),
});

export async function customerRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('crm'));

  app.get('/customers', { preHandler: need('customer.view') }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ q: z.string().trim().max(60).optional(), state: z.enum(['all', 'debtors', 'blocked']).default('all'), sort: z.enum(['name', 'recent', 'spent', 'balance']).default('name') }).parse(req.query || {});
    const showCredit = can(req, 'customer.credit');
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id]; const where = ['tenant_id=$1'];
      if (f.state === 'debtors') where.push('balance > 0');
      if (f.state === 'blocked') where.push(`status='blocked'`);
      if (f.q) { params.push(like(f.q)); where.push(`(name ILIKE $${params.length} OR phone ILIKE $${params.length} OR code ILIKE $${params.length})`); }
      const cond = `WHERE ${where.join(' AND ')}`;
      const order = { name: 'name ASC', recent: 'last_order_at DESC NULLS LAST', spent: 'total_spent DESC', balance: 'balance DESC' }[f.sort];
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM customers ${cond}`, params))!.n;
      const items = await rows<any>(c, `SELECT id, code, name, phone, tags, status, orders_count, total_spent, last_order_at ${showCredit ? ', balance, credit_limit' : ''}
        FROM customers ${cond} ORDER BY ${order} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      const sums = showCredit ? await row<any>(c, `SELECT coalesce(sum(balance),0) AS owed, count(*) FILTER (WHERE balance > 0) AS debtors FROM customers WHERE tenant_id=$1`, [t.id]) : null;
      return { items, total, limit, offset, credit: sums ? { owed: num(sums.owed), debtors: Number(sums.debtors) } : null };
    });
  });

  /** The till's own lookup: type a phone or a name, get a short list, fast. */
  app.get('/customers/search', { preHandler: need('customer.view') }, async (req) => {
    const t = tenant(req);
    const f = z.object({ q: z.string().trim().min(1).max(40) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      // a number typed as 010… must find the same person stored as +2010…, and the other way round
      const forms = phoneCandidates(f.q, t.country);
      const items = await rows<any>(c, `
        SELECT id, code, name, phone, balance, credit_limit, orders_count, status FROM customers
         WHERE tenant_id=$1 AND (phone ILIKE $2 OR name ILIKE $2 OR code ILIKE $2 OR phone = ANY($4::text[]))
         ORDER BY (phone = ANY($4::text[])) DESC, (phone = $3) DESC, last_order_at DESC NULLS LAST LIMIT 10`,
        [t.id, like(f.q), f.q.replace(/\D/g, ''), forms]);
      return { items };
    });
  });

  app.post('/customers', { preHandler: need('customer.manage') }, async (req, reply) => {
    const t = tenant(req); const raw = bodyIn.parse(req.body);
    // one spelling for one number: the till, the shop and whatsapp must all find the same person
    const b = { ...raw, phone: raw.phone ? waPhone(raw.phone, t.country) || raw.phone : null };
    const limit = b.credit_limit ?? 0;
    if (limit > 0 && !can(req, 'customer.credit')) throw errors.forbidden('Setting a credit limit needs the credit permission', 'customer.credit');
    const out = await withTenant(t.id, async (c) => {
      if (b.phone && (await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND phone=$2`, [t.id, b.phone]))) throw errors.conflict('This phone already belongs to a customer', 'الرقم ده مسجّل لعميل تاني');
      const code = `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`;
      const r = await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, email, address, note, tags, credit_limit, status, created_by, kind, price_list_id, rep_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [t.id, code, b.name, b.phone, b.email ?? null, b.address, b.note, b.tags, limit, b.status, staff(req).id, b.kind ?? 'retail', b.price_list_id ?? null, b.rep_id ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.created', target: { type: 'customer', id: r!.id, label: b.name } });
      await onCustomerCreated(c, t.id, { id: r!.id, name: r!.name, phone: r!.phone });
      return r;
    });
    reply.code(201); return out;
  });

  app.get('/customers/:id', { preHandler: need('customer.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const showCredit = can(req, 'customer.credit');
    return withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT * FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cust) throw errors.notFound('Customer');
      if (!showCredit) { delete cust.balance; delete cust.credit_limit; }
      const sales = await rows<any>(c, `SELECT id, code, kind, total, credit_total, completed_at, lines_count FROM sales
         WHERE tenant_id=$1 AND customer_id=$2 AND status='completed' ORDER BY completed_at DESC LIMIT 20`, [t.id, id]);
      const ledger = showCredit ? await rows<any>(c, `SELECT id, at, kind, amount, balance_after, method, note, actor_label, sale_id FROM customer_ledger
         WHERE tenant_id=$1 AND customer_id=$2 ORDER BY at DESC, id DESC LIMIT 50`, [t.id, id]) : [];
      const top = await rows<any>(c, `SELECT l.name, sum(l.qty) AS qty, sum(l.total) AS total FROM sale_lines l
          JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
         WHERE l.tenant_id=$1 AND s.customer_id=$2 AND s.status='completed' AND s.kind='sale'
         GROUP BY l.name ORDER BY sum(l.total) DESC LIMIT 5`, [t.id, id]);
      // the addresses are what a phone order or a rep's order is actually delivered to
      const addresses = t.modules.has('online_store')
        ? await rows<any>(c, `SELECT id, label, street, building, floor, flat, landmark, phone, zone_id, is_default
             FROM customer_addresses WHERE tenant_id=$1 AND customer_id=$2 AND deleted_at IS NULL ORDER BY is_default DESC, created_at`, [t.id, id])
        : [];
      return { customer: cust, sales, ledger, top, addresses };
    });
  });

  app.put('/customers/:id', { preHandler: need('customer.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const raw = bodyIn.parse(req.body);
    const b = { ...raw, phone: raw.phone ? waPhone(raw.phone, t.country) || raw.phone : null };
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!cur) throw errors.notFound('Customer');
      // a save that leaves the limit out keeps it as it was, so an edit by a cashier never wipes it
      const limit = b.credit_limit === undefined ? num(cur.credit_limit) : m2(b.credit_limit);
      if (limit !== num(cur.credit_limit) && !can(req, 'customer.credit')) throw errors.forbidden('Changing a credit limit needs the credit permission', 'customer.credit');
      if (b.phone && (await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND phone=$2 AND id <> $3`, [t.id, b.phone, id]))) throw errors.conflict('This phone already belongs to a customer', 'الرقم ده مسجّل لعميل تاني');
      const r = await row<any>(c, `UPDATE customers SET name=$3, phone=$4, email=$5, address=$6, note=$7, tags=$8, credit_limit=$9, status=$10,
          kind=coalesce($11, kind), price_list_id=$12, rep_id=$13 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name, b.phone, b.email ?? null, b.address, b.note, b.tags, limit, b.status,
         b.kind ?? null, b.price_list_id !== undefined ? b.price_list_id : cur.price_list_id, b.rep_id !== undefined ? b.rep_id : cur.rep_id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.updated', target: { type: 'customer', id, label: b.name }, before: snapshot(cur), after: snapshot(r) });
      return r;
    });
  });

  /* ---------- the credit book ---------- */
  app.post('/customers/:id/payments', { preHandler: [need('customer.credit'), needModule('credit_accounts')] }, async (req, reply) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().positive().max(1e8), method: z.enum(['cash', 'card', 'wallet', 'transfer']), note: optText(200) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT id, name, balance FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!cust) throw errors.notFound('Customer');
      const amount = m2(b.amount);
      if (amount > num(cust.balance) + 0.004) throw errors.validation('More than what is owed', `المستحق على «${cust.name}» ${num(cust.balance)} بس`);
      const after = m2(num(cust.balance) - amount);
      await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, id, after]);
      const entry = await row<any>(c, `INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, method, note, actor_id, actor_label)
        VALUES ($1,$2,'payment',$3,$4,$5,$6,$7,$8) RETURNING *`, [t.id, id, -amount, after, b.method, b.note, s.id, s.name]);
      // cash handed over at the till belongs in the drawer, or the count at closing will never add up
      if (b.method === 'cash') {
        const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]);
        if (sh) await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
          [t.id, sh.id, amount, `سداد آجل — ${cust.name}`, s.id, s.name]);
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.payment', target: { type: 'customer', id, label: cust.name }, after: { amount, method: b.method, balance_after: after } });
      await onCreditPayment(c, t.id, { customerId: id, customerName: cust.name, amount, balance: after, method: b.method, entryId: entry!.id });
      return { entry, balance: after };
    });
    reply.code(201); return out;
  });

  /** An opening balance when the store moves its old book in, or a write-off nobody is going to collect. */
  app.post('/customers/:id/adjust', { preHandler: [need('customer.credit'), needModule('credit_accounts')] }, async (req, reply) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().max(1e8).min(-1e8).refine((n) => n !== 0, 'amount cannot be zero'), kind: z.enum(['opening', 'adjustment']).default('adjustment'), note: z.string().trim().min(3).max(200) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT id, name, balance FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!cust) throw errors.notFound('Customer');
      const amount = m2(b.amount);
      const after = m2(num(cust.balance) + amount);
      if (after < 0) throw errors.validation('That would make the balance negative', 'الرصيد مينفعش يبقى بالسالب');
      await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, id, after]);
      const entry = await row<any>(c, `INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, note, actor_id, actor_label)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [t.id, id, b.kind, amount, after, b.note, s.id, s.name]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.balance_adjusted', target: { type: 'customer', id, label: cust.name }, after: { amount, balance_after: after, note: b.note } });
      return { entry, balance: after };
    });
    reply.code(201); return out;
  });

  app.get('/customers/export.csv', { preHandler: need('customer.export') }, async (req, reply) => {
    const t = tenant(req);
    const showCredit = can(req, 'customer.credit');
    const list = await withTenant(t.id, (c) => rows<any>(c, `SELECT code, name, phone, email, address, tags, orders_count, total_spent, balance, credit_limit, last_order_at, status FROM customers WHERE tenant_id=$1 ORDER BY name`, [t.id]));
    const head = ['code', 'name', 'phone', 'email', 'address', 'tags', 'orders', 'spent', ...(showCredit ? ['balance', 'credit_limit'] : []), 'last_order', 'status'];
    const body = list.map((r) => [r.code, r.name, r.phone, r.email, r.address, (r.tags || []).join('|'), r.orders_count, r.total_spent, ...(showCredit ? [r.balance, r.credit_limit] : []), r.last_order_at?.toISOString().slice(0, 10), r.status].map(csvCell).join(','));
    await withTenant(t.id, (c) => auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.exported', target: { type: 'customer', label: `${list.length}` } }));
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="customers-${new Date().toISOString().slice(0, 10)}.csv"`);
    return '﻿' + [head.join(','), ...body].join('\r\n');
  });
}
