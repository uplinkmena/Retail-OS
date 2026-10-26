import { pone, pq } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { licenseState, forgetLicense, renewLease } from '../../platform/license';
import { trialSettings, sendFromUplinko, subscribeLink } from './core';

/**
 * The trials' clock. Each trial owner hears once, the days before the end that the platform chose, with a
 * «subscribe» link; and once more when it closes. A closed trial asks Control for a fresh lease every quarter
 * hour, so an extension UPLINKO grants opens it within minutes rather than at tomorrow's renewal.
 */
export async function trialsTick(force = false): Promise<void> {
  if (!force && !(await tickDue('trials', 290))) return;
  const s = await trialSettings();
  const rows = await pq<any>(`SELECT l.tenant_id, l.checked_at, t.name, t.slug, t.status,
      (SELECT u.phone FROM users u WHERE u.tenant_id=t.id AND u.is_owner AND u.deleted_at IS NULL AND u.phone IS NOT NULL ORDER BY u.created_at LIMIT 1) AS phone,
      (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.is_owner AND u.deleted_at IS NULL ORDER BY u.created_at LIMIT 1) AS owner
    FROM licenses l JOIN tenants t ON t.id=l.tenant_id WHERE l.plan='trial' AND t.status='active'`).catch(() => []);
  for (const r of rows) {
    try {
      forgetLicense(r.tenant_id);
      let st = await licenseState(r.tenant_id);
      if (st.mode === 'suspended' && (!r.checked_at || Date.now() - new Date(r.checked_at).getTime() > 15 * 60000)) {
        try { st = await renewLease(r.tenant_id, null); } catch { /* Control away: try again next round */ }
        await pq(`UPDATE licenses SET checked_at=now() WHERE tenant_id=$1`, [r.tenant_id]).catch(() => undefined);
      }
      if (!st.license_id || !r.phone) continue;
      const link = await subscribeLink(r.name);
      if (st.mode === 'suspended' && st.plan === 'trial') {
        await once(r.tenant_id, st.license_id, 'ended', () => sendFromUplinko(r.phone, [
          `${r.owner || ''}، التجربة المجانية لـ«${r.name}» خلصت، والنظام اتقفل لحد ما تشترك.`,
          'بياناتك كلها محفوظة زي ما هي، وأول ما تشترك بيرجع يشتغل على طول.',
          link ? `اشترك من هنا: ${link}` : 'كلّم UPLINKO عشان تشترك.'].join('\n'), `trial-ended:${st.license_id}`));
      } else if (st.plan === 'trial' && st.expires_at && st.mode !== 'suspended') {
        const left = new Date(st.expires_at).getTime() - Date.now();
        if (left > 0 && left <= s.remind_days * 86400000) {
          const day = new Date(st.expires_at).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long' });
          await once(r.tenant_id, st.license_id, 'reminder', () => sendFromUplinko(r.phone, [
            `${r.owner || ''}، التجربة المجانية لـ«${r.name}» بتخلص ${day}.`,
            'عشان الشغل مايقفش، اشترك قبلها — وكل اللي سجلته هيفضل زي ما هو.',
            link ? `اشترك من هنا: ${link}` : 'كلّم UPLINKO عشان تشترك.'].join('\n'), `trial-reminder:${st.license_id}`));
        }
      }
    } catch (e) { console.error('trials tick failed', r.tenant_id, e); }
  }
}

/** A notice is sent once per licence; one that could not go is tried again next round. */
async function once(tenantId: string, licenseId: string, kind: 'reminder' | 'ended', send: () => Promise<{ ok: boolean }>): Promise<void> {
  const had = await pone<any>(`SELECT ok FROM trial_notices WHERE tenant_id=$1 AND license_id=$2 AND kind=$3`, [tenantId, licenseId, kind]);
  if (had?.ok) return;
  const r = await send();
  await pq(`INSERT INTO trial_notices (tenant_id, license_id, kind, ok) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, license_id, kind) DO UPDATE SET ok=$4, sent_at=now()`, [tenantId, licenseId, kind, r.ok]);
}
