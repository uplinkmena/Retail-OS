import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pone, pq, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant, tenantCtxIn } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { randomToken, sha256 } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { num } from '../inventory/service';
import { type Device, type WlCtx, FEE_OPS, closeDay, daySummary, importStatement, ingest, opOut, recordOp, retypeOp, voidOp, walletsOut } from './core';
import { readForward } from './parse';

/** The wallets desk: the wallets and their prices, the receiving phones, operations, the day and its closing, a statement. */

const uuid = z.string().uuid();
const KINDS = ['vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'instapay', 'fawry', 'aman', 'masary', 'bank', 'other'] as const;
const OPS = ['send', 'cash_out', 'topup', 'bill', 'receive', 'fund', 'withdraw', 'adjust'] as const;
const money = z.coerce.number().min(0).max(1e8);
const wctx = (req: FastifyRequest): WlCtx => { const t = tenant(req); const s = staff(req); return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone }; };
const devView = (d: any) => ({ id: d.id, name: d.name, hint: d.token_hint, wallet_ids: d.wallet_ids, register_id: d.register_id, auto: d.auto, status: d.status, last_seen_at: d.last_seen_at, created_at: d.created_at });
/** Starting prices a shop changes to its own: a little per thousand to send, a little more to cash out, a pound or two on a bill. */
const START_FEES: Record<string, { op: string; pct: number; fixed: number; min_fee: number; max_fee: number | null }[]> = {
  line: [{ op: 'send', pct: 0.5, fixed: 0, min_fee: 5, max_fee: null }, { op: 'cash_out', pct: 1, fixed: 0, min_fee: 5, max_fee: null }],
  instapay: [{ op: 'send', pct: 0.5, fixed: 0, min_fee: 5, max_fee: null }],
  machine: [{ op: 'topup', pct: 0, fixed: 0, min_fee: 0, max_fee: null }, { op: 'bill', pct: 0, fixed: 2, min_fee: 0, max_fee: null }],
};
const startFor = (kind: string) => (['fawry', 'aman', 'masary'].includes(kind) ? START_FEES.machine : kind === 'instapay' || kind === 'bank' ? START_FEES.instapay : kind === 'other' ? [] : START_FEES.line);

