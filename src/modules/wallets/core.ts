import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { sha256 } from '../../platform/crypto';
import { num } from '../inventory/service';
import { nextCounter } from '../catalog/service';
import { shiftTotals } from '../pos/shifts';
import { type Parsed, type WalletKind, parseMessage } from './parse';

/**
 * Wallets and top-up (docs/WALLETS.md). An operation moves a wallet's balance one way and the drawer's cash the other, and earns
 * the shop its fee. The drawer's part counts in the open shift (src/modules/pos/shifts.ts adds it), so the drawer still balances.
 *
 *   send      the customer pays cash, the shop sends from its wallet     wallet −(amount + provider fee)   drawer +(amount + fee)
 *   cash_out  the customer sends to the shop, the shop pays cash          wallet +amount                    drawer −(amount − fee)
 *   topup     credit or a voucher from the machine or the line          wallet −amount                    drawer +(amount + fee)
 *   bill      a bill paid from the machine                               wallet −amount                    drawer +(amount + fee)
 *   receive   the customer paid for goods into the wallet                wallet +amount                    drawer 0
 *   fund      the shop puts balance in (from the drawer or from outside) wallet +amount                    drawer −amount or 0
 *   withdraw  the shop takes balance out (to the drawer or outside)      wallet −amount                    drawer +amount or 0
 *   adjust    the records set to what the provider says                  wallet ±amount                    drawer 0
 */

export type WlCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string };
export type Op = 'send' | 'cash_out' | 'topup' | 'bill' | 'receive' | 'fund' | 'withdraw' | 'adjust';
export const FEE_OPS = ['send', 'cash_out', 'topup', 'bill'] as const;
const r2 = (n: number) => Math.round(n * 100) / 100;
const todayIn = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });

/** What the shop's own price list says for this amount: a percentage and a fixed part, held between a floor and a ceiling, rounded up to a pound. */
export function feeFor(rule: { pct: any; fixed: any; min_fee: any; max_fee: any } | null, amount: number): number {
  if (!rule) return 0;
  let f = (amount * num(rule.pct)) / 100 + num(rule.fixed);
  f = Math.max(f, num(rule.min_fee));
  if (rule.max_fee !== null && rule.max_fee !== undefined) f = Math.min(f, num(rule.max_fee));
  return f > 0 ? Math.ceil(r2(f) - 1e-9) : 0;
}
export function effects(op: Op, amount: number, fee: number, providerFee: number, opts: { from_drawer?: boolean; to_drawer?: boolean; sign?: 1 | -1 } = {}): { balance: number; cash: number } {
  switch (op) {
    case 'send': return { balance: -r2(amount + providerFee), cash: r2(amount + fee) };
    case 'cash_out': return { balance: r2(amount), cash: -r2(amount - fee) };
    case 'topup': case 'bill': return { balance: -r2(amount), cash: r2(amount + fee) };
    case 'receive': return { balance: r2(amount), cash: 0 };
    case 'fund': return { balance: r2(amount), cash: opts.from_drawer ? -r2(amount) : 0 };
    case 'withdraw': return { balance: -r2(amount), cash: opts.to_drawer ? r2(amount) : 0 };
    case 'adjust': return { balance: r2(amount) * (opts.sign ?? 1), cash: 0 };
  }
}

/** The open shift whose drawer this money goes through: the register's own, or the only one open in the shop. */
async function shiftFor(c: PoolClient, tenantId: string, registerId: string | null): Promise<{ id: string; register_id: string; branch_id: string } | null> {
  if (registerId) return row<any>(c, `SELECT id, register_id, branch_id FROM shifts WHERE tenant_id=$1 AND register_id=$2 AND status='open' ORDER BY opened_at DESC LIMIT 1`, [tenantId, registerId]);
  const open = await rows<any>(c, `SELECT id, register_id, branch_id FROM shifts WHERE tenant_id=$1 AND status='open' LIMIT 2`, [tenantId]);
  return open.length === 1 ? open[0] : null;
}

