import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { branchAllowed, can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { mediaUrl } from '../../platform/media';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { modifierRules } from './modifiers';
import { dishCosts, recipesFor } from './recipes';
import {
  type FloorCtx, addItems, bumpTicket, checkView, moveCheck, openCheck, payCheck, restaurantSettings, sendRound, voidCheck, voidItem,
} from './service';

/**
 * The restaurant's doors: setting it up (menu choices, recipes, tables, stations), the floor (tables and
 * their checks), and the kitchen (tickets by station). Every write goes through the service, which goes
 * through the till's own engine for anything that touches money or stock.
 */

const uuid = z.string().uuid();
const floorCtx = (req: FastifyRequest): FloorCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, modules: t.modules, settings: t.settings, timezone: t.timezone, can: (p) => s.permissions.has(p as any) };
};
function checkBranch(req: FastifyRequest, branchId: string) { if (!branchAllowed(req, branchId)) throw errors.forbidden('That branch is not yours'); }

const itemIn = z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(999), modifiers: z.array(uuid).max(30).nullish(), note: optText(120), seat: z.coerce.number().int().min(1).max(40).nullish() });
const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });

export async function restaurantRoutes(app: FastifyInstance) {
  /* ================================================================ setup */

  app.get('/restaurant/setup', { preHandler: need('restaurant.manage') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      settings: restaurantSettings(t.settings),
      branches: await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]),
      areas: await rows<any>(c, `SELECT * FROM dining_areas WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id]),
      tables: await rows<any>(c, `SELECT * FROM dining_tables WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id]),
      stations: await rows<any>(c, `SELECT * FROM kitchen_stations WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id]),
      categories: await rows<any>(c, `SELECT id, name FROM categories WHERE tenant_id=$1 ORDER BY sort, name`, [t.id]),
      groups: await modifierGroups(c, t.id),
    }));
  });

  app.put('/restaurant/settings', { preHandler: need('restaurant.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ service_pct: z.coerce.number().min(0).max(30), service_on_takeaway: z.boolean().default(false), ticket_ready_minutes: z.coerce.number().int().min(1).max(120).default(15) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{restaurant}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(b)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'restaurant.settings', after: b });
    });
    return { ok: true };
  });

  app.post('/restaurant/areas', { preHandler: [need('restaurant.manage'), needModule('restaurant')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, name: z.string().trim().min(1).max(60) }).parse(req.body);
    checkBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO dining_areas (tenant_id, branch_id, name) VALUES ($1,$2,$3) RETURNING *`, [t.id, b.branch_id, b.name]));
  });
  app.put('/restaurant/areas/:id', { preHandler: [need('restaurant.manage'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(60), status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row(c, `UPDATE dining_areas SET name=$3, status=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.status]);
      if (!r) throw errors.notFound('Area');
      return r;
    });
  });

  /** One table, or a run of them («1» to «12») in one go. A prefix keeps its space: «ت » gives «ت 1», not «ت1». */
  app.post('/restaurant/tables', { preHandler: [need('restaurant.manage'), needModule('restaurant')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, area_id: uuid.nullish(), name: z.string().trim().min(1).max(30).optional(), prefix: z.string().max(12).default('').transform((p) => p.trimStart()), from: z.coerce.number().int().min(1).max(999).optional(), to: z.coerce.number().int().min(1).max(999).optional(), seats: z.coerce.number().int().min(1).max(40).default(4) }).parse(req.body);
    checkBranch(req, b.branch_id);
    const names = b.name ? [b.name] : b.from && b.to && b.to >= b.from && b.to - b.from < 100 ? Array.from({ length: b.to - b.from + 1 }, (_, i) => `${b.prefix}${b.from! + i}`.trim()) : [];
    if (!names.length) throw errors.validation('Name the table, or give a range', 'اكتب اسم الترابيزة أو رينج أرقام');
    return withTenant(t.id, async (c) => {
      if (b.area_id && !(await row(c, `SELECT 1 FROM dining_areas WHERE tenant_id=$1 AND id=$2 AND branch_id=$3`, [t.id, b.area_id, b.branch_id]))) throw errors.notFound('Area');
      const made: any[] = [];
      for (const [i, n] of names.entries()) {
        const r = await row(c, `INSERT INTO dining_tables (tenant_id, branch_id, area_id, name, seats, sort) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (tenant_id, branch_id, lower(name)) WHERE status='active' DO NOTHING RETURNING *`, [t.id, b.branch_id, b.area_id ?? null, n, b.seats, (b.from || 0) + i]);
        if (r) made.push(r);
      }
      reply.code(201);
      return { made: made.length, tables: made };
    });
  });
  app.put('/restaurant/tables/:id', { preHandler: [need('restaurant.manage'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(30), area_id: uuid.nullish(), seats: z.coerce.number().int().min(1).max(40), status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (b.status === 'archived' && (await row(c, `SELECT 1 FROM table_checks WHERE tenant_id=$1 AND table_id=$2 AND status='open'`, [t.id, id]))) throw errors.state('The table has an open check', 'الترابيزة عليها حساب مفتوح');
      const r = await row(c, `UPDATE dining_tables SET name=$3, area_id=$4, seats=$5, status=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.area_id ?? null, b.seats, b.status]);
      if (!r) throw errors.notFound('Table');
      return r;
    });
  });

  app.post('/restaurant/stations', { preHandler: [need('restaurant.manage'), needModule('kitchen')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, name: z.string().trim().min(1).max(60), category_ids: z.array(uuid).max(100).default([]) }).parse(req.body);
    checkBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO kitchen_stations (tenant_id, branch_id, name, category_ids) VALUES ($1,$2,$3,$4) RETURNING *`, [t.id, b.branch_id, b.name, b.category_ids]));
  });
  app.put('/restaurant/stations/:id', { preHandler: [need('restaurant.manage'), needModule('kitchen')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(60), category_ids: z.array(uuid).max(100).default([]), status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row(c, `UPDATE kitchen_stations SET name=$3, category_ids=$4, status=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.category_ids, b.status]);
      if (!r) throw errors.notFound('Station');
      return r;
    });
  });

  /* ---------------------------------------------------------------- menu choices */

  const groupIn = z.object({
    name: z.string().trim().min(1).max(60), min_select: z.coerce.number().int().min(0).max(20).default(0), max_select: z.coerce.number().int().min(1).max(20).default(1),
    options: z.array(z.object({ id: uuid.nullish(), name: z.string().trim().min(1).max(60), price_delta: z.coerce.number().min(-1e6).max(1e6).default(0), is_default: z.boolean().default(false) })).min(1).max(40),
  }).refine((g) => g.max_select >= g.min_select, 'max must be at least min');

  app.post('/modifier-groups', { preHandler: [need('restaurant.manage'), needModule('modifiers')] }, async (req, reply) => {
    const t = tenant(req); const b = groupIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const g = await row<any>(c, `INSERT INTO modifier_groups (tenant_id, name, min_select, max_select) VALUES ($1,$2,$3,$4) RETURNING *`, [t.id, b.name, b.min_select, b.max_select]);
      await saveOptions(c, t.id, g.id, b.options);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'modifier_group.created', target: { type: 'modifier_group', id: g.id, label: b.name }, after: { options: b.options.length } });
      return (await modifierGroups(c, t.id)).find((x) => x.id === g.id);
    });
  });
  app.put('/modifier-groups/:id', { preHandler: [need('restaurant.manage'), needModule('modifiers')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = groupIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const g = await row<any>(c, `UPDATE modifier_groups SET name=$3, min_select=$4, max_select=$5 WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id, b.name, b.min_select, b.max_select]);
      if (!g) throw errors.notFound('Group');
      await saveOptions(c, t.id, id, b.options);
      return (await modifierGroups(c, t.id)).find((x) => x.id === id);
    });
  });
  app.post('/modifier-groups/:id/archive', { preHandler: [need('restaurant.manage'), needModule('modifiers')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => c.query(`UPDATE modifier_groups SET status='archived' WHERE tenant_id=$1 AND id=$2`, [t.id, id]));
    return { ok: true };
  });

  /** The groups a product offers — what the till, the table and the app ask the customer. */
  app.get('/products/:id/modifiers', { preHandler: needAny('product.view', 'table.serve', 'pos.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ groups: (await modifierRules(c, t.id, [id])).get(id) || [] }));
  });
  app.put('/products/:id/modifiers', { preHandler: [need('restaurant.manage'), needModule('modifiers')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ group_ids: z.array(uuid).max(20) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM products WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Product');
      await c.query(`DELETE FROM product_modifier_groups WHERE tenant_id=$1 AND product_id=$2`, [t.id, id]);
      for (const [i, g] of b.group_ids.entries()) {
        if (!(await row(c, `SELECT 1 FROM modifier_groups WHERE tenant_id=$1 AND id=$2 AND status='active'`, [t.id, g]))) throw errors.notFound('Group');
        await c.query(`INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [t.id, id, g, i]);
      }
      return { groups: (await modifierRules(c, t.id, [id])).get(id) || [] };
    });
  });

  /** Whether a product appears on the menu (the floor, the app, chat baskets). An ingredient usually does not. */
  app.get('/products/:id/menu', { preHandler: needAny('product.view', 'restaurant.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const p = await withTenant(t.id, (c) => row<any>(c, `SELECT menu_hidden FROM products WHERE tenant_id=$1 AND id=$2`, [t.id, id]));
    if (!p) throw errors.notFound('Product');
    return { shown: p.menu_hidden !== true, decided: p.menu_hidden !== null };
  });
  app.put('/products/:id/menu', { preHandler: need('restaurant.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ shown: z.boolean() }).parse(req.body);
    const r = await withTenant(t.id, (c) => row<any>(c, `UPDATE products SET menu_hidden=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [t.id, id, !b.shown]));
    if (!r) throw errors.notFound('Product');
    return { shown: b.shown, decided: true };
  });

  /* ---------------------------------------------------------------- recipes */

  const recipeIn = z.object({ lines: z.array(z.object({ ingredient_variant_id: uuid, qty: z.coerce.number().positive().max(1e5) })).max(60) });
  async function saveRecipe(c: any, tenantId: string, key: { product_id?: string; option_id?: string }, lines: { ingredient_variant_id: string; qty: number }[]) {
    await c.query(`DELETE FROM recipe_lines WHERE tenant_id=$1 AND ${key.product_id ? 'product_id' : 'option_id'}=$2`, [tenantId, key.product_id || key.option_id]);
    for (const [i, l] of lines.entries()) {
      const v = await row<any>(c, `SELECT v.product_id, p.kind FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [tenantId, l.ingredient_variant_id]);
      if (!v || v.kind !== 'product') throw errors.validation('An ingredient must be a stocked product', 'المكوّن لازم يكون صنف في المخزن');
      if (key.product_id && v.product_id === key.product_id) throw errors.validation('A dish cannot contain itself', 'الطبق مايبقاش مكوّن في نفسه');
      await c.query(`INSERT INTO recipe_lines (tenant_id, product_id, option_id, ingredient_variant_id, qty, sort) VALUES ($1,$2,$3,$4,$5,$6)`, [tenantId, key.product_id ?? null, key.option_id ?? null, l.ingredient_variant_id, l.qty, i]);
    }
    // raw chicken is not a dish: an ingredient nobody decided about, never sold and with no recipe of its own, leaves the menu
    await c.query(`UPDATE products p SET menu_hidden=true FROM product_variants v
      WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[]) AND p.tenant_id=v.tenant_id AND p.id=v.product_id AND p.menu_hidden IS NULL
        AND NOT EXISTS (SELECT 1 FROM sale_lines sl WHERE sl.tenant_id=p.tenant_id AND sl.product_id=p.id)
        AND NOT EXISTS (SELECT 1 FROM recipe_lines r WHERE r.tenant_id=p.tenant_id AND r.product_id=p.id)`, [tenantId, lines.map((l) => l.ingredient_variant_id)]);
  }
  const recipeView = async (c: any, tenantId: string, productId: string | null, optionId: string | null) => {
    const r = await recipesFor(c, tenantId, productId ? [productId] : [], optionId ? [optionId] : []);
    const lines = (productId ? r.byProduct.get(productId) : r.byOption.get(optionId!)) || [];
    const cost = Math.round(lines.reduce((n, l) => n + l.qty * (l.cost || 0), 0) * 100) / 100;
    return { lines: lines.map((l) => ({ ...l, line_cost: Math.round(l.qty * (l.cost || 0) * 100) / 100 })), cost };
  };
  app.get('/products/:id/recipe', { preHandler: [needAny('restaurant.manage', 'product.cost'), needModule('recipes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => recipeView(c, t.id, id, null));
  });
  app.put('/products/:id/recipe', { preHandler: [need('restaurant.manage'), needModule('recipes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = recipeIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM products WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Product');
      await saveRecipe(c, t.id, { product_id: id }, b.lines);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'recipe.saved', target: { type: 'product', id, label: id }, after: { lines: b.lines.length } });
      return recipeView(c, t.id, id, null);
    });
  });
  app.put('/modifier-options/:id/recipe', { preHandler: [need('restaurant.manage'), needModule('recipes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = recipeIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM modifier_options WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Option');
      await saveRecipe(c, t.id, { option_id: id }, b.lines);
      return recipeView(c, t.id, null, id);
    });
  });
  /** Plate cost against menu price, dish by dish — the number a restaurant lives or dies by. */
  app.get('/restaurant/dish-costs', { preHandler: [needAny('report.financial', 'product.cost'), needModule('recipes')] }, async (req) => {
    const t = tenant(req);
    const list = await withTenant(t.id, (c) => dishCosts(c, t.id));
    return { items: list.map((d) => ({ ...d, margin: Math.round((d.price - d.cost) * 100) / 100, food_cost_pct: d.price > 0 ? Math.round((d.cost / d.price) * 1000) / 10 : null })) };
  });

  /* ================================================================ the floor */

  app.get('/floor', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const s = staff(req);
    const q = z.object({ branch_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const branches = await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' AND ($2::boolean OR id = ANY($3::uuid[])) ORDER BY is_main DESC, name`, [t.id, s.allBranches, s.branchIds]);
      const branchId = q.branch_id && branches.some((b) => b.id === q.branch_id) ? q.branch_id : branches[0]?.id;
      if (!branchId) return { branches, areas: [], tables: [], takeaway: [] };
      const areas = await rows<any>(c, `SELECT id, name FROM dining_areas WHERE tenant_id=$1 AND branch_id=$2 AND status='active' ORDER BY sort, name`, [t.id, branchId]);
      const tables = await rows<any>(c, `
        SELECT d.id, d.name, d.area_id, d.seats, k.id AS check_id, k.code, k.guests, k.opened_at, k.waiter_label,
               (SELECT coalesce(sum(i.qty * i.unit_price), 0) FROM check_items i WHERE i.tenant_id=k.tenant_id AND i.check_id=k.id AND i.status IN ('new','sent')) AS due,
               (SELECT count(*)::int FROM check_items i WHERE i.tenant_id=k.tenant_id AND i.check_id=k.id AND i.status='new') AS unsent,
               (SELECT count(*)::int FROM kitchen_tickets kt WHERE kt.tenant_id=k.tenant_id AND kt.source='table' AND kt.source_id=k.id AND kt.status='ready') AS ready
          FROM dining_tables d LEFT JOIN table_checks k ON k.tenant_id=d.tenant_id AND k.table_id=d.id AND k.status='open'
         WHERE d.tenant_id=$1 AND d.branch_id=$2 AND d.status='active' ORDER BY d.sort, d.name`, [t.id, branchId]);
      const takeaway = await rows<any>(c, `SELECT k.id AS check_id, k.code, k.opened_at, k.waiter_label, (SELECT coalesce(sum(i.qty * i.unit_price), 0) FROM check_items i WHERE i.tenant_id=k.tenant_id AND i.check_id=k.id AND i.status IN ('new','sent')) AS due
          FROM table_checks k WHERE k.tenant_id=$1 AND k.branch_id=$2 AND k.status='open' AND k.table_id IS NULL ORDER BY k.opened_at`, [t.id, branchId]);
      return { branches, branch_id: branchId, areas, tables: tables.map((x) => ({ ...x, due: num(x.due) })), takeaway: takeaway.map((x) => ({ ...x, due: num(x.due) })), settings: restaurantSettings(t.settings) };
    });
  });

  /** The menu a waiter takes orders from: what is on sale, and which items ask a question. */
  app.get('/floor/menu', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const categories = await rows<any>(c, `SELECT id, name FROM categories WHERE tenant_id=$1 ORDER BY sort, name`, [t.id]);
      const items = await rows<any>(c, `
        SELECT p.id AS product_id, v.id AS variant_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, v.price, p.category_id, coalesce(v.image_media_id, p.image_media_id) AS img,
               EXISTS (SELECT 1 FROM product_modifier_groups g WHERE g.tenant_id=p.tenant_id AND g.product_id=p.id) AS has_choices
          FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.status='active'
         WHERE p.tenant_id=$1 AND p.status='active' AND (p.sku IS NULL OR left(p.sku, 2) <> '__') AND p.menu_hidden IS NOT TRUE
         ORDER BY p.name, v.sort LIMIT 2000`, [t.id]);
      return { categories: categories.filter((k) => items.some((i) => i.category_id === k.id)), items: items.map((i) => ({ ...i, price: num(i.price), image_url: mediaUrl(i.img, 'sm') })) };
    });
  });

  app.post('/checks', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, table_id: uuid.nullish(), guests: z.coerce.number().int().min(1).max(60).default(1), customer_id: uuid.nullish(), note: optText(200) }).parse(req.body);
    checkBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => openCheck(c, floorCtx(req), b));
  });

  app.get('/checks/:id', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => checkView(c, floorCtx(req), id));
  });

  app.post('/checks/:id/items', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ items: z.array(itemIn).min(1).max(60), send: z.boolean().default(false) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      await addItems(c, floorCtx(req), id, b.items);
      if (b.send && t.modules.has('kitchen')) await sendRound(c, floorCtx(req), id);
      return checkView(c, floorCtx(req), id);
    });
  });

  app.post('/checks/:id/send', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ note: optText(200) }).parse(req.body || {});
    return withTenant(t.id, async (c) => ({ ...(await sendRound(c, floorCtx(req), id, b.note)), check: await checkView(c, floorCtx(req), id) }));
  });

  app.post('/check-items/:id/void', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: optText(200) }).parse(req.body || {});
    return withTenant(t.id, (c) => voidItem(c, floorCtx(req), id, b.reason));
  });

  app.post('/checks/:id/move', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ table_id: uuid }).parse(req.body);
    return withTenant(t.id, (c) => moveCheck(c, floorCtx(req), id, b.table_id));
  });

  app.post('/checks/:id/void', { preHandler: [need('table.serve'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => voidCheck(c, floorCtx(req), id, b.reason));
  });

  /** Pays all of it, or one guest's items, at the till the cashier is standing at. */
  app.post('/checks/:id/pay', { preHandler: [need('pos.sell'), needModule('restaurant')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({
      register_id: uuid, item_ids: z.array(uuid).max(200).nullish(), payments: z.array(paymentIn).min(1).max(6), customer_id: uuid.nullish(),
      discount_amount: z.coerce.number().min(0).max(1e9).nullish(), discount_pct: z.coerce.number().min(0).max(100).nullish(), discount_reason: optText(200),
      coupon_code: optText(24), redeem_points: z.coerce.number().int().min(0).max(1e7).nullish(), authorization: z.string().max(2000).nullish(),
    }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const pos = await posCtx(app, c, req, b.register_id, b.authorization);
      const out = await payCheck(c, floorCtx(req), pos, id, b);
      return { sale: { id: out.sale.id, code: out.sale.code, total: num(out.sale.total), change_given: num(out.sale.change_given) }, closed: out.closed };
    });
  });

  /* ================================================================ the kitchen */

  app.get('/kitchen', { preHandler: [need('kitchen.view'), needModule('kitchen')] }, async (req) => {
    const t = tenant(req); const s = staff(req);
    const q = z.object({ branch_id: uuid.optional(), station_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const branches = await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' AND ($2::boolean OR id = ANY($3::uuid[])) ORDER BY is_main DESC, name`, [t.id, s.allBranches, s.branchIds]);
      const branchId = q.branch_id && branches.some((b) => b.id === q.branch_id) ? q.branch_id : branches[0]?.id;
      const stations = branchId ? await rows<any>(c, `SELECT id, name FROM kitchen_stations WHERE tenant_id=$1 AND branch_id=$2 AND status='active' ORDER BY sort, name`, [t.id, branchId]) : [];
      const cfg = restaurantSettings(t.settings);
      const tickets = branchId ? await rows<any>(c, `
        SELECT k.*, s.name AS station FROM kitchen_tickets k LEFT JOIN kitchen_stations s ON s.id=k.station_id AND s.tenant_id=k.tenant_id
         WHERE k.tenant_id=$1 AND k.branch_id=$2 AND ($3::uuid IS NULL OR k.station_id=$3 OR k.station_id IS NULL)
           AND (k.status IN ('new','preparing') OR (k.status='ready' AND k.ready_at > now() - make_interval(mins => $4)))
         ORDER BY k.created_at LIMIT 200`, [t.id, branchId, q.station_id ?? null, Math.max(30, cfg.ticket_ready_minutes * 2)]) : [];
      return { branches, branch_id: branchId, stations, tickets, now: new Date().toISOString(), late_minutes: cfg.ticket_ready_minutes };
    });
  });

  app.post('/kitchen/:id/bump', { preHandler: [needAny('kitchen.bump', 'table.serve'), needModule('kitchen')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ to: z.enum(['new', 'preparing', 'ready', 'served', 'void']) }).parse(req.body);
    // the floor may only say a plate reached the table; cooking is the kitchen's to move
    if (b.to !== 'served' && !can(req, 'kitchen.bump')) throw errors.forbidden('Only the kitchen moves a ticket', 'kitchen.bump');
    return withTenant(t.id, (c) => bumpTicket(c, t.id, id, b.to));
  });
}

