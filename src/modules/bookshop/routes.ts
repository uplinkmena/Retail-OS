import { FastifyInstance, FastifyRequest } from 'fastify';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { branchAllowed, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { num, invSettings } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { nextCounter } from '../catalog/service';
import { shopperGuard } from '../orders/customer-auth';
import { notify } from '../messaging/service';
import { phoneCandidates } from '../messaging/render';
import { type BookCtx, BOOK_DEFAULTS, bookSettings, ensureSetup, freeStock, warehouseFor, listView, priceLines, sellList, orderList, readyListOrder, pickupListOrder, cancelListOrder,
  holdBook, allocate, pickupHold, cancelHold, printQuote, printJob, chargePrint, readyPrint, type PrintSpec } from './core';

/** The bookshop's doors: school lists and their orders, outside books and their queue, the photocopy counter — and the parent's app. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const method = z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']);
const payments = z.array(z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).min(1).max(3);
const lineIn = z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(10000), item_id: uuid.nullish() });
const specIn = z.object({ pages: z.coerce.number().int().min(1).max(5000), copies: z.coerce.number().int().min(1).max(1000), color: z.boolean().default(false), sides: z.union([z.literal(1), z.literal(2)]).default(1),
  size: z.enum(['A4', 'A3']).default('A4'), binding: z.enum(['none', 'staple', 'spiral', 'thermal']).default('none'), lamination: z.boolean().default(false), title: optText(80) });
const esc = (s: string) => `%${s.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
const bctx = (req: FastifyRequest, settings = bookSettings(tenant(req).settings)): BookCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings, inv: invSettings(t.settings) };
};
const branchOf = (req: FastifyRequest) => { const s = staff(req); return s.allBranches ? null : s.branchIds[0] ?? null; };
async function branchFor(c: PoolClient, req: FastifyRequest): Promise<string | null> {
  const b = staff(req).branchIds[0] ?? (await row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [tenant(req).id]))?.id ?? null;
  if (b && !branchAllowed(req, b)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
  return b;
}
/** A parent at the counter is a customer, found by phone or made — so the WhatsApp reaches them and the app shows it. */
async function parent(c: PoolClient, tenantId: string, country: string, name: string, phoneIn: string | null | undefined, userId: string | null): Promise<string | null> {
  if (!phoneIn) return null;
  const phones = phoneCandidates(phoneIn, country);
  if (!phones.length) return null;
  const had = await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) LIMIT 1`, [tenantId, phones]);
  if (had) return had.id;
  const code = `CUS-${String(await nextCounter(c, tenantId, 'customer')).padStart(6, '0')}`;
  return (await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, status, created_by) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id`, [tenantId, code, name, phones[0], userId]))!.id;
}
const orderOut = (o: any) => ({ ...o, total: num(o.total) });
const jobOut = (j: any) => ({ ...j, total: num(j.total) });