export type OpIn = {
  wallet_id: string; op: Op; amount: number; fee?: number | null; provider_fee?: number | null; counterparty?: string | null; counterparty_name?: string | null;
  customer_id?: string | null; reference?: string | null; note?: string | null; register_id?: string | null; from_drawer?: boolean; to_drawer?: boolean; sign?: 1 | -1;
  source?: 'manual' | 'message' | 'sheet'; inbox_id?: string | null;
};
export async function recordOp(c: PoolClient, ctx: WlCtx, b: OpIn): Promise<any> {
  const w = await row<any>(c, `SELECT * FROM wl_wallets WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, b.wallet_id]);
  if (!w) throw errors.notFound('Wallet');
  if (w.status !== 'active') throw errors.state('Archived', 'المحفظة دي متقفلة');
  const amount = r2(b.amount);
  if (!(amount > 0)) throw errors.validation('Amount', 'المبلغ لازم يكون أكبر من صفر');
  const source = b.source || 'manual';
  const rule = FEE_OPS.includes(b.op as any) ? await row<any>(c, `SELECT * FROM wl_fees WHERE tenant_id=$1 AND wallet_id=$2 AND op=$3`, [ctx.tenantId, w.id, b.op]) : null;
  const fee = b.fee === null || b.fee === undefined ? feeFor(rule, amount) : r2(b.fee);
  if (b.op === 'cash_out' && fee >= amount) throw errors.validation('Fee', 'العمولة أكبر من المبلغ');
  const providerFee = r2(b.provider_fee || 0);
  const commission = rule ? r2((amount * num(rule.provider_pct)) / 100) : 0;
  const eff = effects(b.op, amount, FEE_OPS.includes(b.op as any) ? fee : 0, providerFee, b);
  // the records may not spend more than the wallet holds — unless the provider's own message says it already happened
  if (eff.balance < 0 && num(w.balance) + eff.balance < -0.004 && source === 'manual') throw errors.state('Wallet short', `رصيد «${w.name}» ${num(w.balance)} بس`);
  const sh = await shiftFor(c, ctx.tenantId, b.register_id ?? null);
  if (eff.cash < 0 && sh && source === 'manual') {
    const tt = await shiftTotals(c, ctx.tenantId, sh.id);
    if (tt.expected_cash + eff.cash < -0.004) throw errors.state('Drawer short', `الدرج فيه ${tt.expected_cash} بس`);
  }
  if (b.reference && (await row(c, `SELECT 1 FROM wl_ops WHERE tenant_id=$1 AND wallet_id=$2 AND reference=$3 AND status='done'`, [ctx.tenantId, w.id, b.reference]))) throw errors.conflict('Recorded already', 'العملية دي متسجلة قبل كده بنفس الرقم');
  const code = `WL-${String(await nextCounter(c, ctx.tenantId, 'wl_op')).padStart(5, '0')}`;
  const o = await row<any>(c, `INSERT INTO wl_ops (tenant_id, code, wallet_id, op, amount, fee, provider_fee, commission, balance_effect, cash_effect, counterparty, counterparty_name, customer_id, reference, note, source, inbox_id, branch_id, register_id, shift_id, created_by, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
    [ctx.tenantId, code, w.id, b.op, amount, FEE_OPS.includes(b.op as any) ? fee : 0, providerFee, commission, eff.balance, eff.cash, b.counterparty ?? null, b.counterparty_name ?? null, b.customer_id ?? null, b.reference ?? null, b.note ?? null, source, b.inbox_id ?? null,
      sh?.branch_id ?? null, sh?.register_id ?? b.register_id ?? null, eff.cash !== 0 ? sh?.id ?? null : null, ctx.userId, ctx.userLabel]);
  await c.query(`UPDATE wl_wallets SET balance = balance + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, w.id, eff.balance]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `wallet.${b.op}`, target: { type: 'wl_op', id: o!.id, label: `${code} ${w.name}` }, after: { amount, fee: num(o!.fee), source } });
  return opOut(o, w);
}
export const opOut = (o: any, w?: any) => o && ({ ...o, amount: num(o.amount), fee: num(o.fee), provider_fee: num(o.provider_fee), commission: num(o.commission), balance_effect: num(o.balance_effect), cash_effect: num(o.cash_effect),
  profit: r2(num(o.fee) + num(o.commission) - num(o.provider_fee)), wallet_name: w?.name ?? o.wallet_name ?? null, wallet_kind: w?.kind ?? o.wallet_kind ?? null });

/** Takes an operation back: the wallet and the drawer return to where they were. Only while its shift is still open. */
export async function voidOp(c: PoolClient, ctx: WlCtx, id: string, reason: string): Promise<any> {
  const o = await row<any>(c, `SELECT o.*, s.status AS shift_status FROM wl_ops o LEFT JOIN shifts s ON s.id=o.shift_id AND s.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.id=$2 FOR UPDATE OF o`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Operation');
  if (o.status !== 'done') throw errors.state('Voided already', 'العملية دي اتلغت قبل كده');
  if (o.shift_id && o.shift_status !== 'open') throw errors.state('Shift closed', 'الوردية بتاعتها اتقفلت. سجّل عملية تصحيح بدالها.');
  const u = await row<any>(c, `UPDATE wl_ops SET status='void', void_reason=$3, voided_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason]);
  await c.query(`UPDATE wl_wallets SET balance = balance - $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, o.wallet_id, num(o.balance_effect)]);
  if (o.inbox_id) await c.query(`UPDATE wl_inbox SET status='new', op_id=NULL WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, o.inbox_id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'wallet.void', target: { type: 'wl_op', id, label: o.code }, after: { reason } });
  return opOut(u);
}
/** «ده كان سحب مش تحويل»: the same money, the right kind — the old one taken back, a new one in its place, the message kept on it. */
export async function retypeOp(c: PoolClient, ctx: WlCtx, id: string, op: Op, fee?: number | null): Promise<any> {
  const o = await row<any>(c, `SELECT * FROM wl_ops WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Operation');
  await voidOp(c, ctx, id, `اتغيّرت لـ ${op}`);
  const n = await recordOp(c, ctx, { wallet_id: o.wallet_id, op, amount: num(o.amount), fee: fee ?? null, provider_fee: num(o.provider_fee), counterparty: o.counterparty, counterparty_name: o.counterparty_name, customer_id: o.customer_id,
    reference: o.reference, note: o.note, register_id: o.register_id, source: o.source === 'message' ? 'message' : 'manual', inbox_id: o.inbox_id });
  if (o.inbox_id) await c.query(`UPDATE wl_inbox SET status='recorded', op_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, o.inbox_id, n.id]);
  return n;
}

