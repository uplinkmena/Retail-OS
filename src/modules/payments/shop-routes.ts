import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage } from '../../platform/media';
import { createIntent, intentView, paymentSettings, submitIntent, type IntentKind } from './service';

const shop = (req: FastifyRequest): any => (req as any).shop;
const me = (req: FastifyRequest): any => (req as any).shopper;

/**
 * The customer's side, inside their own signed-in shop app. They can ask to pay, say they paid, attach the
 * receipt, and watch the answer — and nothing else: whether the money arrived is the shop's word, not theirs.
 */
export async function shopPaymentRoutes(app: FastifyInstance) {
  const gate = (req: FastifyRequest) => {
    const t = shop(req);
    if (!t.modules.has('online_payments')) throw errors.moduleOff('online_payments');
    const ps = paymentSettings(t.settings);
    if (!ps.enabled) throw errors.state('Online payment is off', 'الدفع الإلكتروني مقفول في المحل ده');
    return ps;
  };

  /** What the shop accepts, so the app can offer it before anything is created. */
  app.get('/:slug/payments/methods', async (req) => {
    const ps = gate(req);
    return { methods: ps.methods.filter((m) => m.enabled).map((m) => ({ key: m.key, label: m.label, account: m.account, instructions: m.instructions })), expire_hours: ps.expire_hours, allow: { orders: ps.allow_orders, deposits: ps.allow_deposits, installments: ps.allow_installments } };
  });

  /** Everything this customer could pay right now: bookings waiting for a deposit, instalments due, orders not yet paid. */
  app.get('/:slug/dues', async (req) => {
    const ps = gate(req); const t = shop(req), s = me(req);
    return withTenant(t.id, async (c) => {
      const orders = ps.allow_orders ? await rows<any>(c, `SELECT id, code, total, prepaid_amount, status FROM orders WHERE tenant_id=$1 AND customer_id=$2 AND status NOT IN ('completed','cancelled') AND paid = false ORDER BY created_at DESC LIMIT 20`, [t.id, s.id]) : [];
      const deposits = ps.allow_deposits ? await rows<any>(c, `SELECT id, code, starts_at, total, deposit_required, deposit_paid FROM appointments WHERE tenant_id=$1 AND customer_id=$2 AND status IN ('booked','confirmed') AND deposit_required > deposit_paid ORDER BY starts_at LIMIT 20`, [t.id, s.id]) : [];
      const plans = ps.allow_installments ? await rows<any>(c, `SELECT p.id, p.code, p.status,
          (SELECT coalesce(sum(d.amount - d.paid_amount), 0) FROM installment_dues d WHERE d.plan_id = p.id AND d.tenant_id = p.tenant_id AND d.status IN ('due','partial') AND d.due_on <= current_date + 7) AS due_now
        FROM installment_plans p WHERE p.tenant_id=$1 AND p.customer_id=$2 AND p.status='active' ORDER BY p.created_at DESC LIMIT 20`, [t.id, s.id]) : [];
      const open = await rows<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND customer_id=$2 AND status IN ('pending','submitted','rejected') AND expires_at > now()`, [t.id, s.id]);
      return {
        orders: orders.map((o) => ({ id: o.id, code: o.code, due: Number(o.total) - Number(o.prepaid_amount || 0), status: o.status })),
        deposits: deposits.map((a) => ({ id: a.id, code: a.code, starts_at: a.starts_at, due: Number(a.deposit_required) - Number(a.deposit_paid) })),
        installments: plans.map((p) => ({ id: p.id, code: p.code, due: Number(p.due_now) })).filter((p) => p.due > 0),
        open: open.map(intentView),
      };
    });
  });

  app.post('/:slug/payments', async (req, reply) => {
    gate(req); const t = shop(req), s = me(req);
    const b = z.object({ kind: z.enum(['order', 'appointment_deposit', 'installment']), ref_id: z.string().uuid(), method_key: z.string().trim().max(30) }).parse(req.body);
    if (!(await hit(`rl:pay:${t.id}:${s.id}`, 20, 3600))) throw errors.rateLimited();
    const r = await withTenant(t.id, (c) => createIntent(c, {
      tenantId: t.id, settings: t.settings, currency: t.currency, kind: b.kind as IntentKind, refId: b.ref_id, methodKey: b.method_key, customerId: s.id,
      who: { type: 'customer', id: s.id, label: s.name },
    }));
    reply.code(201);
    return intentView(r);
  });

  app.get('/:slug/payments', async (req) => {
    const t = shop(req), s = me(req);
    const items = await withTenant(t.id, (c) => rows<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 50`, [t.id, s.id]));
    return { items: items.map(intentView) };
  });

  app.get('/:slug/payments/:id', async (req) => {
    const t = shop(req), s = me(req); const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const i = await withTenant(t.id, (c) => row<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND id=$2 AND customer_id=$3`, [t.id, id, s.id]));
    if (!i) throw errors.notFound('Payment');
    return intentView(i);
  });

  /** "I paid": the transaction reference, and a note. The receipt goes up separately, as an image. */
  app.post('/:slug/payments/:id/submit', async (req) => {
    gate(req); const t = shop(req), s = me(req); const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ reference: z.string().trim().min(3).max(80), note: z.string().trim().max(300).nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => intentView(await submitIntent(c, { tenantId: t.id, id, customerId: s.id, reference: b.reference, note: b.note ?? null, who: { type: 'customer', id: s.id, label: s.name } })));
  });

  /** The receipt. Stored private: only somebody at the shop who may confirm ever sees it. */
  app.post('/:slug/payments/:id/proof', { bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    gate(req); const t = shop(req), s = me(req); const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body) || !IMAGE_TYPES.includes(mime)) throw errors.badMedia();
    if (!(await hit(`rl:proof:${t.id}:${s.id}`, 10, 3600))) throw errors.rateLimited();
    const img = await storeImage(req.body as Buffer, mime, 'payment_proof');
    return withTenant(t.id, async (c) => {
      const i = await row<any>(c, `SELECT id, status FROM payment_intents WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 FOR UPDATE`, [t.id, id, s.id]);
      if (!i) throw errors.notFound('Payment');
      if (i.status === 'confirmed' || i.status === 'expired' || i.status === 'cancelled') throw errors.state('This payment is closed', 'الدفعة دي اتقفلت');
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, original_name)
        VALUES ($1,'payment_proof',$2,$3,$4,$5,$6,$7,$8,false,$9) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200) || null]);
      const r = await row<any>(c, `UPDATE payment_intents SET proof_media_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, m!.id]);
      return intentView(r);
    });
  });
}
