/**
 * «كود الدفع»: what the till shows a customer who pays by InstaPay or a wallet — the shop's InstaPay address or payment link as a
 * QR code, and its wallet numbers written out. Kept in the store's settings (Settings › كود الدفع) and sent with /me so the till
 * has it without asking.
 */
export type PayQr = { instapay: { address: string | null; link: string | null } | null; wallets: { label: string; number: string }[] };
const clean = (v: any, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
export function payQr(settings: any): PayQr | null {
  const p = settings?.pay_qr;
  if (!p || typeof p !== 'object') return null;
  const address = clean(p.instapay?.address, 120); const link = clean(p.instapay?.link, 300);
  const wallets = Array.isArray(p.wallets) ? p.wallets.map((w: any) => ({ label: clean(w?.label, 40) || '', number: clean(w?.number, 30) || '' })).filter((w: any) => w.label && w.number).slice(0, 4) : [];
  if (!address && !link && !wallets.length) return null;
  return { instapay: address || link ? { address, link: link && /^https:\/\//i.test(link) ? link : null } : null, wallets };
}