/* ---------------------------------------------------------------- messages from the shop's phone */

/** Which way a clear message goes, for each kind of wallet: a line's money in is a customer cashing out; InstaPay in is a payment. */
export function opForMessage(kind: WalletKind, dir: 'in' | 'out'): Op {
  if (kind === 'instapay' || kind === 'bank') return dir === 'in' ? 'receive' : 'send';
  if (kind === 'fawry' || kind === 'aman' || kind === 'masary') return dir === 'in' ? 'fund' : 'topup';
  return dir === 'in' ? 'cash_out' : 'send';
}

export type Device = { id: string; tenant_id: string; name: string; wallet_ids: string[]; register_id: string | null; auto: boolean };
/**
 * One forwarded message. Kept once (the same text twice is the same message), read, matched to the wallet it is about, and —
 * when it says clearly how much and which way — joined to the operation someone already typed for it, or made into one.
 */
export async function ingest(c: PoolClient, d: Device, m: { sender: string; text: string; at: Date | null; sim: string | null }): Promise<{ duplicate?: boolean; inbox_id?: string; op?: any; parsed?: Parsed }> {
  const T = d.tenant_id;
  const wallets = d.wallet_ids.length ? await rows<any>(c, `SELECT * FROM wl_wallets WHERE tenant_id=$1 AND id = ANY($2::uuid[]) AND status='active' ORDER BY sort, created_at`, [T, d.wallet_ids]) : [];
  const own = wallets.map((w) => w.number).filter(Boolean);
  const parsed = parseMessage(m.sender, m.text, own);
  const byKind = wallets.filter((w) => parsed.provider && w.kind === parsed.provider);
  const simIdx = m.sim ? Number(String(m.sim).replace(/\D/g, '')) - 1 : -1;
  const wallet = byKind.length === 1 ? byKind[0] : wallets.length === 1 ? wallets[0] : simIdx >= 0 && wallets[simIdx] && (!parsed.provider || wallets[simIdx].kind === parsed.provider) ? wallets[simIdx] : byKind[0] ?? null;
  const ins = await row<any>(c, `INSERT INTO wl_inbox (tenant_id, device_id, wallet_id, sender, text, sim, received_at, hash, parsed) VALUES ($1,$2,$3,$4,$5,$6,coalesce($7, now()),$8,$9)
      ON CONFLICT (tenant_id, hash) DO NOTHING RETURNING id`, [T, d.id, wallet?.id ?? null, m.sender || null, m.text, m.sim, m.at, sha256(`${m.sender}|${m.text}`), JSON.stringify(parsed)]);
  if (!ins) return { duplicate: true };
  if (wallet && parsed.balance !== null) await c.query(`UPDATE wl_wallets SET reported_balance=$3, reported_at=now() WHERE tenant_id=$1 AND id=$2`, [T, wallet.id, parsed.balance]);
  if (!wallet || !parsed.confident) return { inbox_id: ins.id, parsed };
  const ctx: WlCtx = { tenantId: T, actor: { type: 'system', id: d.id, label: d.name }, userId: null, userLabel: d.name, timezone: 'Africa/Cairo' };
  // someone typed it already: same wallet, same amount, same way, in the last half hour, not joined to a message yet
  const sign = parsed.dir === 'in' ? 1 : -1;
  const typed = await row<any>(c, `SELECT * FROM wl_ops WHERE tenant_id=$1 AND wallet_id=$2 AND status='done' AND inbox_id IS NULL AND amount=$3 AND sign(balance_effect)=$4
        AND created_at > now() - interval '30 minutes' AND ($5::text IS NULL OR counterparty IS NULL OR counterparty=$5) ORDER BY created_at DESC LIMIT 1`, [T, wallet.id, parsed.amount, sign, parsed.counterparty]);
  if (typed) {
    const o = await row<any>(c, `UPDATE wl_ops SET inbox_id=$3, reference=coalesce(reference, $4), counterparty=coalesce(counterparty, $5), counterparty_name=coalesce(counterparty_name, $6), provider_fee = CASE WHEN provider_fee=0 AND $7::numeric IS NOT NULL AND op='send' THEN $7 ELSE provider_fee END
        WHERE tenant_id=$1 AND id=$2 RETURNING *`, [T, typed.id, ins.id, parsed.ref, parsed.counterparty, parsed.name, parsed.fee]);
    await c.query(`UPDATE wl_inbox SET status='recorded', op_id=$3 WHERE tenant_id=$1 AND id=$2`, [T, ins.id, typed.id]);
    return { inbox_id: ins.id, op: opOut(o, wallet), parsed };
  }
  if (!d.auto) return { inbox_id: ins.id, parsed };
  if (parsed.ref && (await row(c, `SELECT 1 FROM wl_ops WHERE tenant_id=$1 AND wallet_id=$2 AND reference=$3 AND status='done'`, [T, wallet.id, parsed.ref]))) return { inbox_id: ins.id, parsed };
  const op = await recordOp(c, ctx, { wallet_id: wallet.id, op: opForMessage(wallet.kind, parsed.dir!), amount: parsed.amount!, provider_fee: parsed.dir === 'out' ? parsed.fee : 0, counterparty: parsed.counterparty, counterparty_name: parsed.name,
    reference: parsed.ref, register_id: d.register_id, source: 'message', inbox_id: ins.id });
  await c.query(`UPDATE wl_inbox SET status='recorded', op_id=$3 WHERE tenant_id=$1 AND id=$2`, [T, ins.id, op.id]);
  return { inbox_id: ins.id, op, parsed };
}