export async function bookshopRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('bookshop'));

  /* ---------------- setup */
  app.get('/book/setup', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ settings: await ensureSetup(c, t.id, t.settings), defaults: BOOK_DEFAULTS }));
  });
  app.put('/book/settings', { preHandler: need('book.manage') }, async (req) => {
    const t = tenant(req); const money = z.coerce.number().min(0).max(100000);
    const b = z.object({ list_discount_pct: z.coerce.number().min(0).max(50), hold_days: z.coerce.number().int().min(1).max(30),
      print: z.object({ bw: money, color: money, a3_factor: z.coerce.number().min(1).max(5), duplex_pct: z.coerce.number().min(0).max(50), staple: money, spiral: money, thermal: money, lamination: money, min: money }) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = { ...(await ensureSetup(c, t.id, t.settings)), ...b };
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{bookshop}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(s)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'bookshop.settings', after: b });
      return { settings: s };
    });
  });

  /** Any item on the shelf by name or barcode, with its price and what is free — to answer a list's line. */
  app.get('/book/catalog', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().min(1).max(60) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT v.id AS variant_id, p.name, v.price, p.track_inventory FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id
         WHERE p.tenant_id=$1 AND p.status='active' AND p.kind='product' AND (p.name ILIKE $2 OR EXISTS (SELECT 1 FROM barcodes b WHERE b.tenant_id=v.tenant_id AND b.variant_id=v.id AND b.code=$3))
         ORDER BY (p.name ILIKE $4) DESC, p.name LIMIT 12`, [t.id, esc(q.q), q.q, `${q.q.replace(/[%_\\]/g, '')}%`]);
      const free = await freeStock(c, t.id, list.map((x) => x.variant_id));
      return { items: list.map((x) => ({ ...x, price: num(x.price), free: x.track_inventory ? free.get(x.variant_id) ?? 0 : null })) };
    });
  });

  /* ---------------- the shop's day */
  app.get('/book/home', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req);
    return withTenant(t.id, async (c) => {
      await ensureSetup(c, t.id, t.settings);
      const orders = (await rows<any>(c, `SELECT o.id, o.code, o.status, o.customer_label, o.phone, o.source, o.total, o.created_at, o.ready_at, l.school, l.grade, jsonb_array_length(o.lines) AS lines
          FROM book_list_orders o JOIN book_lists l ON l.id=o.list_id AND l.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.status IN ('request','ready') AND ($2::uuid IS NULL OR o.branch_id IS NULL OR o.branch_id=$2)
          ORDER BY o.status DESC, o.created_at LIMIT 30`, [t.id, br])).map(orderOut);
      const jobs = (await rows<any>(c, `SELECT id, code, status, customer_label, phone, spec, sheets, total, due_at, created_at FROM print_jobs WHERE tenant_id=$1 AND status IN ('queued','ready') AND ($2::uuid IS NULL OR branch_id IS NULL OR branch_id=$2)
          ORDER BY due_at NULLS LAST, created_at LIMIT 30`, [t.id, br])).map(jobOut);
      const books = await rows<any>(c, `SELECT t.id, p.name, t.grade, t.subject, to_char(t.expected_on,'YYYY-MM-DD') AS expected_on,
            count(*) FILTER (WHERE h.status='waiting')::int AS waiting, count(*) FILTER (WHERE h.status='held')::int AS held
          FROM book_titles t JOIN product_variants v ON v.id=t.variant_id AND v.tenant_id=t.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
          JOIN book_holds h ON h.title_id=t.id AND h.tenant_id=t.tenant_id AND h.status IN ('waiting','held') WHERE t.tenant_id=$1 GROUP BY t.id, p.name ORDER BY count(*) DESC LIMIT 12`, [t.id]);
      const lists = await rows<any>(c, `SELECT id FROM book_lists WHERE tenant_id=$1 AND status='active' ORDER BY sort, school, grade LIMIT 60`, [t.id]);
      const views = []; for (const l of lists) views.push(await listView(c, t.id, l.id));
      const short = views.filter((v) => v.short > 0 || v.unmapped > 0).slice(0, 8).map((v) => ({ id: v.list.id, school: v.list.school, grade: v.list.grade, short: v.short, unmapped: v.unmapped, bags: v.bags }));
      const today = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
      const sold = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(total),0) AS total FROM sales WHERE tenant_id=$1 AND (created_at AT TIME ZONE $3)::date=$2::date AND status='completed' AND note LIKE 'قايمة %'`, [t.id, today, t.timezone]).catch(() => ({ n: 0, total: 0 }));
      return { today, orders, jobs, books, short, counts: { requests: orders.filter((o) => o.status === 'request').length, ready: orders.filter((o) => o.status === 'ready').length,
        jobs: jobs.filter((j) => j.status === 'queued').length, waiting: books.reduce((s, b) => s + b.waiting, 0), lists_sold: sold?.n ?? 0, lists_total: num(sold?.total) } };
    });
  });

  /* ---------------- school lists */
  app.get('/book/lists', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default(''), status: z.enum(['active', 'archived']).default('active') }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const lists = await rows<any>(c, `SELECT id FROM book_lists WHERE tenant_id=$1 AND status=$2 AND ($3 = '' OR school ILIKE $4 OR grade ILIKE $4) ORDER BY school, sort, grade`, [t.id, q.status, q.q, esc(q.q)]);
      const out = []; for (const l of lists) { const v = await listView(c, t.id, l.id); out.push({ ...v.list, items: v.lines.length, total: v.total, bags: v.bags, short: v.short, unmapped: v.unmapped }); }
      return { items: out, discount_pct: bookSettings(t.settings).list_discount_pct };
    });
  });
  const listIn = z.object({ school: z.string().trim().min(2).max(80), grade: z.string().trim().min(1).max(60), year: optText(20), notes: optText(400), online: z.boolean().default(true), sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/book/lists', { preHandler: need('book.manage') }, async (req, reply) => {
    const t = tenant(req); const b = listIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO book_lists (tenant_id, school, grade, year, notes, online, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [t.id, b.school, b.grade, b.year, b.notes, b.online, b.sort]));
  });
  app.put('/book/lists/:id', { preHandler: need('book.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = listIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE book_lists SET school=$3, grade=$4, year=$5, notes=$6, online=$7, sort=$8, status=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.school, b.grade, b.year, b.notes, b.online, b.sort, b.status]));
    if (!r) throw errors.notFound('List');
    return r;
  });
  /** A copy for the next grade or the next school — most lists differ by a line or two. */
  app.post('/book/lists/:id/copy', { preHandler: need('book.manage') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ school: z.string().trim().min(2).max(80), grade: z.string().trim().min(1).max(60) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const src = await row<any>(c, `SELECT * FROM book_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!src) throw errors.notFound('List');
      const l = await row<any>(c, `INSERT INTO book_lists (tenant_id, school, grade, year, notes, online, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [t.id, b.school, b.grade, src.year, src.notes, src.online, src.sort]);
      await c.query(`INSERT INTO book_list_items (tenant_id, list_id, label, variant_id, qty, optional, note, sort) SELECT tenant_id, $3, label, variant_id, qty, optional, note, sort FROM book_list_items WHERE tenant_id=$1 AND list_id=$2`, [t.id, id, l!.id]);
      return l;
    });
  });
  app.get('/book/lists/:id', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ ...(await listView(c, t.id, id)), discount_pct: bookSettings(t.settings).list_discount_pct }));
  });
  app.put('/book/lists/:id/items', { preHandler: need('book.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ items: z.array(z.object({ label: z.string().trim().min(1).max(120), variant_id: uuid.nullish(), qty: z.coerce.number().positive().max(1000), optional: z.boolean().default(false), note: optText(120) })).max(150) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM book_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('List');
      await c.query(`DELETE FROM book_list_items WHERE tenant_id=$1 AND list_id=$2`, [t.id, id]);
      for (const [i, it] of b.items.entries()) await c.query(`INSERT INTO book_list_items (tenant_id, list_id, label, variant_id, qty, optional, note, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [t.id, id, it.label, it.variant_id ?? null, it.qty, it.optional, it.note, i]);
      return listView(c, t.id, id);
    });
  });
  app.post('/book/lists/:id/sell', { preHandler: [need('book.sell'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, lines: z.array(lineIn).min(1).max(150), customer_id: uuid.nullish(), payments }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      return { sale: await sellList(c, bctx(req, s), await posCtx(app, c, req, b.register_id), { list_id: id, ...b }) };
    });
  });

  /* ---------------- list orders */
  app.get('/book/list-orders', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ tab: z.enum(['open', 'done', 'cancelled']).default('open') }).parse(req.query || {});
    const where = q.tab === 'open' ? `o.status IN ('request','ready')` : `o.status=$2`;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT o.*, l.school, l.grade FROM book_list_orders o JOIN book_lists l ON l.id=o.list_id AND l.tenant_id=o.tenant_id
        WHERE o.tenant_id=$1 AND ${where} ORDER BY ${q.tab === 'open' ? `o.status DESC, o.created_at` : 'o.created_at DESC'} LIMIT 100`, q.tab === 'open' ? [t.id] : [t.id, q.tab])).map(orderOut) }));
  });
  app.get('/book/list-orders/:id', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const o = await row<any>(c, `SELECT o.*, l.school, l.grade FROM book_list_orders o JOIN book_lists l ON l.id=o.list_id AND l.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.id=$2`, [t.id, id]);
      if (!o) throw errors.notFound('Order');
      const free = await freeStock(c, t.id, o.lines.map((l: any) => l.variant_id));
      return { order: orderOut(o), lines: o.lines.map((l: any) => ({ ...l, free: free.get(l.variant_id) ?? 0 })), list: await listView(c, t.id, o.list_id) };
    });
  });
  app.post('/book/list-orders', { preHandler: need('book.sell') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ list_id: uuid, customer_label: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).nullish(), notes: optText(300), with_optional: z.boolean().default(false) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const cid = await parent(c, t.id, (t as any).country || 'EG', b.customer_label, b.phone, staff(req).id);
      return orderOut(await orderList(c, bctx(req, s), { ...b, customer_id: cid, source: 'counter', branch_id: await branchFor(c, req) }));
    });
  });
  app.post('/book/list-orders/:id/ready', { preHandler: need('book.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ lines: z.array(lineIn).max(150).optional() }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      return orderOut(await readyListOrder(c, bctx(req, s), id, { lines: b.lines, warehouse_id: await warehouseFor(c, t.id, await branchFor(c, req)) }));
    });
  });
  app.post('/book/list-orders/:id/pickup', { preHandler: [need('book.sell'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ register_id: uuid, payments }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const out = await pickupListOrder(c, bctx(req, s), await posCtx(app, c, req, b.register_id), id, b.payments);
      return { order: orderOut(out.order), sale: out.sale };
    });
  });
  app.post('/book/list-orders/:id/cancel', { preHandler: need('book.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => cancelListOrder(c, bctx(req), id));
    return { ok: true };
  });

  /* ---------------- outside books and their queue */
  app.get('/book/titles', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default(''), grade: z.string().trim().max(60).optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT t.*, to_char(t.expected_on,'YYYY-MM-DD') AS expected_on, p.name, v.price,
            (SELECT count(*)::int FROM book_holds h WHERE h.tenant_id=t.tenant_id AND h.title_id=t.id AND h.status='waiting') AS waiting,
            (SELECT count(*)::int FROM book_holds h WHERE h.tenant_id=t.tenant_id AND h.title_id=t.id AND h.status='held') AS held
          FROM book_titles t JOIN product_variants v ON v.id=t.variant_id AND v.tenant_id=t.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
         WHERE t.tenant_id=$1 AND p.status<>'archived' AND ($2 = '' OR p.name ILIKE $3 OR t.subject ILIKE $3 OR t.publisher ILIKE $3) AND ($4::text IS NULL OR t.grade=$4) ORDER BY t.grade, t.subject, p.name LIMIT 300`, [t.id, q.q, esc(q.q), q.grade ?? null]);
      const free = await freeStock(c, t.id, list.map((x) => x.variant_id));
      const grades = (await rows<any>(c, `SELECT DISTINCT grade FROM book_titles WHERE tenant_id=$1 AND grade IS NOT NULL ORDER BY grade`, [t.id])).map((g) => g.grade);
      return { grades, items: list.map((x) => ({ ...x, price: num(x.price), free: free.get(x.variant_id) ?? 0 })) };
    });
  });
  const titleIn = z.object({ variant_id: uuid.nullish(), name: z.string().trim().min(2).max(120).optional(), price: z.coerce.number().min(0).max(1e6).optional(), cost: z.coerce.number().min(0).max(1e6).optional(),
    grade: optText(60), subject: optText(60), term: z.enum(['1', '2', 'year']).nullish(), publisher: optText(60), author: optText(80), expected_on: day.nullish(), holdable: z.boolean().default(true) });
  app.post('/book/titles', { preHandler: need('book.manage') }, async (req, reply) => {
    const t = tenant(req); const b = titleIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      let variant = b.variant_id ?? null;
      if (!variant) {
        if (!b.name) throw errors.validation('Name', 'اكتب اسم الكتاب');
        const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='piece') DESC, sort LIMIT 1`, [t.id]);
        let cat = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND name='كتب خارجية'`, [t.id]);
        if (!cat) cat = await row<any>(c, `INSERT INTO categories(tenant_id, name, sort) VALUES ($1,'كتب خارجية',90) RETURNING id`, [t.id]);
        const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, base_unit_id, category_id, track_inventory, status) VALUES ($1,'product',$2,$3,$4,true,'active') RETURNING id`, [t.id, b.name, unit!.id, cat!.id]);
        variant = (await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,$3,$4,true) RETURNING id`, [t.id, p!.id, b.price ?? 0, b.cost ?? 0]))!.id;
      }
      return row(c, `INSERT INTO book_titles (tenant_id, variant_id, grade, subject, term, publisher, author, expected_on, holdable) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT (tenant_id, variant_id) DO UPDATE SET grade=EXCLUDED.grade, subject=EXCLUDED.subject, term=EXCLUDED.term, publisher=EXCLUDED.publisher, author=EXCLUDED.author, expected_on=EXCLUDED.expected_on, holdable=EXCLUDED.holdable RETURNING *`,
        [t.id, variant, b.grade, b.subject, b.term ?? null, b.publisher, b.author, b.expected_on ?? null, b.holdable]);
    });
  });
  app.put('/book/titles/:id', { preHandler: need('book.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = titleIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE book_titles SET grade=$3, subject=$4, term=$5, publisher=$6, author=$7, expected_on=$8, holdable=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.grade, b.subject, b.term ?? null, b.publisher, b.author, b.expected_on ?? null, b.holdable]);
      if (!r) throw errors.notFound('Book');
      if (b.price != null) await c.query(`UPDATE product_variants SET price=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, r.variant_id, b.price]);
      return r;
    });
  });
  app.get('/book/titles/:id/holds', { preHandler: need('book.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT * FROM book_holds WHERE tenant_id=$1 AND title_id=$2 AND status IN ('waiting','held') ORDER BY created_at`, [t.id, id]) }));
  });
  app.post('/book/holds', { preHandler: need('book.sell') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ title_id: uuid, customer_label: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).nullish(), qty: z.coerce.number().int().min(1).max(50).default(1) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const cid = await parent(c, t.id, (t as any).country || 'EG', b.customer_label, b.phone, staff(req).id);
      const h = await holdBook(c, bctx(req, s), { ...b, customer_id: cid, source: 'counter' });
      // in stock already: it goes to the queue and straight off it
      const ti = await row<any>(c, `SELECT variant_id FROM book_titles WHERE tenant_id=$1 AND id=$2`, [t.id, b.title_id]);
      await allocate(c, bctx(req, s), ti.variant_id, await warehouseFor(c, t.id, await branchFor(c, req)));
      return row(c, `SELECT * FROM book_holds WHERE tenant_id=$1 AND id=$2`, [t.id, h.id]);
    });
  });
  app.post('/book/titles/:id/arrived', { preHandler: need('book.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const ti = await row<any>(c, `SELECT variant_id FROM book_titles WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!ti) throw errors.notFound('Book');
      return allocate(c, bctx(req, s), ti.variant_id, await warehouseFor(c, t.id, await branchFor(c, req)));
    });
  });
  app.post('/book/holds/:id/pickup', { preHandler: [need('book.sell'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ register_id: uuid, payments }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      return pickupHold(c, bctx(req, s), await posCtx(app, c, req, b.register_id), id, b.payments);
    });
  });
  app.post('/book/holds/:id/cancel', { preHandler: need('book.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const h = await cancelHold(c, bctx(req, s), id);
      // a copy that was held goes to the next in the queue
      if (h.reservation_id) await allocate(c, bctx(req, s), h.variant_id, await warehouseFor(c, t.id, await branchFor(c, req)));
      return { ok: true };
    });
  });

  /* ---------------- the photocopy counter */
  app.post('/book/print/quote', { preHandler: need('print.counter') }, async (req) => {
    const t = tenant(req); const b = specIn.parse(req.body);
    return printQuote(bookSettings(t.settings).print, b as PrintSpec);
  });
  app.post('/book/print', { preHandler: need('print.counter') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ spec: specIn, now: z.boolean().default(true), register_id: uuid.nullish(), payments: payments.optional(), customer_label: optText(80), phone: z.string().trim().max(30).nullish(), due_at: z.string().datetime().nullish(), notes: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings); const ctx = bctx(req, s);
      const cid = b.customer_label ? await parent(c, t.id, (t as any).country || 'EG', b.customer_label, b.phone, staff(req).id) : null;
      const job = await printJob(c, ctx, { spec: b.spec as PrintSpec, branch_id: await branchFor(c, req), customer_id: cid, customer_label: b.customer_label, phone: b.phone, due_at: b.due_at, notes: b.notes });
      if (!b.now) return { job: jobOut(job), sale: null };
      if (!b.register_id || !b.payments) throw errors.validation('Pick a till', 'اختار الخزنة وطريقة الدفع');
      const out = await chargePrint(c, ctx, await posCtx(app, c, req, b.register_id), job.id, b.payments);
      return { job: jobOut(out.job), sale: out.sale };
    });
  });
  app.get('/book/print/jobs', { preHandler: need('print.counter') }, async (req) => {
    const t = tenant(req); const q = z.object({ tab: z.enum(['open', 'done']).default('open') }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT * FROM print_jobs WHERE tenant_id=$1 AND ${q.tab === 'open' ? `status IN ('queued','ready')` : `status IN ('done','cancelled')`}
        ORDER BY ${q.tab === 'open' ? 'due_at NULLS LAST, created_at' : 'created_at DESC'} LIMIT 100`, [t.id])).map(jobOut) }));
  });
  app.post('/book/print/:id/ready', { preHandler: need('print.counter') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => jobOut(await readyPrint(c, bctx(req), id)));
  });
  app.post('/book/print/:id/charge', { preHandler: [need('print.counter'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ register_id: uuid, payments }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const out = await chargePrint(c, bctx(req, s), await posCtx(app, c, req, b.register_id), id, b.payments);
      return { job: jobOut(out.job), sale: out.sale };
    });
  });
  app.post('/book/print/:id/cancel', { preHandler: need('print.counter') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE print_jobs SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status IN ('queued','ready') RETURNING id`, [t.id, id]));
    if (!r) throw errors.state('Closed', 'الشغلانة دي اتقفلت');
    return { ok: true };
  });
}

