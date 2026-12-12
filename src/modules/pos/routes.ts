import { FastifyInstance, FastifyRequest } from 'fastify';
import { quickView } from './quick';
import { z } from 'zod';
import { PoolClient } from 'pg';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { config } from '../../config';
import { verifyPassword } from '../../platform/crypto';
import { mediaUrl } from '../../platform/media';
import { codeVariants, decodeScale, normalizeCode } from '../catalog/codes';
import { scaleConfig } from '../catalog/service';
import { invSettings, num, serialForScan } from '../inventory/service';
import { posLayout, posSettings, priceCart, registerWarehouse, taxConfig, m2 } from './service';
import { PosCtx, completeSale, parkSale, returnSale, saleView, voidSale } from './sales';
import { allowanceFor, allowanceText } from '../loyalty/coupons';
import { buyerFor } from '../pricing/lists';
import { loyaltySettings, pointsValue, tierByKey } from '../loyalty/service';
import { addMovement, closeShift, openShift, shiftTotals } from './shifts';
import { OfflineAction, applyAction, markSynced, offlineLog, snapshot } from './offline';
import { ticketForSale } from '../restaurant/kitchen';
import { receiptSettings, qrRows } from './receipt';
import { publicUrl } from '../../platform/public-url';

/** The till itself: what the cashier's screen calls while serving someone. */

const AUTH_TTL = '3m';
const lineIn = z.object({
  variant_id: z.string().uuid(),
  qty: z.coerce.number().positive().max(1e6),
  unit_price: z.coerce.number().min(0).max(1e9).nullish(),
  discount_amount: z.coerce.number().min(0).max(1e9).nullish(),
  discount_pct: z.coerce.number().min(0).max(100).nullish(),
  serials: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
  note: optText(200),
  modifiers: z.array(z.string().uuid()).max(30).nullish(),
  pack_id: z.string().uuid().nullish(),
});
const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });
const cartIn = z.object({
  register_id: z.string().uuid(),
  lines: z.array(lineIn).min(1).max(300),
  discount_amount: z.coerce.number().min(0).max(1e9).nullish(),
  discount_pct: z.coerce.number().min(0).max(100).nullish(),
  discount_reason: optText(200),
  customer_id: z.string().uuid().nullish(),
  note: optText(300),
  sale_id: z.string().uuid().nullish(),
  authorization: z.string().max(2000).nullish(),
  coupon_code: optText(24),
  redeem_points: z.coerce.number().int().min(0).max(1e7).nullish(),
});