/* ---------------------------------------------------------------- the desk and the day */

export async function walletsOut(c: PoolClient, tenantId: string): Promise<any[]> {
  const list = await rows<any>(c, `SELECT w.*,
        coalesce((SELECT sum(o.amount) FROM wl_ops o WHERE o.tenant_id=w.tenant_id AND o.wallet_id=w.id AND o.status='done' AND o.balance_effect < 0 AND o.created_at >= date_trunc('day', now())), 0) AS out_today,
        coalesce((SELECT sum(o.amount) FROM wl_ops o WHERE o.tenant_id=w.tenant_id AND o.wallet_id=w.id AND o.status='done' AND o.balance_effect < 0 AND o.created_at >= date_trunc('month', now())), 0) AS out_month,
        (SELECT json_agg(json_build_object('op', f.op, 'pct', f.pct, 'fixed', f.fixed, 'min_fee', f.min_fee, 'max_fee', f.max_fee, 'provider_pct', f.provider_pct)) FROM wl_fees f WHERE f.tenant_id=w.tenant_id AND f.wallet_id=w.id) AS fees
      FROM wl_wallets w WHERE w.tenant_id=$1 AND w.status='active' ORDER BY w.sort, w.created_at`, [tenantId]);
  return list.map((w) => ({ ...w, balance: num(w.balance), reported_balance: w.reported_balance === null ? null : num(w.reported_balance), daily_limit: w.daily_limit === null ? null : num(w.daily_limit), monthly_limit: w.monthly_limit === null ? null : num(w.monthly_limit),
    out_today: num(w.out_today), out_month: num(w.out_month), fees: (w.fees || []).map((f: any) => ({ ...f, pct: num(f.pct), fixed: num(f.fixed), min_fee: num(f.min_fee), max_fee: f.max_fee === null ? null : num(f.max_fee), provider_pct: num(f.provider_pct) })) }));
}

