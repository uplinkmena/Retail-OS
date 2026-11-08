import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { asPlatform, pone } from '../../platform/db';
import { errors } from '../../platform/errors';
import { passwordSchema } from '../../platform/http';
import { platformAudit } from '../../platform/audit';
import * as lic from '../../platform/license';
import { ccConfigured } from '../../platform/control-center';
import { newChallenge } from '../../platform/offline-activation';
import { activateOnline } from '../../platform/online-activation';
import { TEMPLATES } from '../../catalog/templates';
import { config } from '../../config';
import { createStore } from './service';

/**
 * The Windows program's first run: activate it, then open the shop — and nothing else opens until both are done.
 * Online with the serial from UPLINKO Control, or with no line at all: this PC shows a code, UPLINKO reads back
 * a grant, which the build verifies with the keys it carries. Then the business type, the shop's name and the
 * owner's own password. Only on the desktop edition, only while it has no shop, and only from this PC itself.
 */
const actor = { type: 'system' as const, id: null, label: 'first-run' };
const loopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export async function setupNeeded(): Promise<boolean> {
  if (config.edition !== 'desktop') return false;
  return !(await pone<any>(`SELECT 1 FROM tenants WHERE status <> 'deleted' LIMIT 1`));
}
const activated = (s: lic.LicenseState) => s.status === 'ok' || s.status === 'grace';

/**
 * Does this PC reach UPLINKO Control right now? A PC with no internet opens the activation on «من غير نت» (a licence file or a
 * code), not on the serial that needs the internet (second Windows test: it opened on the serial with the network unplugged).
 * Any answer at all counts; nothing within 2.5 s does not. Asked again after half a minute.
 */
let line = { at: 0, ok: false };
async function lineToControl(): Promise<boolean> {
  if (Date.now() - line.at < 30_000) return line.ok;
  let ok = false;
  try { await fetch(config.controlUrl, { method: 'HEAD', signal: AbortSignal.timeout(2500) }); ok = true; } catch { ok = false; }
  line = { at: Date.now(), ok };
  return ok;
}

export async function setupRoutes(app: FastifyInstance) {
  // every step but the first look is refused once a shop exists, and from anywhere but this PC
  const guard = async (req: FastifyRequest) => {
    if (config.edition !== 'desktop') throw errors.notFound('Setup');
    if (!loopback(req.ip)) throw errors.denied('Setup runs on the PC itself', 'الإعداد الأول بيتعمل من على الجهاز نفسه');
    if (!(await setupNeeded())) throw errors.state('Already set up', 'البرنامج متظبط خلاص');
  };

  app.get('/', async () => {
    if (config.edition !== 'desktop') return { needed: false };
    const needed = await setupNeeded();
    // once set up, the login page is told the one shop on this PC so nobody has to type its link
    if (!needed) return { needed: false, store: (await pone<any>(`SELECT slug FROM tenants WHERE status <> 'deleted' ORDER BY created_at LIMIT 1`))?.slug ?? null };
    const s = await lic.licenseState(null);
    return {
      // with a line: through the system credential when one is set (a server), or through Control's public door (the Windows program)
      needed, activated: activated(s), online: (await ccConfigured()) || (!!config.controlUrl && (await lineToControl())),
      license: { status: s.status, mode: s.mode, customer: (s as any).customer ?? null, expires_at: s.expires_at ?? null, days_left: s.days_left ?? null },
      types: TEMPLATES.filter((t) => t.code !== 'CUSTOM').map((t) => ({ code: t.code, ar: t.ar, en: t.en, icon: t.icon })),
    };
  });

  /**
   * With a line: the serial goes to UPLINKO Control, which binds it to this PC. The Windows program asks Control's public door for
   * the grant of this machine (src/platform/online-activation.ts) and needs no line afterwards; a copy that holds a system credential
   * activates through it as before.
   */
  app.post('/activate', { preHandler: guard }, async (req) => {
    const b = z.object({ key: z.string().trim().min(8).max(200) }).parse(req.body);
    if (!(await ccConfigured()) && config.controlUrl) {
      const r = await activateOnline(b.key);
      await platformAudit({ actor, action: 'license.activated', after: { license_id: r.state.license_id, status: r.state.status, how: 'online', license_code: r.license_code } });
      if (!activated(r.state)) throw errors.state('The licence is not in force', r.state.reason_ar || 'الترخيص ده مش شغال دلوقتي. كلّم UPLINKO.');
      return { activated: true, status: r.state.status, customer: r.customer, moved: r.moved };
    }
    const state = await lic.activate(b.key, { actor: null, label: 'desktop' });
    await platformAudit({ actor, action: 'license.activated', after: { license_id: state.license_id, status: state.status } });
    return { activated: activated(state), status: state.status };
  });
  /** With no line: the code this PC reads out to UPLINKO. */
  app.post('/challenge', { preHandler: guard }, async () => {
    const ch = await newChallenge('activate');
    return { code: ch.code };
  });
  /** The grant UPLINKO read back (or a licence file's text): verified here, with the keys this build carries. */
  app.post('/license', { preHandler: guard }, async (req) => {
    const b = z.object({ key: z.string().trim().min(20).max(8000) }).parse(req.body);
    const state = await lic.saveLicense(b.key, { tenantId: null, actor: null });
    await platformAudit({ actor, action: 'license.installed', after: { license_id: state.license_id, status: state.status, source: 'first-run' } });
    if (!activated(state)) throw errors.validation('That code does not activate this PC', 'الكود ده مابيفعّلش الجهاز ده — اتأكد إنه للكود اللي ظاهر قدامك');
    return { activated: true, status: state.status };
  });

  /** The shop itself: its kind, its name, and the owner, who chooses their own password. */
  app.post('/store', { preHandler: guard }, async (req) => {
    const b = z.object({
      template: z.string().trim().max(40), name: z.string().trim().min(2).max(120), owner_name: z.string().trim().min(2).max(80),
      phone: z.string().trim().regex(/^0?1[0-25]\d{8}$/, 'an Egyptian mobile number'), password: passwordSchema,
    }).parse(req.body);
    if (!activated(await lic.licenseState(null))) throw errors.state('Activate first', 'فعّل البرنامج الأول');
    const username = b.phone.startsWith('0') ? b.phone : `0${b.phone}`;
    const r = await createStore({ template: b.template, name: b.name, slug: 'shop', owner: { name: b.owner_name, username, password: b.password, phone: username }, branch: { name: 'الرئيسي' }, phone: username }, actor);
    // the owner just chose this password; asking them to change it again on the next screen would be silly
    await asPlatform((c) => c.query(`UPDATE users SET must_change_password=false WHERE tenant_id=$1 AND username=$2`, [r.tenant.id, username]));
    return { store: 'shop', username };
  });
}