export async function walletRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('wallets'));

  /* ---------------------------------------------------------------- the desk */
  app.get('/wallets/desk', { preHandler: need('wallet.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ wallets: await walletsOut(c, t.id), ...(await daySummary(c, t.id, t.timezone, q.day)),
      devices: (await rows<any>(c, `SELECT * FROM wl_devices WHERE tenant_id=$1 AND status='active' ORDER BY created_at`, [t.id])).map(devView) }));
  });
  /** What the next operation will cost the customer and move — so the screen shows «خد منه 505» before anything is saved. */
  app.get('/wallets/quote', { preHandler: need('wallet.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ wallet_id: uuid, op: z.enum(OPS), amount: money }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const rule = (FEE_OPS as readonly string[]).includes(q.op) ? await row<any>(c, `SELECT * FROM wl_fees WHERE tenant_id=$1 AND wallet_id=$2 AND op=$3`, [t.id, q.wallet_id, q.op]) : null;
      const { feeFor } = await import('./core');
      return { fee: feeFor(rule, q.amount), provider_pct: rule ? num(rule.provider_pct) : 0 };
    });
  });

  /**
   * The till waiting on a customer's InstaPay or wallet payment: has money of this amount come into any wallet since the QR was
   * shown? The phone's forwarded message answers within seconds.
   */
  app.get('/wallets/arrived', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const q = z.object({ amount: money.positive(), since: z.string().datetime() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const o = await row<any>(c, `SELECT o.*, w.name AS wallet_name, w.kind AS wallet_kind FROM wl_ops o JOIN wl_wallets w ON w.id=o.wallet_id AND w.tenant_id=o.tenant_id
          WHERE o.tenant_id=$1 AND o.status='done' AND o.balance_effect > 0 AND o.amount=$2 AND o.created_at >= $3::timestamptz - interval '1 minute' AND o.op IN ('receive', 'cash_out') ORDER BY o.created_at DESC LIMIT 1`, [t.id, q.amount, q.since]);
      return { op: o ? opOut(o) : null };
    });
  });
  /** The money that arrived was for this sale: a message read as a cash-out becomes a payment, so no cash leaves the drawer for it. */
  app.post('/wallets/ops/:id/claim', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ note: optText(120) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const o = await row<any>(c, `SELECT * FROM wl_ops WHERE tenant_id=$1 AND id=$2 AND status='done'`, [t.id, id]);
      if (!o) throw errors.notFound('Operation');
      const n = o.op === 'cash_out' ? await retypeOp(c, wctx(req), id, 'receive', 0) : opOut(o);
      if (b.note) await c.query(`UPDATE wl_ops SET note=coalesce(note || ' ', '') || $3 WHERE tenant_id=$1 AND id=$2`, [t.id, n.id, b.note]);
      return n;
    });
  });

  /* ---------------------------------------------------------------- wallets and their prices */
  const walletIn = z.object({ kind: z.enum(KINDS), name: z.string().trim().min(2).max(60), number: optText(60), daily_limit: money.positive().nullish(), monthly_limit: money.positive().nullish(), opening_balance: money.default(0) });
  app.post('/wallets', { preHandler: need('wallet.manage') }, async (req, reply) => {
    const t = tenant(req); const b = walletIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const n = (await row<any>(c, `SELECT count(*)::int AS n FROM wl_wallets WHERE tenant_id=$1`, [t.id]))!.n;
      const w = await row<any>(c, `INSERT INTO wl_wallets (tenant_id, kind, name, number, daily_limit, monthly_limit, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [t.id, b.kind, b.name, b.number ?? null, b.daily_limit ?? null, b.monthly_limit ?? null, n]);
      for (const f of startFor(b.kind)) await c.query(`INSERT INTO wl_fees (tenant_id, wallet_id, op, pct, fixed, min_fee, max_fee) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [t.id, w!.id, f.op, f.pct, f.fixed, f.min_fee, f.max_fee]);
      if (b.opening_balance > 0) await recordOp(c, wctx(req), { wallet_id: w!.id, op: 'adjust', amount: b.opening_balance, sign: 1, note: 'الرصيد اللي بدأت بيه' });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'wallet.added', target: { type: 'wl_wallet', id: w!.id, label: b.name } });
      return (await walletsOut(c, t.id)).find((x) => x.id === w!.id);
    });
  });
  app.put('/wallets/:id', { preHandler: need('wallet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = walletIn.omit({ opening_balance: true }).extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const w = await row<any>(c, `UPDATE wl_wallets SET kind=$3, name=$4, number=$5, daily_limit=$6, monthly_limit=$7, status=$8 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.kind, b.name, b.number ?? null, b.daily_limit ?? null, b.monthly_limit ?? null, b.status]);
      if (!w) throw errors.notFound('Wallet');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'wallet.updated', target: { type: 'wl_wallet', id, label: b.name }, after: { status: b.status } });
      return w;
    });
  });
  app.put('/wallets/:id/fees', { preHandler: need('wallet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ fees: z.array(z.object({ op: z.enum(FEE_OPS), pct: z.coerce.number().min(0).max(50), fixed: money, min_fee: money, max_fee: money.nullish(), provider_pct: z.coerce.number().min(0).max(50).default(0) })).max(4) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM wl_wallets WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Wallet');
      await c.query(`DELETE FROM wl_fees WHERE tenant_id=$1 AND wallet_id=$2`, [t.id, id]);
      for (const f of b.fees) await c.query(`INSERT INTO wl_fees (tenant_id, wallet_id, op, pct, fixed, min_fee, max_fee, provider_pct) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [t.id, id, f.op, f.pct, f.fixed, f.min_fee, f.max_fee ?? null, f.provider_pct]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'wallet.fees', target: { type: 'wl_wallet', id }, after: { fees: b.fees.length } });
      return { ok: true };
    });
  });

  /* ---------------------------------------------------------------- operations */
  app.get('/wallets/ops', { preHandler: need('wallet.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ wallet_id: uuid.optional(), q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(300).default(100) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const p: any[] = [t.id]; const where = ['o.tenant_id=$1'];
      if (q.wallet_id) { p.push(q.wallet_id); where.push(`o.wallet_id=$${p.length}`); }
      if (q.q) { p.push(`%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`); where.push(`(o.counterparty ILIKE $${p.length} OR o.counterparty_name ILIKE $${p.length} OR o.reference ILIKE $${p.length} OR o.code ILIKE $${p.length})`); }
      p.push(q.limit);
      return { items: (await rows<any>(c, `SELECT o.*, w.name AS wallet_name, w.kind AS wallet_kind FROM wl_ops o JOIN wl_wallets w ON w.id=o.wallet_id AND w.tenant_id=o.tenant_id WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC LIMIT $${p.length}`, p)).map((o) => opOut(o)) };
    });
  });
  app.post('/wallets/ops', { preHandler: need('wallet.record') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ wallet_id: uuid, op: z.enum(OPS), amount: money.positive(), fee: money.nullish(), provider_fee: money.nullish(), counterparty: optText(30), counterparty_name: optText(80), customer_id: uuid.nullish(),
      reference: optText(60), note: optText(200), register_id: uuid.nullish(), from_drawer: z.boolean().optional(), to_drawer: z.boolean().optional(), sign: z.union([z.literal(1), z.literal(-1)]).optional(), inbox_id: uuid.nullish() }).parse(req.body);
    if ((b.op === 'adjust' || b.op === 'fund' || b.op === 'withdraw') && !staff(req).permissions.has('wallet.close')) throw errors.forbidden('Not allowed', 'wallet.close');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const o = await recordOp(c, wctx(req), { ...b, source: 'manual' });
      if (b.inbox_id) await c.query(`UPDATE wl_inbox SET status='recorded', op_id=$3 WHERE tenant_id=$1 AND id=$2 AND status='new'`, [t.id, b.inbox_id, o.id]);
      if (b.inbox_id) await c.query(`UPDATE wl_ops SET inbox_id=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, o.id, b.inbox_id]);
      return o;
    });
  });
  app.post('/wallets/ops/:id/void', { preHandler: need('wallet.record') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: z.string().trim().min(2).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => voidOp(c, wctx(req), id, b.reason));
  });
  app.post('/wallets/ops/:id/retype', { preHandler: need('wallet.record') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ op: z.enum(['send', 'cash_out', 'topup', 'bill', 'receive']), fee: money.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => retypeOp(c, wctx(req), id, b.op, b.fee ?? null));
  });
  app.post('/wallets/inbox/:id/ignore', { preHandler: need('wallet.record') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const r = await withTenant(t.id, (c) => c.query(`UPDATE wl_inbox SET status='ignored' WHERE tenant_id=$1 AND id=$2 AND status='new'`, [t.id, id]));
    if (!r.rowCount) throw errors.notFound('Message');
    return { ok: true };
  });

  /* ---------------------------------------------------------------- closing and statements */
  app.post('/wallets/close', { preHandler: need('wallet.close') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ lines: z.array(z.object({ wallet_id: uuid, counted: z.coerce.number().min(-1e8).max(1e8) })).min(1).max(30), fix: z.boolean().default(false), note: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => closeDay(c, wctx(req), b));
  });
  app.get('/wallets/closings', { preHandler: need('wallet.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT * FROM wl_closings WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 60`, [t.id])).map((k) => ({ ...k, day: String(k.day instanceof Date ? k.day.toISOString() : k.day).slice(0, 10) })) }));
  });
  app.post('/wallets/:id/statement', { preHandler: need('wallet.close'), bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ add: z.boolean().default(false), rows: z.array(z.object({ at: optText(40), amount: z.coerce.number().positive().max(1e8), dir: z.enum(['in', 'out']).nullish(), op: z.enum(OPS).nullish(), reference: optText(60), counterparty: optText(30), fee: money.nullish() })).min(1).max(3000) }).parse(req.body);
    return withTenant(t.id, (c) => importStatement(c, wctx(req), id, b.rows, b.add));
  });

  /* ---------------------------------------------------------------- the receiving phones */
  app.post('/wallets/devices', { preHandler: need('wallet.manage') }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const b = z.object({ name: z.string().trim().min(2).max(60), wallet_ids: z.array(uuid).max(4).default([]), register_id: uuid.nullish(), auto: z.boolean().default(true) }).parse(req.body);
    const token = `rosw_${randomToken(18)}`;
    const d = await withTenant(t.id, async (c) => {
      if (b.wallet_ids.length && (await row<any>(c, `SELECT count(*)::int AS n FROM wl_wallets WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [t.id, b.wallet_ids]))!.n !== b.wallet_ids.length) throw errors.notFound('Wallet');
      const r = await row<any>(c, `INSERT INTO wl_devices (tenant_id, name, token_hash, token_hint, wallet_ids, register_id, auto, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [t.id, b.name, sha256(token), `…${token.slice(-4)}`, b.wallet_ids, b.register_id ?? null, b.auto, s.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'wallet.device_added', target: { type: 'wl_device', id: r!.id, label: b.name }, after: { hint: r!.token_hint } });
      return r;
    });
    reply.code(201);
    return { device: devView(d), token };
  });
  app.put('/wallets/devices/:id', { preHandler: need('wallet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(60), wallet_ids: z.array(uuid).max(4), register_id: uuid.nullish(), auto: z.boolean() }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `UPDATE wl_devices SET name=$3, wallet_ids=$4, register_id=$5, auto=$6 WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id, b.name, b.wallet_ids, b.register_id ?? null, b.auto]);
      if (!d) throw errors.notFound('Device');
      return devView(d);
    });
  });
  app.post('/wallets/devices/:id/revoke', { preHandler: need('wallet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `UPDATE wl_devices SET status='revoked' WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id]);
      if (!d) throw errors.notFound('Device');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'wallet.device_revoked', target: { type: 'wl_device', id, label: d.name } });
      return devView(d);
    });
  });
  /** «جرّب»: a message typed here goes through exactly what a forwarded one does, so the owner sees it work before the phone is set up. */
  app.post('/wallets/devices/:id/try', { preHandler: need('wallet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ sender: z.string().trim().max(80).default(''), text: z.string().trim().min(3).max(2000) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `SELECT * FROM wl_devices WHERE tenant_id=$1 AND id=$2 AND status='active'`, [t.id, id]);
      if (!d) throw errors.notFound('Device');
      return ingest(c, d as Device, { sender: b.sender, text: b.text, at: null, sim: null });
    });
  });
}