/** A day's operations and what they add up to: volume and fees by wallet and kind, and the drawer's share. */
export async function daySummary(c: PoolClient, tenantId: string, timezone: string, day?: string): Promise<any> {
  const d = day || todayIn(timezone);
  const ops = (await rows<any>(c, `SELECT o.*, w.name AS wallet_name, w.kind AS wallet_kind FROM wl_ops o JOIN wl_wallets w ON w.id=o.wallet_id AND w.tenant_id=o.tenant_id
      WHERE o.tenant_id=$1 AND (o.created_at AT TIME ZONE $3)::date = $2::date ORDER BY o.created_at DESC LIMIT 1000`, [tenantId, d, timezone])).map((o) => opOut(o));
  const done = ops.filter((o) => o.status === 'done');
  const sum = (xs: any[], k: string) => r2(xs.reduce((s, x) => s + Number(x[k] || 0), 0));
  const byWallet = new Map<string, any>();
  for (const o of done) {
    const w = byWallet.get(o.wallet_id) || { wallet_id: o.wallet_id, name: o.wallet_name, kind: o.wallet_kind, count: 0, in: 0, out: 0, fees: 0, commission: 0 };
    w.count++; if (o.balance_effect > 0) w.in = r2(w.in + o.amount); else w.out = r2(w.out + o.amount); w.fees = r2(w.fees + o.fee); w.commission = r2(w.commission + o.commission);
    byWallet.set(o.wallet_id, w);
  }
  const byOp: Record<string, { count: number; amount: number; fees: number }> = {};
  for (const o of done) { const x = byOp[o.op] || { count: 0, amount: 0, fees: 0 }; x.count++; x.amount = r2(x.amount + o.amount); x.fees = r2(x.fees + o.fee); byOp[o.op] = x; }
  const inbox = await rows<any>(c, `SELECT i.id, i.sender, i.text, i.parsed, i.received_at, i.wallet_id, w.name AS wallet_name FROM wl_inbox i LEFT JOIN wl_wallets w ON w.id=i.wallet_id AND w.tenant_id=i.tenant_id
      WHERE i.tenant_id=$1 AND i.status='new' AND i.created_at > now() - interval '3 days' ORDER BY i.created_at DESC LIMIT 50`, [tenantId]);
  return { day: d, today: todayIn(timezone), ops, inbox,
    totals: { count: done.length, volume: sum(done, 'amount'), fees: sum(done, 'fee'), commission: sum(done, 'commission'), provider_fees: sum(done, 'provider_fee'), profit: r2(sum(done, 'fee') + sum(done, 'commission') - sum(done, 'provider_fee')),
      cash_in: r2(done.filter((o) => o.cash_effect > 0).reduce((s, o) => s + o.cash_effect, 0)), cash_out: r2(-done.filter((o) => o.cash_effect < 0).reduce((s, o) => s + o.cash_effect, 0)),
      from_messages: done.filter((o) => o.source === 'message').length, voided: ops.length - done.length },
    by_wallet: [...byWallet.values()], by_op: byOp };
}

