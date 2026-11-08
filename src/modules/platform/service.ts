import { PoolClient } from 'pg';
import { asPlatform, nextTenantCode, row, rows, pone, pq } from '../../platform/db';
import { hashPassword, tempPassword } from '../../platform/crypto';
import { errors } from '../../platform/errors';
import { Actor, auditIn, platformAuditIn } from '../../platform/audit';
import { templateByCode, BusinessTemplate } from '../../catalog/templates';
import { decorFor, decorStart, lookByKey, LookKey } from '../../catalog/themes';
import { LAYOUT_BY_LOOK } from '../pos/service';
import { ROLE_PRESETS } from '../../catalog/permissions';
import { withDependencies, MODULE_KEYS } from '../../catalog/modules';
import { config } from '../../config';
import { seedCatalog } from '../catalog/service';
import { assertGrowthAllowed } from '../../platform/license';

export type NewStore = {
  template: string; name: string; slug: string;
  owner: { name: string; username: string; password?: string | null; phone?: string | null };
  branch: { name: string; city?: string | null; address?: string | null; phone?: string | null };
  currency?: string; timezone?: string; locale?: string; country?: string; look?: LookKey; brand?: string | null;
  phone?: string | null;
};

export function defaultBranding(tpl: BusinessTemplate, look?: LookKey, brand?: string | null) {
  // every new store opens in its own trade's look («شكل نشاطك»: a roastery among its nuts and seeds, a bakery among its bread), in
  // that trade's colour and side; another look only when one is asked for. The template's own look still decides the till's layout.
  const l = lookByKey(look || 'nashat');
  const start = l.key === 'nashat' ? decorStart(decorFor(tpl.code)) : { brand: l.brand, mode: l.mode };
  return { look: l.key, mode: start.mode, brand: brand || start.brand, logo_media_id: null, receipt_header: null, receipt_footer: 'شكرًا لزيارتكم' };
}
export function defaultSettings(tpl: BusinessTemplate) {
  return { business: tpl.settings, units: tpl.units, starter_categories: tpl.categories, tax: { enabled: false, rate: 14, inclusive: tpl.settings.tax_inclusive },
    pos: { layout: LAYOUT_BY_LOOK[tpl.look] || 'grid' } };
}

/** Seeds the roles a template asks for; existing roles with the same code are left untouched. Returns the owner role id. */
async function seedRoles(c: PoolClient, tenantId: string, roleCodes: string[]): Promise<string> {
  const codes = Array.from(new Set(['owner', ...roleCodes]));
  for (const code of codes) {
    const p = ROLE_PRESETS[code];
    if (!p) continue;
    await c.query(`INSERT INTO roles(tenant_id, code, name, permissions, is_system) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, lower(code)) DO NOTHING`, [tenantId, code, p.ar, p.perms, code === 'owner']);
  }
  // the owner role always carries every permission that exists today (new permissions reach owners on deploy)
  await c.query(`UPDATE roles SET permissions=$2 WHERE tenant_id=$1 AND code='owner'`, [tenantId, ROLE_PRESETS.owner.perms]);
  return (await row<any>(c, `SELECT id FROM roles WHERE tenant_id=$1 AND code='owner'`, [tenantId]))!.id;
}

async function setModules(c: PoolClient, tenantId: string, keys: string[], by: string | null) {
  const on = new Set(withDependencies(keys));
  for (const k of MODULE_KEYS) {
    await c.query(`INSERT INTO tenant_modules(tenant_id, module, enabled, updated_by) VALUES ($1,$2,$3,$4)
      ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now()`, [tenantId, k, on.has(k), by]);
  }
  return Array.from(on);
}

/** The till every new shop gets, so its first sale needs no setting up. */
export const FIRST_TILL = { code: 'POS-1', name: 'كاشير 1' };

/**
 * The Windows program: a shop opened before stores came with a till (0.41.0 and older) gets that till too, at its main branch,
 * when it has none at all and sells at a till. A till the owner stopped is never brought back (it still exists).
 */
export async function ensureFirstTill(): Promise<number> {
  const made = await pq<any>(`
    INSERT INTO registers(tenant_id, branch_id, code, name)
    SELECT t.id, b.id, $1, $2 FROM tenants t JOIN branches b ON b.tenant_id=t.id AND b.is_main
     WHERE NOT EXISTS (SELECT 1 FROM registers r WHERE r.tenant_id=t.id)
       AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module='pos' AND m.enabled)
    RETURNING tenant_id`, [FIRST_TILL.code, FIRST_TILL.name]);
  return made.length;
}