/* ================================================================ the parent's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function bookshopShopRoutes(app: FastifyInstance) {
  const needBooks = (req: FastifyRequest) => { if (!shop(req).modules.has('bookshop')) throw errors.notFound('Lists'); };
  const sctx = (t: any, settings: any): BookCtx => ({ tenantId: t.id, actor: { type: 'system', id: null, label: 'app' } as any, userId: null, userLabel: 'التطبيق', timezone: t.timezone, settings, inv: invSettings(t.settings) });
  /** The schools and their grades whose lists the shop shows. */
  app.get('/:slug/lists', async (req) => {
    needBooks(req); const t = shop(req);
    return withTenant(t.id, async (c) => {
      const lists = await rows<any>(c, `SELECT id, school, grade, year FROM book_lists WHERE tenant_id=$1 AND status='active' AND online ORDER BY school, sort, grade`, [t.id]);
      const out = []; for (const l of lists) { const v = await listView(c, t.id, l.id); out.push({ ...l, total: v.total, items: v.lines.length, short: v.short }); }
      return { items: out, discount_pct: bookSettings(t.settings).list_discount_pct };
    });
  });
  /** One list as the parent reads it: what to buy, the price, what is on the shelf — not the shop's counts. */
  app.get('/:slug/lists/:id', async (req) => {
    needBooks(req); const t = shop(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const v = await listView(c, t.id, id);
      if (v.list.status !== 'active' || !v.list.online) throw errors.notFound('List');
      const pct = bookSettings(t.settings).list_discount_pct;
      return { list: { id: v.list.id, school: v.list.school, grade: v.list.grade, year: v.list.year, notes: v.list.notes }, total: v.total, discount_pct: pct, pay: Math.round(v.total * (1 - pct / 100) * 100) / 100,
        lines: v.lines.map((l: any) => ({ id: l.id, label: l.label, item_name: l.item_name, qty: l.qty, optional: l.optional, note: l.note, price: l.price, line: l.line, state: l.state })) };
    });
  });
  app.post('/:slug/lists/:id/order', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needBooks(req); const t = shop(req); const s = shopper(req); const { id } = idParam.parse(req.params);
    if (!(await hit(`rl:blist:${s.id}`, 6, 3600))) throw errors.rateLimited();
    const b = z.object({ notes: optText(300), with_optional: z.boolean().default(false) }).parse(req.body || {});
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const l = await row<any>(c, `SELECT online, status FROM book_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!l || !l.online || l.status !== 'active') throw errors.notFound('List');
      const o = await orderList(c, sctx(t, settings), { list_id: id, customer_id: s.id, customer_label: s.name, phone: s.phone, source: 'online', notes: b.notes, with_optional: b.with_optional });
      await notify(c, t.id, { kind: 'book_list_request', severity: 'info', title: `طلب قايمة: ${o.code}`, body: s.name, link: '/list-orders', permission: 'book.view', dedupeKey: `blist:${o.id}` });
      return { ok: true, code: o.code, total: num(o.total) };
    });
  });
  /** Outside books by grade: in stock to buy, or to queue for. */
  app.get('/:slug/books', async (req) => {
    needBooks(req); const t = shop(req); const q = z.object({ grade: z.string().trim().max(60).optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT t.id, t.grade, t.subject, t.term, t.publisher, to_char(t.expected_on,'YYYY-MM-DD') AS expected_on, t.holdable, p.name, v.price, t.variant_id
          FROM book_titles t JOIN product_variants v ON v.id=t.variant_id AND v.tenant_id=t.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
         WHERE t.tenant_id=$1 AND p.status='active' AND ($2::text IS NULL OR t.grade=$2) ORDER BY t.grade, t.subject, p.name LIMIT 300`, [t.id, q.grade ?? null]);
      const free = await freeStock(c, t.id, list.map((x) => x.variant_id));
      const grades = (await rows<any>(c, `SELECT DISTINCT grade FROM book_titles WHERE tenant_id=$1 AND grade IS NOT NULL ORDER BY grade`, [t.id])).map((g) => g.grade);
      const came = new Map((await rows<any>(c, `SELECT variant_id, coalesce(sum(on_hand),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id = ANY($2::uuid[]) GROUP BY variant_id`, [t.id, list.map((x) => x.variant_id)])).map((r) => [r.variant_id, num(r.n)]));
      // «came, all taken by the queue» reads differently from «not out yet»
      return { grades, items: list.map(({ variant_id, ...x }) => ({ ...x, price: num(x.price), available: (free.get(variant_id) ?? 0) > 0, came: (came.get(variant_id) ?? 0) > 0 })) };
    });
  });
  app.post('/:slug/books/:id/hold', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needBooks(req); const t = shop(req); const s = shopper(req); const { id } = idParam.parse(req.params);
    if (!(await hit(`rl:bhold:${s.id}`, 20, 3600))) throw errors.rateLimited();
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const h = await holdBook(c, sctx(t, settings), { title_id: id, customer_id: s.id, customer_label: s.name, phone: s.phone, source: 'online' });
      const ti = await row<any>(c, `SELECT variant_id FROM book_titles WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await allocate(c, sctx(t, settings), ti.variant_id, await warehouseFor(c, t.id, null));
      const out = await row<any>(c, `SELECT code, status FROM book_holds WHERE tenant_id=$1 AND id=$2`, [t.id, h.id]);
      return { ok: true, code: out!.code, status: out!.status };
    });
  });
  /** The parent's own: lists asked for and books queued for. */
  app.get('/:slug/school-orders', { preHandler: shopperGuard(app) }, async (req) => {
    needBooks(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({
      lists: (await rows<any>(c, `SELECT o.id, o.code, o.status, o.total, o.created_at, o.ready_at, l.school, l.grade, jsonb_array_length(o.lines) AS lines FROM book_list_orders o JOIN book_lists l ON l.id=o.list_id AND l.tenant_id=o.tenant_id
          WHERE o.tenant_id=$1 AND o.customer_id=$2 ORDER BY o.created_at DESC LIMIT 20`, [t.id, s.id])).map(orderOut),
      books: await rows<any>(c, `SELECT h.id, h.code, h.status, h.held_until, h.created_at, p.name FROM book_holds h JOIN product_variants v ON v.id=h.variant_id AND v.tenant_id=h.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
          WHERE h.tenant_id=$1 AND h.customer_id=$2 ORDER BY h.created_at DESC LIMIT 30`, [t.id, s.id]),
    }));
  });
}