/** The end of the day: each wallet's counted balance against the records; a difference can be set right with one adjustment each. */
export async function closeDay(c: PoolClient, ctx: WlCtx, b: { lines: { wallet_id: string; counted: number }[]; fix?: boolean; note?: string | null }): Promise<any> {
  const day = todayIn(ctx.timezone);
  const ws = await walletsOut(c, ctx.tenantId);
  const lines = b.lines.map((l) => { const w = ws.find((x) => x.id === l.wallet_id); if (!w) throw errors.notFound('Wallet'); return { wallet_id: w.id, name: w.name, expected: w.balance, counted: r2(l.counted), diff: r2(l.counted - w.balance) }; });
  if (b.fix) for (const l of lines) if (Math.abs(l.diff) >= 0.01) await recordOp(c, ctx, { wallet_id: l.wallet_id, op: 'adjust', amount: Math.abs(l.diff), sign: l.diff > 0 ? 1 : -1, note: `تقفيل ${day}`, source: 'manual' });
  const s = await daySummary(c, ctx.tenantId, ctx.timezone, day);
  const k = await row<any>(c, `INSERT INTO wl_closings (tenant_id, day, lines, totals, note, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, day, JSON.stringify(lines), JSON.stringify(s.totals), b.note ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'wallet.closed', target: { type: 'wl_closing', id: k!.id, label: day }, after: { lines: lines.length, fixed: !!b.fix } });
  return { ...k, day };
}

/* ---------------------------------------------------------------- a statement from the machine or the bank */

export type SheetRow = { at?: string | null; amount: number; dir?: 'in' | 'out' | null; op?: Op | null; reference?: string | null; counterparty?: string | null; fee?: number | null };
/**
 * A statement (Fawry's daily report, a bank's) laid over the records: a row whose reference or amount is already recorded is
 * matched; the rest are added as operations from the sheet, so the day is whole.
 */
export async function importStatement(c: PoolClient, ctx: WlCtx, walletId: string, list: SheetRow[], add: boolean): Promise<{ matched: number; added: number; missing: SheetRow[] }> {
  const w = await row<any>(c, `SELECT * FROM wl_wallets WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, walletId]);
  if (!w) throw errors.notFound('Wallet');
  const used = new Set<string>(); let matched = 0; let added = 0; const missing: SheetRow[] = [];
  for (const r of list) {
    const sign = (r.dir || (r.op && ['receive', 'fund', 'cash_out'].includes(r.op) ? 'in' : 'out')) === 'in' ? 1 : -1;
    const hit = r.reference ? await row<any>(c, `SELECT id FROM wl_ops WHERE tenant_id=$1 AND wallet_id=$2 AND reference=$3 AND status='done'`, [ctx.tenantId, w.id, r.reference]) : null;
    const near = hit || (await row<any>(c, `SELECT id FROM wl_ops WHERE tenant_id=$1 AND wallet_id=$2 AND status='done' AND amount=$3 AND sign(balance_effect)=$4 AND NOT (id = ANY($5::uuid[]))
        AND created_at > now() - interval '2 days' ORDER BY created_at DESC LIMIT 1`, [ctx.tenantId, w.id, r2(r.amount), sign, [...used]]));
    if (near) { used.add(near.id); matched++; continue; }
    if (!add) { missing.push(r); continue; }
    const op = r.op || opForMessage(w.kind, sign > 0 ? 'in' : 'out');
    const o = await recordOp(c, ctx, { wallet_id: w.id, op, amount: r.amount, fee: r.fee ?? null, reference: r.reference ?? null, counterparty: r.counterparty ?? null, source: 'sheet', note: r.at ? `من الشيت ${r.at}` : 'من الشيت' });
    used.add(o.id); added++;
  }
  return { matched, added, missing };
}