/**
 * The phone's door: POST /api/wallet-hook/v1/<token>. No cookie, no staff: a token the shop minted once, metered by address before
 * it is read. Whatever the forwarder app sends (JSON, a form, plain text) is read the same way.
 */
export async function walletHookRoutes(app: FastifyInstance) {
  // plain text comes through Fastify's own parser; a form (some forwarder apps send one) is taken as text and read by readForward
  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => done(null, body));
  const take = async (req: FastifyRequest, token: string) => {
    if (!(await hit(`rl:wallet-hook:ip:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const d = await pone<any>(`SELECT d.*, t.status AS tenant_status FROM wl_devices d JOIN tenants t ON t.id=d.tenant_id WHERE d.token_hash=$1`, [sha256(token)]);
    if (!d || d.status !== 'active') throw errors.unauthorized('That phone is not recognised');
    if (d.tenant_status !== 'active') throw errors.storeInactive();
    const tctx = await withTenant(d.tenant_id, (c) => tenantCtxIn(c, d.tenant_id));
    if (!tctx?.modules.has('wallets')) throw errors.moduleOff('wallets');
    if (!d.last_seen_at || Date.now() - new Date(d.last_seen_at).getTime() > 60_000) pq(`UPDATE wl_devices SET last_seen_at=now() WHERE id=$1`, [d.id]).catch(() => undefined);
    return d as Device;
  };
  app.post('/:token', { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const { token } = z.object({ token: z.string().min(10).max(80) }).parse(req.params);
    const d = await take(req, token);
    const m = readForward(req.body, String(req.headers['content-type'] || ''));
    if (!m) throw errors.validation('No message', 'مفيش رسالة');
    const r = await withTenant(d.tenant_id, (c) => ingest(c, d, m));
    reply.code(r.duplicate ? 200 : 201);
    return { ok: true, duplicate: !!r.duplicate, recorded: !!r.op, op: r.op ? { code: r.op.code, op: r.op.op, amount: r.op.amount } : null };
  });
  /** The forwarder app's own «test» button usually calls the address with GET: answer that it is the right one. */
  app.get('/:token', async (req) => { const { token } = z.object({ token: z.string().min(10).max(80) }).parse(req.params); const d = await take(req, token); return { ok: true, phone: d.name }; });
}