/** Creates a complete, ready-to-use store in one transaction: store, modules, roles, main branch + warehouse, first till, owner. */
export async function createStore(input: NewStore, actor: Actor) {
  const tpl = templateByCode(input.template);
  if (!tpl) throw errors.validation('Unknown business template', 'نوع النشاط غير معروف');
  const generated = !input.owner.password;
  const password = input.owner.password || tempPassword();
  // a licence that ran out stops the system growing, and a new store is the biggest growth there is
  await assertGrowthAllowed('store');
  const result = await asPlatform(async (c) => {
    if (await row(c, `SELECT 1 FROM tenants WHERE lower(slug)=lower($1)`, [input.slug])) throw errors.conflict('Store link is taken', 'رابط المتجر مستخدم، اختر رابطًا آخر');
    const code = await nextTenantCode(c);
    const t = await row<any>(c, `INSERT INTO tenants(code, slug, name, business_template, currency, timezone, locale, country, phone, branding, settings, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, code, slug, name`,
      [code, input.slug, input.name, tpl.code, input.currency || 'EGP', input.timezone || 'Africa/Cairo', input.locale || 'ar', input.country || 'EG', input.phone ?? null,
        JSON.stringify(defaultBranding(tpl, input.look, input.brand)), JSON.stringify(defaultSettings(tpl)), actor.label]);
    const modules = await setModules(c, t.id, tpl.modules, null);
    const ownerRole = await seedRoles(c, t.id, tpl.roles);
    const br = await row<any>(c, `INSERT INTO branches(tenant_id, code, name, city, address, phone, is_main) VALUES ($1,'MAIN',$2,$3,$4,$5,true) RETURNING id`,
      [t.id, input.branch.name, input.branch.city ?? null, input.branch.address ?? null, input.branch.phone ?? null]);
    await c.query(`INSERT INTO warehouses(tenant_id, branch_id, code, name, kind, is_default) VALUES ($1,$2,'WH-MAIN',$3,'store',true)`, [t.id, br!.id, `مخزن ${input.branch.name}`]);
    if (modules.includes('warehouses') && tpl.code === 'ENTERPRISE_RETAIL') await c.query(`INSERT INTO warehouses(tenant_id, code, name, kind) VALUES ($1,'CENTRAL','المخزن المركزي','central')`, [t.id]);
    // the shop sells from its first minute: one till at the main branch (more are added from «الفروع والمخازن»)
    if (modules.includes('pos')) await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,$3,$4)`, [t.id, br!.id, FIRST_TILL.code, FIRST_TILL.name]);
    const u = await row<any>(c, `INSERT INTO users(tenant_id, username, name, phone, password_hash, is_owner, all_branches, must_change_password)
      VALUES ($1,$2,$3,$4,$5,true,true,true) RETURNING id, username`, [t.id, input.owner.username, input.owner.name, input.owner.phone ?? null, hashPassword(password)]);
    await c.query(`INSERT INTO user_roles(tenant_id, user_id, role_id) VALUES ($1,$2,$3)`, [t.id, u!.id, ownerRole]);
    await seedCatalog(c, t.id, tpl);
    await auditIn(c, { tenantId: t.id, actor, action: 'store.created', target: { type: 'store', id: t.id, label: t.name }, after: { template: tpl.code, modules, branch: input.branch.name, owner: u!.username } });
    await platformAuditIn(c, { tenantId: t.id, actor, action: 'tenant.create', target: { type: 'tenant', id: t.id, label: `${t.code} ${t.name}` }, after: { slug: t.slug, template: tpl.code } });
    return { tenant: t, owner: { id: u!.id, username: u!.username } };
  });
  return { ...result, temp_password: generated ? password : undefined };
}

/** Re-applies a template's modules and adds its missing roles. Data is never deleted; the look is only changed on request. */
export async function applyTemplate(c: PoolClient, tenantId: string, code: string, opts: { applyLook: boolean; by: string | null }) {
  const tpl = templateByCode(code);
  if (!tpl) throw errors.validation('Unknown business template', 'نوع النشاط غير معروف');
  const before = await row<any>(c, `SELECT business_template, branding FROM tenants WHERE id=$1`, [tenantId]);
  const prevMods = (await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [tenantId])).map((m) => m.module);
  const modules = await setModules(c, tenantId, tpl.modules, opts.by);
  await seedRoles(c, tenantId, tpl.roles);
  await seedCatalog(c, tenantId, tpl);
  const branding = opts.applyLook ? { ...before.branding, ...(({ look, mode, brand }) => ({ look, mode, brand }))(defaultBranding(tpl)) } : before.branding;
  await c.query(`UPDATE tenants SET business_template=$2, branding=$3, settings = settings || jsonb_build_object('business', $4::jsonb, 'units', $5::jsonb) WHERE id=$1`,
    [tenantId, tpl.code, JSON.stringify(branding), JSON.stringify(tpl.settings), JSON.stringify(tpl.units)]);
  return { before: { template: before.business_template, modules: prevMods }, after: { template: tpl.code, modules } };
}

/** First start: creates the first platform owner from BOOTSTRAP_PLATFORM_* when there is none. */
export async function bootstrapPlatform(): Promise<{ created: boolean }> {
  const any = await pone(`SELECT 1 FROM platform_admins LIMIT 1`);
  if (any || !config.bootstrapPlatformPassword) return { created: false };
  await pq(`INSERT INTO platform_admins(email, name, password_hash, role) VALUES ($1,'UPLINKO Owner',$2,'owner')`, [config.bootstrapPlatformEmail, hashPassword(config.bootstrapPlatformPassword)]);
  return { created: true };
}

/** Keeps every store's owner role in step with the permission catalogue after a deploy adds permissions. */
export async function syncOwnerRoles(): Promise<void> {
  await pq(`UPDATE roles SET permissions=$1 WHERE code='owner' AND is_system AND NOT (permissions @> $1 AND permissions <@ $1)`, [ROLE_PRESETS.owner.perms]);
}
