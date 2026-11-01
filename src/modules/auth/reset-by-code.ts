import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../../config';
import { pone, pq, rows, withTenant } from '../../platform/db';
import { ApiError, errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { hashPassword } from '../../platform/crypto';
import { passwordSchema } from '../../platform/http';
import { auditIn, platformAudit } from '../../platform/audit';
import { readLicense } from '../../platform/license';
import { looksLikeGrant, readGrant } from '../../platform/offline-activation';
import { ccValidate, ccConfigured } from '../../platform/control-center';
import { activationRecord, isActivationSerial } from '../../platform/online-activation';

/**
 * «نسيت كلمة السر؟» on the Windows program: the owner's password is reset with the activation code this PC was activated with.
 *
 * The code is the one thing UPLINKO and the owner both hold and nobody else does: the licence text UPLINKO sent, or the «بدون
 * إنترنت» code read back from UPLINKO Control for this very machine. Whoever can produce it could have activated the PC in the
 * first place, so letting them choose a new owner password gives away nothing new. The code is checked the way it was checked at
 * activation (signature, this machine) and must name the licence this PC runs under — a valid code for another shop opens nothing.
 * Only the desktop edition; held down per address; every attempt, refused or not, is in the audit log.
 */
const TICKET_MINUTES = 10;

type Proof = { ok: true; license_id: string; customer: string | null } | { ok: false; reason_ar: string };

/** The licence this PC runs under: the installation's own row, or the single shop's. */
async function installedLicenses(): Promise<{ format: string; token: string; code: string | null; customer: string | null }[]> {
  return pq<any>(`SELECT format, token, code, customer FROM licenses ORDER BY (tenant_id IS NULL) DESC`);
}

/** Does this code prove the licence this PC runs under? */
export async function proveActivationCode(code: string): Promise<Proof> {
  const t = (code || '').trim();
  const installed = await installedLicenses();
  if (!installed.length) return { ok: false, reason_ar: 'البرنامج ده لسه مش مفعّل.' };
  const none = { ok: false as const, reason_ar: 'الكود ده مش كود تفعيل الجهاز ده. اكتب الكود اللي UPLINKO بعتهولك أول مرة.' };

  // the serial the PC was activated with over the line: checked here against the hash kept at activation, no line needed
  if (await isActivationSerial(t)) {
    const rec = await activationRecord();
    return { ok: true, license_id: rec?.license_code || 'online', customer: rec?.customer ?? installed[0]?.customer ?? null };
  }

  if (looksLikeGrant(t)) {
    let g;
    try { g = await readGrant(t, { requireNonce: false }); } catch (e: any) {
      return { ok: false, reason_ar: e instanceof ApiError && e.messageAr ? e.messageAr : none.reason_ar };
    }
    for (const row of installed) {
      if (row.format !== 'uca1') continue;
      const mine = await readGrant(row.token, { requireNonce: false }).catch(() => null);
      if (mine && mine.lic === g.lic && mine.fp === g.fp) return { ok: true, license_id: g.lic, customer: row.customer };
    }
    return none;
  }

  if (t.split('.').length === 3) {
    const r = readLicense(t);
    if (!r.ok) return { ok: false, reason_ar: r.reason_ar };
    const id = r.claims.sub ? String(r.claims.sub) : '';
    for (const row of installed) {
      if (row.format !== 'jws') continue;
      const mine = readLicense(row.token);
      if (mine.ok && id && String(mine.claims.sub || '') === id) return { ok: true, license_id: id, customer: row.customer };
    }
    return none;
  }

  // a serial from UPLINKO Control: only Control can say what it is, so this one needs the line
  if (/^[A-Z0-9-]{10,60}$/i.test(t) && installed.some((r) => r.format === 'ulc1')) {
    if (!(await ccConfigured())) return { ok: false, reason_ar: 'الكود ده سيريال من مركز التحكم، والتأكد منه محتاج النت. جرّب تاني لما النت يرجع، أو استخدم كود «بدون إنترنت».' };
    let v: any;
    try { v = await ccValidate(t); } catch { return { ok: false, reason_ar: 'مقدرناش نكلّم مركز التحكم دلوقتي. جرّب تاني بعد شوية.' }; }
    const code = v?.license?.code ? String(v.license.code) : '';
    if (code && installed.some((r) => r.format === 'ulc1' && r.code === code)) return { ok: true, license_id: code, customer: installed.find((r) => r.format === 'ulc1')?.customer ?? null };
    return none;
  }
  return none;
}

const actor = { type: 'system' as const, id: null, label: 'activation-code' };

export async function resetByCodeRoutes(app: FastifyInstance) {
  const desktopOnly = () => { if (config.edition !== 'desktop') throw errors.notFound('Reset'); };
  const shop = async () => {
    const t = await pone<any>(`SELECT id, name FROM tenants WHERE status <> 'deleted' ORDER BY created_at LIMIT 1`);
    if (!t) throw errors.state('No shop on this PC yet', 'لسه مفيش محل على الجهاز ده.');
    return t;
  };
  const owners = (tenantId: string) => withTenant(tenantId, (c) => rows<any>(c, `SELECT id, username, name FROM users WHERE tenant_id=$1 AND is_owner AND status='active' AND deleted_at IS NULL ORDER BY created_at`, [tenantId]));

  /** The code: right, and the owner accounts it may reset; or why not. Six tries a quarter of an hour from one address. */
  app.post('/reset/verify', async (req) => {
    desktopOnly();
    const b = z.object({ code: z.string().trim().min(8).max(8000) }).parse(req.body);
    if (!(await hit(`rl:reset:${req.ip}`, 6, 900))) throw errors.rateLimited('Too many tries. Wait 15 minutes.');
    const t = await shop();
    const proof = await proveActivationCode(b.code);
    if (!proof.ok) {
      await platformAudit({ actor: { ...actor, ip: req.ip }, action: 'password.reset_refused', result: 'denied', reason: proof.reason_ar }).catch(() => undefined);
      throw new ApiError(400, 'bad_code', 'That is not the activation code of this PC', proof.reason_ar);
    }
    const users = await owners(t.id);
    if (!users.length) throw errors.state('No owner account', 'مفيش حساب مالك على المحل ده.');
    const ticket = (app as any).jwt.sign({ k: 'pwreset', lic: proof.license_id, tid: t.id }, { expiresIn: `${TICKET_MINUTES}m` });
    await platformAudit({ actor: { ...actor, ip: req.ip }, action: 'password.reset_code_accepted', after: { license_id: proof.license_id } }).catch(() => undefined);
    return { ok: true, ticket, shop: t.name, customer: proof.customer, users: users.map((u) => ({ id: u.id, username: u.username, name: u.name })), minutes: TICKET_MINUTES };
  });

  /** The new password, for one of the owner accounts, within the ticket's few minutes. */
  app.post('/reset/password', async (req) => {
    desktopOnly();
    const b = z.object({ ticket: z.string().min(10).max(2000), user_id: z.string().uuid(), password: passwordSchema }).parse(req.body);
    let claims: any;
    try { claims = (app as any).jwt.verify(b.ticket); } catch { throw new ApiError(410, 'ticket_expired', 'Start again from the code', 'الوقت خلص. اكتب كود التفعيل تاني.'); }
    if (claims?.k !== 'pwreset' || !claims.tid) throw new ApiError(410, 'ticket_expired', 'Start again from the code', 'الوقت خلص. اكتب كود التفعيل تاني.');
    const t = await shop();
    if (t.id !== claims.tid) throw errors.state('Not this shop', 'ابدأ من الأول.');
    const user = (await owners(t.id)).find((u) => u.id === b.user_id);
    if (!user) throw errors.validation('Not an owner account', 'الحساب ده مش حساب مالك.');
    await withTenant(t.id, async (c) => {
      await c.query(`UPDATE users SET password_hash=$3, must_change_password=false, password_changed_at=now(), session_version=session_version+1, failed_logins=0, locked_until=NULL WHERE id=$1 AND tenant_id=$2`, [user.id, t.id, hashPassword(b.password)]);
      await auditIn(c, { tenantId: t.id, actor: { ...actor, ip: req.ip }, action: 'auth.password_reset', target: { type: 'user', id: user.id, label: user.username }, after: { by: 'activation-code', license_id: claims.lic } });
    });
    await platformAudit({ actor: { ...actor, ip: req.ip }, action: 'password.reset_by_code', target: { type: 'user', id: user.id, label: user.username }, after: { license_id: claims.lic } }).catch(() => undefined);
    return { ok: true, username: user.username };
  });
}