async function modifierGroups(c: any, tenantId: string) {
  const groups = await rows<any>(c, `SELECT id, name, min_select, max_select FROM modifier_groups WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [tenantId]);
  const opts = await rows<any>(c, `SELECT id, group_id, name, price_delta, is_default, sort FROM modifier_options WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [tenantId]);
  const used = await rows<any>(c, `SELECT group_id, count(*)::int AS n FROM product_modifier_groups WHERE tenant_id=$1 GROUP BY group_id`, [tenantId]);
  return groups.map((g) => ({ ...g, products: used.find((u) => u.group_id === g.id)?.n || 0, options: opts.filter((o) => o.group_id === g.id).map((o) => ({ ...o, price_delta: num(o.price_delta) })) }));
}

async function saveOptions(c: any, tenantId: string, groupId: string, options: { id?: string | null; name: string; price_delta: number; is_default: boolean }[]) {
  const keep: string[] = [];
  for (const [i, o] of options.entries()) {
    if (o.id) {
      const r = await row<any>(c, `UPDATE modifier_options SET name=$4, price_delta=$5, is_default=$6, sort=$7, status='active' WHERE tenant_id=$1 AND id=$2 AND group_id=$3 RETURNING id`, [tenantId, o.id, groupId, o.name, o.price_delta, o.is_default, i]);
      if (r) { keep.push(r.id); continue; }
    }
    const r = await row<any>(c, `INSERT INTO modifier_options (tenant_id, group_id, name, price_delta, is_default, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [tenantId, groupId, o.name, o.price_delta, o.is_default, i]);
    keep.push(r.id);
  }
  // an option that was sold stays in the sales it is on (they hold a snapshot); here it is simply no longer offered
  await c.query(`UPDATE modifier_options SET status='archived' WHERE tenant_id=$1 AND group_id=$2 AND NOT (id = ANY($3::uuid[]))`, [tenantId, groupId, keep]);
}
