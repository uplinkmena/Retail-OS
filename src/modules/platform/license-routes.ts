import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../../config';
import { errors } from '../../platform/errors';
import { staff } from '../../platform/auth';
import { licenseState } from '../../platform/license';
import { activationRecord, checkRecord, checkinOnline, activateOnline } from '../../platform/online-activation';
import os from 'node:os';

/**
 * «الترخيص» in the Windows program, for the shop: what this PC's licence is, when it ends, the last word from UPLINKO, and the two
 * things the owner can do with it — check now (a renewal arrives at once), and let this PC go to move the licence to a new one.
 *
 * These routes are outside the write lock on purpose (src/index.ts): a PC whose licence moved away is read-only, and must still be
 * able to ask UPLINKO again — an operator who brought it back is heard the moment the owner presses «اتأكد دلوقتي».
 */

const dayWords = (n: number) => (n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يوم`);

/** What every screen may know (the banner at the top): the state, and a sentence when there is something to say. */
export async function licenseBanner() {
  const s = await licenseState(null);
  const last = await checkRecord().catch(() => null);
  const days = typeof s.days_left === 'number' ? s.days_left : null;
  let say: string | null = null, tone: 'info' | 'warning' | 'danger' = 'info';
  if (s.read_only) { say = last?.message_ar || 'الترخيص اتوقف على الجهاز ده. البرنامج للقراية بس.'; tone = 'danger'; }
  else if (s.status === 'grace') { say = `الترخيص خلص، وفاضل ${Math.max(0, (s.grace_days ?? 0) + (days ?? 0))} يوم سماح. كلّم UPLINKO يجدّده.`; tone = 'danger'; }
  else if (s.status === 'expired') { say = 'الترخيص خلص. البيع شغال، بس مش هتقدر تزوّد فروع أو كاشيرات أو مستخدمين لحد ما يتجدّد.'; tone = 'danger'; }
  else if (days !== null && days <= 7) { say = days <= 0 ? 'الترخيص بيخلص النهارده. كلّم UPLINKO يجدّده.' : `الترخيص بيخلص بعد ${dayWords(days)}. كلّم UPLINKO يجدّده.`; tone = 'warning'; }
  return { status: s.status, read_only: !!s.read_only, blocked: !!s.blocked, days_left: days, expires_at: s.expires_at ?? null, say, tone };
}

export async function licenseRoutes(app: FastifyInstance) {
  const desk = () => { if (config.edition !== 'desktop') throw errors.notFound('Licence'); };
  const owner = (req: FastifyRequest) => {
    desk();
    const s = staff(req);
    if (!s.isOwner) throw errors.denied('Only the owner of the shop manages the licence', 'الترخيص لصاحب المحل بس.');
    return s;
  };

  app.get('/license', async (req) => {
    desk();
    const banner = await licenseBanner();
    if (!staff(req).isOwner) return { banner };
    const [s, act, last] = await Promise.all([licenseState(null), activationRecord().catch(() => null), checkRecord().catch(() => null)]);
    return {
      banner,
      state: { status: s.status, mode: s.mode, read_only: !!s.read_only, blocked: !!s.blocked, reason_ar: s.reason_ar ?? null, format: s.format ?? null,
        license_code: act?.license_code ?? last?.license_code ?? s.license_id ?? null, customer: act?.customer ?? last?.customer ?? (s as any).customer ?? null,
        expires_at: s.expires_at ?? null, days_left: s.days_left ?? null, grace_days: s.grace_days ?? null, limits: s.limits ?? {} },
      pc: { name: os.hostname(), installation: act?.installation ?? null, device: act?.device ?? null, activated_at: act?.at ?? null, how: act ? 'online' : (s.format === 'uca1' ? 'code' : null) },
      last_check: last,
      // checking in needs UPLINKO's address and a licence from UPLINKO (a code typed by hand counts: it is the same kind of grant)
      can_check: !!config.controlUrl && s.format === 'uca1',
      online: !!config.controlUrl,
    };
  });

  /** «اتأكد دلوقتي»: ask UPLINKO now (a renewal arrives at once; a PC brought back starts working again). */
  app.post('/license/check', async (req) => {
    owner(req);
    const r = await checkinOnline('renew');
    return { check: r, banner: await licenseBanner() };
  });

  /**
   * Activate this PC again with the serial, after the shop is open: a PC the licence moved away from by mistake, or one whose place
   * was freed. It is the first-run activation, so the same rules hold (a move counts as one of the year's two).
   */
  app.post('/license/activate', async (req) => {
    owner(req);
    if (!config.controlUrl) throw errors.state('This copy does not activate online', 'النسخة دي مش متظبطة للتفعيل بالنت.');
    const key = String((req.body as any)?.key || '').trim();
    const r = await activateOnline(key);
    return { activated: r.state.status === 'ok' || r.state.status === 'grace', customer: r.customer, moved: r.moved, banner: await licenseBanner() };
  });

  /** Let this PC go: its place under the licence is freed at UPLINKO, so the same serial activates a new PC. This PC goes read-only. */
  app.post('/license/release', async (req) => {
    owner(req);
    const b = (req.body || {}) as { confirm?: string };
    if (String(b.confirm || '').trim() !== 'انقل') throw errors.validation('Type the word to confirm', 'اكتب كلمة «انقل» عشان نتأكد');
    const r = await checkinOnline('release');
    return { check: r, banner: await licenseBanner() };
  });
}