/** What the till shows the cashier about the person in front of them: their balance, and what it is worth. */
async function pointsBlock(c: PoolClient, t: any, customerId: string | null) {
  if (!customerId || !t.modules.has('loyalty')) return null;
  const cust = await row<any>(c, `SELECT points, tier FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, customerId]);
  if (!cust) return null;
  const s = loyaltySettings(t.settings);
  const tier = tierByKey(s, cust.tier);
  return {
    points: cust.points, tier: cust.tier, tier_name: tier?.name ?? null, tier_pct: tier?.discount_pct ?? 0,
    points_value: pointsValue(s, cust.points), min_redeem: s.min_redeem, max_redeem_pct: s.max_redeem_pct,
  };
}

/** Builds the till context for one request: which register, which drawer, and what this user may do. */
export async function posCtx(app: FastifyInstance, c: PoolClient, req: FastifyRequest, registerId: string, auth?: string | null): Promise<PosCtx> {
  const t = tenant(req); const s = staff(req);
  const reg = await row<any>(c, `SELECT id, branch_id, warehouse_id, code, name, layout, status FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, registerId]);
  if (!reg) throw errors.notFound('Register');
  if (reg.status !== 'active') throw errors.state('Register is inactive', `نقطة البيع «${reg.name}» موقوفة`);
  if (!s.allBranches && !s.branchIds.includes(reg.branch_id)) throw errors.forbidden('Register is outside your branches');
  const warehouseId = await registerWarehouse(c, t.id, reg);
  const pos = posSettings(t.settings);
  const shift = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND register_id=$2 AND user_id=$3 AND status='open'`, [t.id, reg.id, s.id]);
  if (pos.require_shift && t.modules.has('cash_register') && !shift) throw errors.state('Open a shift first', 'افتح الوردية الأول');

  let authorized: PosCtx['authorized'] = null;
  if (auth) {
    try {
      const p = (app as any).jwt.verify(auth) as any;
      if (p.k === 'auth' && p.tid === t.id) {
        const u = await row<any>(c, `SELECT name FROM users WHERE tenant_id=$1 AND id=$2 AND status='active' AND deleted_at IS NULL`, [t.id, p.u]);
        if (u) authorized = { userId: p.u, label: u.name, actions: new Set<string>(p.acts || []) };
      }
    } catch { throw errors.denied('The manager authorisation expired', 'موافقة المدير انتهت — اطلبها تاني'); }
  }
  return {
    tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name,
    register: { id: reg.id, branch_id: reg.branch_id, name: reg.name }, branchId: reg.branch_id,
    warehouseId, shiftId: shift?.id ?? null,
    settings: t.settings, timezone: t.timezone, pos, inv: invSettings(t.settings), modules: t.modules,
    can: (perm: string) => s.permissions.has(perm), authorized,
  };
}

/**
 * The Windows program: every till may sell on its own while the system or its database is down (the sales wait on the PC and are
 * sent once it is back), whatever the store's modules or the till's own switch say. On a server it stays the store's choice.
 */
const DESK = () => config.edition === 'desktop';
const offlineAllowed = async (req: FastifyRequest) => { if (!DESK()) await needModule('offline_pos')(req); };

export async function posRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('pos'));

  /** Everything the till needs to come up: registers, my drawer, the layout and what I may do. */
  app.get('/pos/boot', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const registers = await rows<any>(c, `
        SELECT r.id, r.code, r.name, r.layout, r.branch_id, (r.offline_enabled OR $4::boolean) AS offline_enabled, r.synced_at, b.name AS branch_name,
               (SELECT count(*)::int FROM shifts sh WHERE sh.tenant_id=r.tenant_id AND sh.register_id=r.id AND sh.status='open') AS open_shifts
          FROM registers r JOIN branches b ON b.id=r.branch_id AND b.tenant_id=r.tenant_id
         WHERE r.tenant_id=$1 AND r.status='active' AND ($2::boolean OR r.branch_id = ANY($3::uuid[]))
         ORDER BY b.name, r.name`, [t.id, s.allBranches, s.branchIds, DESK()]);
      const shift = await row<any>(c, `
        SELECT sh.id, sh.code, sh.register_id, sh.opened_at, sh.opening_float, sh.sales_count, sh.sales_total, r.name AS register_name
          FROM shifts sh JOIN registers r ON r.id=sh.register_id AND r.tenant_id=sh.tenant_id
         WHERE sh.tenant_id=$1 AND sh.user_id=$2 AND sh.status='open'`, [t.id, s.id]);
      const parked = await rows<any>(c, `SELECT id, code, park_label, total, lines_count, created_at, customer_label FROM sales
         WHERE tenant_id=$1 AND status='parked' AND kind='sale' ORDER BY created_at DESC LIMIT 50`, [t.id]);
      return {
        registers, shift, parked,
        layout: posLayout(t.branding, t.settings, registers.find((r) => r.id === shift?.register_id), t.template),
        settings: posSettings(t.settings),
        tax: taxConfig(t.settings),
        scale: scaleConfig(t.settings),
        quick: await quickView(c, t.id, t.settings),
        currency: t.currency,
        modules: ['cash_register', 'crm', 'credit_accounts', 'customer_display', 'weights', 'serials', 'batches_expiry', 'approvals'].filter((m) => t.modules.has(m)),
        can: {
          discount: can(req, 'pos.discount'), discount_override: can(req, 'pos.discount_override'), price_override: can(req, 'pos.price_override'),
          return: can(req, 'pos.return'), void: can(req, 'pos.void'), reprint: can(req, 'pos.reprint'),
          shift: can(req, 'cash.shift'), cash_move: can(req, 'cash.move'), customer: can(req, 'customer.manage'), credit: can(req, 'customer.credit'),
        },
        user: { id: s.id, name: s.name },
      };
    });
  });

  /** A manager types their password at the till to allow one thing, once, for the next few minutes. */
  app.post('/pos/authorize', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ username: z.string().trim().min(1).max(40), password: z.string().min(1).max(128), actions: z.array(z.enum(['pos.discount', 'pos.discount_override', 'pos.price_override', 'pos.return', 'pos.void', 'customer.credit'])).min(1).max(6) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const u = await row<any>(c, `SELECT id, name, username, password_hash, status FROM users WHERE tenant_id=$1 AND lower(username)=lower($2) AND deleted_at IS NULL`, [t.id, b.username]);
      const ok = !!u && u.status === 'active' && verifyPassword(b.password, u.password_hash);
      if (!ok) {
        await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'pos.authorize_failed', target: { type: 'user', id: u?.id ?? null, label: b.username }, result: 'failed' });
        throw errors.badLogin();
      }
      const perms = await rows<any>(c, `SELECT r.permissions FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.tenant_id=ur.tenant_id WHERE ur.tenant_id=$1 AND ur.user_id=$2`, [t.id, u.id]);
      const owner = await row<any>(c, `SELECT is_owner FROM users WHERE tenant_id=$1 AND id=$2`, [t.id, u.id]);
      const held = new Set<string>(perms.flatMap((p) => p.permissions || []));
      const granted = b.actions.filter((a) => owner?.is_owner || held.has(a));
      if (!granted.length) throw errors.forbidden(`${u.name} cannot authorise this`, b.actions.join('|'));
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'pos.authorized', target: { type: 'user', id: u.id, label: u.name }, after: { actions: granted } });
      return { token: (app as any).jwt.sign({ k: 'auth', tid: t.id, u: u.id, acts: granted }, { expiresIn: AUTH_TTL }), by: u.name, actions: granted };
    });
  });

  /* ---------- shifts ---------- */
  app.post('/pos/shifts', { preHandler: [need('cash.shift'), needModule('cash_register')] }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const b = z.object({ register_id: z.string().uuid(), opening_float: z.coerce.number().min(0).max(1e7), note: optText(200) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const reg = await row<any>(c, `SELECT branch_id FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, b.register_id]);
      if (!reg) throw errors.notFound('Register');
      if (!s.allBranches && !s.branchIds.includes(reg.branch_id)) throw errors.forbidden('Register is outside your branches');
      return openShift(c, { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name }, b);
    });
    reply.code(201); return out;
  });

  app.get('/pos/shifts/:id', { preHandler: need('cash.shift') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const sh = await row<any>(c, `SELECT sh.*, r.name AS register_name, b.name AS branch_name, u.name AS user_name, cu.name AS closed_by_name
          FROM shifts sh JOIN registers r ON r.id=sh.register_id AND r.tenant_id=sh.tenant_id
          JOIN branches b ON b.id=sh.branch_id AND b.tenant_id=sh.tenant_id
          LEFT JOIN users u ON u.id=sh.user_id AND u.tenant_id=sh.tenant_id
          LEFT JOIN users cu ON cu.id=sh.closed_by AND cu.tenant_id=sh.tenant_id
         WHERE sh.tenant_id=$1 AND sh.id=$2`, [t.id, id]);
      if (!sh) throw errors.notFound('Shift');
      if (sh.user_id !== staff(req).id && !can(req, 'cash.view_all')) throw errors.forbidden('Not your shift', 'cash.view_all');
      const movements = await rows<any>(c, `SELECT id, kind, amount, reason, actor_label, at FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 ORDER BY at`, [t.id, id]);
      const totals = sh.status === 'open' ? await shiftTotals(c, t.id, id) : null;
      return { shift: sh, movements, totals };
    });
  });

  app.post('/pos/shifts/:id/close', { preHandler: [need('cash.shift'), needModule('cash_register')] }, async (req) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({ counted_cash: z.coerce.number().min(0).max(1e8), note: optText(300) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const sh = await row<any>(c, `SELECT user_id FROM shifts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!sh) throw errors.notFound('Shift');
      if (sh.user_id !== s.id && !can(req, 'cash.view_all')) throw errors.forbidden('Not your shift', 'cash.view_all');
      return closeShift(c, { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name }, id, b);
    });
  });

  app.post('/pos/shifts/:id/movements', { preHandler: [need('cash.move'), needModule('cash_register')] }, async (req, reply) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({ kind: z.enum(['in', 'out', 'expense', 'drop']), amount: z.coerce.number().positive().max(1e7), reason: z.string().trim().min(2).max(200) }).parse(req.body);
    const out = await withTenant(t.id, (c) => addMovement(c, { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name }, { shift_id: id, ...b }));
    reply.code(201); return out;
  });

  /* ---------- finding things to sell ---------- */
  app.get('/pos/search', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req);
    const f = z.object({ q: z.string().trim().max(60).optional(), category_id: z.string().uuid().optional(), register_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(60).default(24) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      let warehouseId: string | null = null;
      if (f.register_id) {
        const reg = await row<any>(c, `SELECT id, branch_id, warehouse_id FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, f.register_id]);
        if (reg) warehouseId = await registerWarehouse(c, t.id, reg);
      }
      const params: any[] = [t.id, warehouseId];
      const pharmacy = t.modules.has('pharmacy');
      // the hidden items (quick-sale departments, the delivery fee, labour…) are added by their own buttons, never found here
      const where = [`v.tenant_id=$1`, `v.status='active'`, `p.status='active'`, `coalesce(left(p.sku, 2), '') <> '__'`];
      if (f.category_id) { params.push(f.category_id); where.push(`(p.category_id=$${params.length} OR p.category_id IN (SELECT id FROM categories WHERE parent_id=$${params.length} AND tenant_id=p.tenant_id))`); }
      if (f.q) {
        params.push(like(f.q), codeVariants(normalizeCode(f.q)));
        const n = params.length;
        // a pharmacy asks for the active ingredient as often as for the name on the box
        const ingredient = pharmacy ? ` OR EXISTS (SELECT 1 FROM ph_drugs d WHERE d.tenant_id=p.tenant_id AND d.product_id=p.id AND d.ingredient ILIKE $${n - 1})` : '';
        where.push(`(p.name ILIKE $${n - 1} OR p.name_en ILIKE $${n - 1} OR p.sku ILIKE $${n - 1} OR v.name ILIKE $${n - 1}${ingredient} OR EXISTS (SELECT 1 FROM barcodes bc WHERE bc.variant_id=v.id AND bc.tenant_id=v.tenant_id AND bc.code = ANY($${n}::text[])))`);
      }
      params.push(f.limit);
      const items = await rows<any>(c, `
        SELECT v.id AS variant_id, v.name AS variant_name, v.price, p.id AS product_id, p.name, p.image_media_id, p.kind,
               p.track_inventory, p.track_expiry, p.serial_kind, p.sold_by_weight, u.symbol AS unit_label, u.allows_decimal,
               coalesce(l.on_hand, 0) - coalesce(l.reserved, 0) AS available,
               EXISTS (SELECT 1 FROM product_modifier_groups g WHERE g.tenant_id=p.tenant_id AND g.product_id=p.id) AS has_choices,
               (SELECT json_agg(json_build_object('id', pu.id, 'name', un.name, 'factor', pu.factor, 'price', pu.price) ORDER BY pu.factor)
                  FROM product_units pu JOIN units un ON un.id=pu.unit_id AND un.tenant_id=pu.tenant_id
                 WHERE pu.tenant_id=p.tenant_id AND pu.product_id=p.id AND pu.for_sale) AS packs
               ${pharmacy ? `, (SELECT json_build_object('ingredient', d.ingredient, 'strength', d.strength, 'form', d.form, 'rx', d.rx, 'controlled', d.controlled, 'shelf', d.shelf) FROM ph_drugs d WHERE d.tenant_id=p.tenant_id AND d.product_id=p.id) AS drug` : ''}
          FROM product_variants v
          JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
          LEFT JOIN stock_levels l ON l.tenant_id=v.tenant_id AND l.variant_id=v.id AND l.warehouse_id=$2::uuid
         WHERE ${where.join(' AND ')}
         ORDER BY (coalesce(l.on_hand,0) > 0) DESC, p.name LIMIT $${params.length}`, params);
      return { items: items.map((x) => ({ ...x, price: num(x.price), available: num(x.available), thumb: mediaUrl(x.image_media_id, 'sm'), image_url: mediaUrl(x.image_media_id, 'md') })) };
    });
  });

  /** One scan: a product barcode, a pack barcode, a piece's serial or IMEI, a scale label or a SKU. */
  app.get('/pos/scan', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req);
    const f = z.object({ code: z.string().trim().min(1).max(48), register_id: z.string().uuid() }).parse(req.query || {});
    const code = normalizeCode(f.code);
    return withTenant(t.id, async (c) => {
      const reg = await row<any>(c, `SELECT id, branch_id, warehouse_id FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, f.register_id]);
      if (!reg) throw errors.notFound('Register');
      const warehouseId = await registerWarehouse(c, t.id, reg);
      const pick = `p.id AS product_id, p.name, p.kind, p.image_media_id, p.track_inventory, p.track_expiry, p.serial_kind, p.sold_by_weight,
                    v.id AS variant_id, v.name AS variant_name, v.price, u.symbol AS unit_label, u.allows_decimal,
                    EXISTS (SELECT 1 FROM product_modifier_groups g WHERE g.tenant_id=p.tenant_id AND g.product_id=p.id) AS has_choices`;
      const hit = await row<any>(c, `
        SELECT ${pick}, pu.id AS pack_id, pu.factor, pu.price AS pack_price, pun.name AS pack_unit
          FROM barcodes b
          JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id AND v.status='active'
          JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id AND p.status='active'
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
          LEFT JOIN product_units pu ON pu.id=b.product_unit_id AND pu.tenant_id=b.tenant_id
          LEFT JOIN units pun ON pun.id=pu.unit_id AND pun.tenant_id=pu.tenant_id
         WHERE b.tenant_id=$1 AND b.code = ANY($2::text[]) LIMIT 1`, [t.id, codeVariants(code)]);
      const stock = async (variantId: string) => num((await row<any>(c, `SELECT on_hand - reserved AS available FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [t.id, warehouseId, variantId]))?.available);
      const out = (x: any, extra: any) => ({
        product_id: x.product_id, variant_id: x.variant_id, name: x.variant_name ? `${x.name} — ${x.variant_name}` : x.name,
        unit_label: x.unit_label, allows_decimal: x.allows_decimal, unit_price: num(x.price), kind: x.kind,
        track_inventory: x.track_inventory, track_expiry: x.track_expiry, serial_kind: x.serial_kind,
        thumb: mediaUrl(x.image_media_id, 'sm'), ...extra,
      });
      if (hit) {
        const available = await stock(hit.variant_id);
        if (hit.factor) return out(hit, { match: 'pack', qty: num(hit.factor), unit_price: hit.pack_price != null ? m2(num(hit.pack_price) / num(hit.factor)) : num(hit.price), pack_unit: hit.pack_unit, pack_id: hit.pack_id, pack_price: hit.pack_price != null ? num(hit.pack_price) : null, available });
        return out(hit, { match: 'barcode', qty: 1, available });
      }
      // the IMEI on a phone's box, or any serial on a piece in stock: that very piece, with its number already chosen
      if (t.modules.has('serials')) {
        const piece = await serialForScan(c, t.id, warehouseId, code);
        if (piece) {
          const p = await row<any>(c, `SELECT ${pick} FROM product_variants v
              JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id AND p.status='active'
              JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
             WHERE v.tenant_id=$1 AND v.id=$2 AND v.status='active'`, [t.id, piece.variant_id]);
          if (!p) throw errors.state('The product of this serial is not on sale', `الرقم ${piece.serial} على صنف موقوف. فعّل الصنف الأول.`);
          return out(p, { match: 'serial', qty: 1, serial: piece.serial, available: await stock(p.variant_id) });
        }
      }
      const s = decodeScale(code, scaleConfig(t.settings));
      if (s && t.modules.has('weights')) {
        const w = await row<any>(c, `SELECT ${pick} FROM products p
            JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
            JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
           WHERE p.tenant_id=$1 AND p.scale_plu IN ($2, ltrim($2, '0')) AND p.status='active'`, [t.id, s.plu]);
        if (!w) throw errors.notFound(`Scale item PLU ${s.plu}`);
        const qty = s.mode === 'weight' ? s.value : num(w.price) > 0 ? Math.round((s.value / num(w.price)) * 1000) / 1000 : 0;
        return out(w, { match: 'scale', qty, plu: s.plu, available: await stock(w.variant_id) });
      }
      const bySku = await row<any>(c, `SELECT ${pick} FROM products p
          JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE p.tenant_id=$1 AND lower(p.sku)=lower($2) AND p.status='active'`, [t.id, code]);
      if (bySku) return out(bySku, { match: 'sku', qty: 1, available: await stock(bySku.variant_id) });
      throw errors.notFound('Nothing matches this code');
    });
  });

  /**
   * What this basket costs, including anything the shop itself takes off it. The till never works out a tier
   * discount, a coupon or a points redemption on its own — it asks, so the screen and the receipt agree.
   */
  app.post('/pos/price', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      lines: z.array(lineIn).min(1).max(300),
      discount_amount: z.coerce.number().min(0).max(1e9).nullish(),
      discount_pct: z.coerce.number().min(0).max(100).nullish(),
      customer_id: z.string().uuid().nullish(),
      coupon_code: optText(24),
      redeem_points: z.coerce.number().int().min(0).max(1e7).nullish(),
      register_id: z.string().uuid().nullish(),
    }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const reg = b.register_id ? await row<any>(c, `SELECT branch_id FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, b.register_id]) : null;
      const buyer = await buyerFor(c, t.id, b.customer_id, t.modules);
      const base = { tenantId: t.id, tax: taxConfig(t.settings), canOverridePrice: can(req, 'pos.price_override'), modules: t.modules,
        buyer, branchId: reg?.branch_id ?? null, channel: 'pos' as const, timezone: t.timezone };
      const first = await priceCart(c, base, b);
      const allowance = await allowanceFor(c, t.id, t.settings, {
        goods: first.total, customerId: b.customer_id ?? null, branchId: reg?.branch_id ?? null, channel: 'pos',
        couponCode: b.coupon_code ?? null, redeemPoints: b.redeem_points ?? null,
      });
      const cart = allowance.total > 0
        ? await priceCart(c, base, { ...b, discount_amount: m2(first.invoice_discount + allowance.total), discount_pct: null })
        : first;
      return {
        ...cart,
        lines: cart.lines.map(({ info, ...l }) => l),
        allowance: {
          total: allowance.total, text: allowanceText(allowance),
          tier: allowance.tier, points: allowance.points,
          coupon: allowance.coupon ? { code: allowance.coupon.coupon.code, amount: allowance.coupon.amount } : null,
        },
        customer: await pointsBlock(c, t, b.customer_id ?? null),
      };
    });
  });

  /* ---------- selling ---------- */
  app.post('/pos/sales', { preHandler: need('pos.sell') }, async (req, reply) => {
    const t = tenant(req);
    // client_id: the till's own name for this basket. Sent again (an answer that never reached the till, or a sale it kept on the PC
    // while the database was away and sends now), it finds the sale already made instead of making a second one
    const b = cartIn.extend({ payments: z.array(paymentIn).min(1).max(6), client_id: z.string().trim().min(8).max(64).nullish() }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      if (b.client_id) {
        const had = await row<any>(c, `SELECT * FROM sales WHERE tenant_id=$1 AND client_id=$2`, [t.id, b.client_id]);
        if (had) return had;
      }
      const ctx = await posCtx(app, c, req, b.register_id, b.authorization);
      const sale = await completeSale(c, ctx, b);
      if (b.client_id) await c.query(`UPDATE sales SET client_id=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, sale.id, b.client_id]);
      // a restaurant's counter sale is a takeaway: the kitchen gets it as it is paid
      if (t.modules.has('kitchen')) await ticketForSale(c, t.id, sale);
      return sale;
    });
    reply.code(201);
    return { id: out.id, code: out.code, total: num(out.total), paid_total: num(out.paid_total), change_given: num(out.change_given), credit_total: num(out.credit_total), completed_at: out.completed_at };
  });

  app.post('/pos/park', { preHandler: need('pos.sell') }, async (req, reply) => {
    const t = tenant(req);
    const b = cartIn.extend({ label: optText(60) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const ctx = await posCtx(app, c, req, b.register_id, b.authorization);
      return parkSale(c, ctx, b);
    });
    reply.code(201); return out;
  });

  app.get('/pos/parked/:id', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const v = await saleView(c, t.id, id, { cost: false });
      if (v.sale.status !== 'parked') throw errors.state('This basket is closed', 'الفاتورة دي اتقفلت');
      return v;
    });
  });

  app.delete('/pos/parked/:id', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const sale = await row<any>(c, `SELECT code, status FROM sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!sale) throw errors.notFound('Sale');
      if (sale.status !== 'parked') throw errors.state('Only a parked basket can be dropped', 'الفاتورة دي مش معلّقة');
      await c.query(`DELETE FROM sales WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'sale.park_dropped', target: { type: 'sale', id, label: sale.code } });
      return { ok: true };
    });
  });

  app.post('/pos/sales/:id/void', { preHandler: need('pos.void') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: z.string().uuid(), reason: z.string().trim().min(3).max(200), authorization: z.string().max(2000).nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = await posCtx(app, c, req, b.register_id, b.authorization);
      const out = await voidSale(c, ctx, id, b.reason);
      return { id: out.id, code: out.code, status: out.status };
    });
  });

  /* ---------- returns ---------- */
  app.get('/pos/sales/lookup', { preHandler: need('pos.return') }, async (req) => {
    const t = tenant(req);
    const f = z.object({ code: z.string().trim().min(3).max(40) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const s = await row<any>(c, `SELECT id FROM sales WHERE tenant_id=$1 AND upper(code)=upper($2) AND kind='sale' AND status='completed'`, [t.id, f.code]);
      if (!s) throw errors.notFound('Sale');
      return saleView(c, t.id, s.id, { cost: false });
    });
  });

  app.post('/pos/returns', { preHandler: need('pos.return') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({
      register_id: z.string().uuid(),
      original_sale_id: z.string().uuid(),
      lines: z.array(z.object({ line_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e6), restock: z.boolean().optional() })).min(1).max(300),
      refunds: z.array(paymentIn).min(1).max(6),
      reason: optText(200),
      authorization: z.string().max(2000).nullish(),
    }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const ctx = await posCtx(app, c, req, b.register_id, b.authorization);
      return returnSale(c, ctx, b);
    });
    reply.code(201);
    return { id: out.id, code: out.code, total: num(out.total) };
  });

  /* ---------- the drawer opened with no sale: allowed to those who move cash, and always written down ---------- */
  app.post('/pos/drawer/open', { preHandler: need('cash.move') }, async (req) => {
    const t = tenant(req); const b = z.object({ register_id: z.string().uuid().nullish(), reason: optText(120) }).parse(req.body || {});
    await withTenant(t.id, (c) => auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'pos.drawer_opened', target: { type: 'register', id: b.register_id ?? null, label: b.reason || '' }, after: { reason: b.reason } }));
    return { ok: true };
  });

  /* ---------- the receipt ---------- */
  app.get('/pos/sales/:id/receipt', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const v = await saleView(c, t.id, id, { cost: false });
      const branch = await row<any>(c, `SELECT name, address, phone FROM branches WHERE tenant_id=$1 AND id=$2`, [t.id, v.sale.branch_id]);
      const original = v.sale.original_sale_id ? await row<any>(c, `SELECT code, completed_at FROM sales WHERE tenant_id=$1 AND id=$2`, [t.id, v.sale.original_sale_id]) : null;
      const store = await row<any>(c, `SELECT name, legal_name, phone, address, tax_number, commercial_register, slug, branding, settings FROM tenants WHERE id=$1`, [t.id]);
      const receipt = receiptSettings(store?.settings, store?.branding);
      const qrText = receipt.qr === 'shop' && store?.slug ? `${await publicUrl()}/s/${store.slug}` : receipt.qr === 'custom' ? receipt.qr_url : null;
      return {
        ...v, branch, original, receipt,
        store: { name: store?.name || t.name, legal_name: store?.legal_name || null, phone: store?.phone || null, address: store?.address || null, tax_number: store?.tax_number || null,
          commercial_register: store?.commercial_register || null, logo_url: t.branding?.logo_url || mediaUrl(store?.branding?.logo_media_id, 'md') || null, currency: t.currency, tax: taxConfig(t.settings) },
        footer: receipt.footer || posSettings(t.settings).receipt_footer,
        qr: qrText ? { text: qrText, rows: qrRows(qrText) } : null,
      };
    });
  });

  /* ================= the till on its own ================= */

  /**
   * The register's own copy of the shop. Paged, because a supermarket's catalogue is not a single response,
   * and deliberately plain: names, barcodes, the price, the tax and what the shelf says — the till works out
   * nothing clever offline, so it is given nothing clever.
   */
  app.get('/pos/snapshot', { preHandler: [need('pos.sell'), offlineAllowed] }, async (req) => {
    const q = z.object({ register_id: z.string().uuid(), limit: z.coerce.number().int().min(1).max(2000).default(1000), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query || {});
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const reg = await row<any>(c, `SELECT id, branch_id, warehouse_id, code, name, status, offline_enabled FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, q.register_id]);
      if (!reg) throw errors.notFound('Register');
      if (!s.allBranches && !s.branchIds.includes(reg.branch_id)) throw errors.forbidden('Register is outside your branches');
      if (!reg.offline_enabled && !DESK()) throw errors.state('Offline selling is off for this register', 'البيع بدون إنترنت مقفول على نقطة البيع دي — فعّله من صفحة الفروع');
      const warehouseId = await registerWarehouse(c, t.id, reg);
      const out = await snapshot(c, t.id, { warehouseId, limit: q.limit, offset: q.offset });
      if (!q.offset) await markSynced(c, t.id, reg.id, actorOf(req));
      return { ...out, taken_at: new Date().toISOString(), register: { id: reg.id, name: reg.name, branch_id: reg.branch_id, warehouse_id: warehouseId } };
    });
  });

  /**
   * What the till did while it was alone. Each action is applied in its own transaction and answered on its
   * own, so one bad basket never holds up the rest of the day — and an id the server has already seen is
   * answered from the book rather than done again.
   */
  app.post('/pos/sync', { preHandler: [need('pos.sell'), offlineAllowed] }, async (req) => {
    const b = z.object({
      register_id: z.string().uuid(),
      actions: z.array(z.object({
        client_id: z.string().trim().min(8).max(64),
        kind: z.enum(['sale', 'shift_close', 'cash_move']),
        at: z.string().datetime({ offset: true }),
        data: z.any(),
      })).min(1).max(100),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    const reg = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `SELECT id, branch_id, warehouse_id, name, status FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, b.register_id]);
      if (!r) throw errors.notFound('Register');
      if (!s.allBranches && !s.branchIds.includes(r.branch_id)) throw errors.forbidden('Register is outside your branches');
      return { ...r, warehouse_id: await registerWarehouse(c, t.id, r) };
    });
    const ctx = {
      tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name,
      settings: t.settings, timezone: t.timezone, modules: t.modules, inv: invSettings(t.settings),
      can: (perm: string) => can(req, perm as any),
    };
    const results = [];
    for (const a of b.actions) {
      // one transaction per action: a refusal is recorded, not rolled back with everybody else's work
      results.push(await withTenant(t.id, (c) => applyAction(c, ctx, reg, a as OfflineAction)));
    }
    return { results, applied: results.filter((r) => r.status === 'applied').length, refused: results.filter((r) => r.status === 'refused').length };
  });

  /** The shop reading what its tills did without it. */
  app.get('/pos/offline-log', { preHandler: [needAny('report.view', 'pos.reprint'), offlineAllowed] }, async (req) => {
    const q = z.object({ register_id: z.string().uuid().nullish(), status: z.enum(['applied', 'refused']).nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, (c) => offlineLog(c, t.id, { register_id: q.register_id ?? null, status: q.status ?? null, limit, offset }));
  });
}
