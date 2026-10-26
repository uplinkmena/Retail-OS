import { PoolClient } from 'pg';
import { asPlatform, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { randomToken, sha256 } from '../../platform/crypto';
import { tenantCtxIn } from '../../platform/auth';
import { publicUrlNow } from '../../platform/public-url';
import { num } from '../inventory/service';
import { DELIVERY_SKU } from '../pos/service';
import { mediaUrl } from '../../platform/media';
import { nextCounter } from '../catalog/service';
import { money, notify, qty as qtyText, queueMessage, storeInfo } from '../messaging/service';
import { phoneCandidates, waPhone } from '../messaging/render';
import { aiSettings, chat, type Msg } from '../assistant/service';
import { parseOrder, type CatalogItem, type Doubt, type MatchedLine } from './parse';

/**
 * Orders typed on WhatsApp.
 *
 * The webhook only writes the message down (`recordInbound`); the dispatcher's tick reads it a moment
 * later (`chatTick`), so a slow model never makes UPLINK WA wait and a restart never loses a message.
 *
 * A message that reads like an order becomes a chat cart. Ibrahim's rule decides what happens next: every
 * item recognised → the customer gets the basket back at once with a link to confirm it; anything unclear →
 * the cart waits on the «طلبات الشات» screen, the customer is told it is being looked at, and somebody at the
 * shop fixes it and sends it. The model, when the platform has one and the shop switched the assistant on,
 * is asked only about the unclear part, only to choose among products this shop actually sells.
 */

const LINK_HOURS = 48;
const CARTS_PER_PHONE_PER_HOUR = 6;
const AI_TIMEOUT_MS = 20_000;

export type ChatCart = {
  id: string; code: string; phone: string; customer_id: string | null; customer_label: string | null; raw_text: string; status: string;
  lines: MatchedLine[]; unresolved: Doubt[]; parser: string; review_reason: string | null; order_id: string | null; created_at: string;
};

/* ------------------------------------------------------------------ the catalogue as the parser sees it */

const cache = new Map<string, { at: number; items: CatalogItem[] }>();
export async function sellable(c: PoolClient, tenantId: string): Promise<CatalogItem[]> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < 60_000) return hit.items;
  const list = await rows<any>(c, `
    SELECT v.id AS variant_id, p.name || coalesce(' ' || nullif(v.name, ''), '') AS name, v.price, u.symbol AS unit_label, p.sold_by_weight AS by_weight,
           coalesce(v.image_media_id, p.image_media_id) AS image_media_id
      FROM product_variants v JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
      LEFT JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
     WHERE v.tenant_id=$1 AND v.status='active' AND p.status='active' AND p.kind='product' AND (p.sku IS NULL OR (p.sku <> $2 AND left(p.sku, 2) <> '__')) AND p.menu_hidden IS NOT TRUE
     ORDER BY p.name LIMIT 20000`, [tenantId, DELIVERY_SKU]);
  const items = list.map((r) => ({ variant_id: r.variant_id, name: r.name, price: num(r.price), unit_label: r.unit_label, by_weight: !!r.by_weight, image_url: mediaUrl(r.image_media_id, 'sm') }));
  cache.set(tenantId, { at: Date.now(), items });
  return items;
}
export function __clearCatalogCache() { cache.clear(); }

/* ------------------------------------------------------------------ in: the webhook writes it down */

export async function recordInbound(tenantId: string, d: { message_id: string; phone: string; type?: string; text?: string | null }): Promise<'pending' | 'off' | 'duplicate'> {
  return withTenant(tenantId, async (c) => {
    const t = await tenantCtxIn(c, tenantId);
    const on = !!t && t.status === 'active' && t.modules.has('chat_ordering') && t.modules.has('whatsapp');
    const kind = String(d.type || 'text');
    // a shop without chat ordering keeps no copy of what its customers wrote
    const text = on && kind === 'text' ? String(d.text || '').slice(0, 2000) : null;
    const r = await row<any>(c, `INSERT INTO chat_messages (tenant_id, provider_message_id, phone, text, kind, outcome) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (tenant_id, provider_message_id) DO NOTHING RETURNING id`,
      [tenantId, String(d.message_id), (t && waPhone(String(d.phone || ''), t.country)) || String(d.phone || ''), text, kind, on && text ? 'pending' : 'off']);
    if (!r) return 'duplicate';
    return on && text ? 'pending' : 'off';
  });
}

/** The dispatcher's tick: reads what the webhook wrote down. A few per tick, oldest first. */
export async function chatTick(): Promise<void> {
  const pending = await asPlatform((c) => rows<any>(c, `SELECT id, tenant_id FROM chat_messages WHERE outcome='pending' ORDER BY id LIMIT 10`));
  for (const m of pending) await processMessage(m.tenant_id, m.id).catch(() => undefined);
}

/** Reads one message. Everything it decides is written in the same transaction as the message's outcome. */
export async function processMessage(tenantId: string, messageId: number): Promise<ChatCart | null> {
  // the model is asked outside any transaction: a slow answer must not hold a row lock
  const pre = await withTenant(tenantId, async (c) => {
    const m = await row<any>(c, `SELECT * FROM chat_messages WHERE tenant_id=$1 AND id=$2 AND outcome='pending'`, [tenantId, messageId]);
    if (!m) return null;
    const recent = await row<any>(c, `SELECT count(*)::int AS n FROM chat_carts WHERE tenant_id=$1 AND phone=$2 AND created_at > now() - interval '1 hour'`, [tenantId, m.phone]);
    if ((recent?.n || 0) >= CARTS_PER_PHONE_PER_HOUR) { await c.query(`UPDATE chat_messages SET outcome='rate_limited' WHERE id=$1`, [m.id]); return null; }
    const t = await tenantCtxIn(c, tenantId);
    const catalog = await sellable(c, tenantId);
    return { m, t, catalog, parsed: parseOrder(m.text || '', catalog) };
  });
  if (!pre) return null;
  const { m, t, catalog } = pre;
  let parsed = pre.parsed;
  if (!parsed.looksLikeOrder) { await withTenant(tenantId, (c) => c.query(`UPDATE chat_messages SET outcome='ignored' WHERE id=$1`, [m.id])); return null; }

  let parser: 'rules' | 'ai' = 'rules';
  if (parsed.unresolved.length && t?.modules.has('ai')) {
    const ai = await askModel(tenantId, t!.name, m.text, parsed, catalog).catch(() => null);
    if (ai) { parsed = ai; parser = 'ai'; }
  }

  return withTenant(tenantId, async (c) => {
    const again = await row<any>(c, `SELECT id FROM chat_messages WHERE tenant_id=$1 AND id=$2 AND outcome='pending' FOR UPDATE`, [tenantId, m.id]);
    if (!again) return null;                                          // another tick got there first
    const customer = await row<any>(c, `SELECT id, name, status FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) ORDER BY (phone = $3) DESC LIMIT 1`,
      [tenantId, phoneCandidates(m.phone, t!.country), m.phone]);
    const clear = parsed.unresolved.length === 0 && parsed.lines.length > 0;
    const reason = !parsed.lines.length ? 'nothing_matched' : parsed.unresolved.length ? 'unclear_items' : null;
    const code = `CHAT-${String(await nextCounter(c, tenantId, 'chat_cart')).padStart(6, '0')}`;
    const cart = await row<any>(c, `INSERT INTO chat_carts (tenant_id, code, phone, customer_id, customer_label, raw_text, status, lines, unresolved, parser, review_reason)
      VALUES ($1,$2,$3,$4,$5,$6,'review',$7,$8,$9,$10) RETURNING *`,
      [tenantId, code, m.phone, customer?.id ?? null, customer?.name ?? null, m.text, JSON.stringify(parsed.lines), JSON.stringify(parsed.unresolved), parser, reason]);
    await c.query(`UPDATE chat_messages SET outcome='cart', chat_cart_id=$2 WHERE id=$1`, [m.id, cart!.id]);
    if (clear && customer?.status !== 'blocked') return sendCart(c, tenantId, cart!, 'auto');
    const store = await storeInfo(c, tenantId);
    if (store) await queueMessage(c, tenantId, { event: 'chat_received', phone: m.phone, customerId: customer?.id ?? null, label: customer?.name ?? null,
      vars: { store: store.name, customer: customer?.name || '', code }, docType: 'chat_cart', docId: cart!.id, docCode: code, dedupeKey: `chat_received:${cart!.id}` }, store).catch(() => undefined);
    await notify(c, tenantId, { kind: 'chat_order', severity: 'warn', title: `طلب شات محتاج مراجعة ${code}`, body: String(m.text).slice(0, 140), link: `/chat-orders?open=${cart!.id}`, permission: 'order.manage', dedupeKey: `chat:${cart!.id}` });
    return cart as ChatCart;
  });
}

/* ------------------------------------------------------------------ the model, for the unclear part only */

async function askModel(tenantId: string, storeName: string, text: string, parsed: ReturnType<typeof parseOrder>, catalog: CatalogItem[]) {
  const s = await aiSettings();
  if (!s.base_url || !s.model) return null;
  const used = await withTenant(tenantId, (c) => row<any>(c, `SELECT count(*)::int AS n FROM assistant_turns WHERE tenant_id=$1 AND at > now() - interval '24 hours'`, [tenantId]));
  if ((used?.n || 0) >= s.daily_cap) return null;
  // the model chooses among the shop's own products: the ones the rules already suspected, then the best of the rest
  const pool = new Map<string, CatalogItem>();
  for (const d of parsed.unresolved) for (const cnd of d.candidates) { const it = catalog.find((x) => x.variant_id === cnd.variant_id); if (it) pool.set(it.variant_id, it); }
  const words = parsed.unresolved.map((d) => d.said).join(' ');
  for (const it of catalog) { if (pool.size >= 60) break; if (words.split(' ').some((w) => w.length >= 3 && it.name.includes(w))) pool.set(it.variant_id, it); }
  const list = [...pool.values()];
  if (!list.length) return null;
  const messages: Msg[] = [
    { role: 'system', content: `أنت بتساعد محل «${storeName}» يفهم طلبات العملاء على واتساب. قدامك قايمة منتجات مترقمة. رجّع JSON بس بالشكل ده: {"lines":[{"i":رقم المنتج,"qty":الكمية}],"unclear":["الكلام اللي مش واضح"]}. اختار بس من القايمة. لو فيه منتجين ممكن يكونوا المقصودين ومش واضح أنهي، حطه في unclear ماتخمّنش. الكمية بالكيلو للمنتجات اللي بتتباع بالوزن.` },
    { role: 'user', content: `المنتجات:\n${list.map((it, i) => `${i}: ${it.name}${it.by_weight ? ' (بالكيلو)' : ''}`).join('\n')}\n\nالحاجات اللي مش واضحة من رسالة العميل:\n${parsed.unresolved.map((d) => `- ${d.said}`).join('\n')}\n\nالرسالة كلها:\n${text.slice(0, 1500)}` },
  ];
  const started = Date.now();
  const res: any = await Promise.race([chat(s, messages, []), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), AI_TIMEOUT_MS))]);
  const content = String(res?.choices?.[0]?.message?.content || '');
  let out: any = null;
  try { out = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)); } catch { out = null; }
  await withTenant(tenantId, (c) => c.query(`INSERT INTO assistant_turns (tenant_id, user_id, question, answer, tools, model, input_tokens, output_tokens, ms) VALUES ($1,NULL,$2,$3,'[]',$4,$5,$6,$7)`,
    [tenantId, `chat-order: ${text.slice(0, 500)}`, content.slice(0, 2000), s.model, res?.usage?.prompt_tokens || 0, res?.usage?.completion_tokens || 0, Date.now() - started]));
  if (!out || !Array.isArray(out.lines)) return null;
  const lines = [...parsed.lines];
  for (const l of out.lines) {
    const it = list[Number(l?.i)]; const q = Number(l?.qty);
    if (!it || !(q > 0) || q > 999) continue;                        // only what we offered, only sane amounts
    const same = lines.find((x) => x.variant_id === it.variant_id);
    if (same) same.qty = Math.round((same.qty + q) * 1000) / 1000;
    else lines.push({ variant_id: it.variant_id, name: it.name, price: it.price, unit_label: it.unit_label, qty: Math.round(q * 1000) / 1000, said: '', source: 'ai' });
  }
  const unclear = Array.isArray(out.unclear) ? out.unclear.map((u: any) => String(u)).filter(Boolean) : [];
  const unresolved = parsed.unresolved.filter((d) => unclear.some((u: string) => d.said.includes(u) || u.includes(d.said)));
  // an answer that settled nothing new changes nothing
  if (lines.length === parsed.lines.length && unresolved.length === parsed.unresolved.length) return null;
  return { lines, unresolved, looksLikeOrder: true };
}

/* ------------------------------------------------------------------ out: the basket back to the customer */

export const cartTotal = (lines: MatchedLine[]) => Math.round(lines.reduce((n, l) => n + Number(l.qty) * Number(l.price), 0) * 100) / 100;

/** Mints a fresh link (the old one stops working) and queues the basket to the customer's WhatsApp. */
export async function sendCart(c: PoolClient, tenantId: string, cart: any, by: string): Promise<ChatCart> {
  const lines: MatchedLine[] = cart.lines || [];
  if (!lines.length) throw errors.validation('The basket is empty', 'السلة فاضية — ضيف صنف الأول');
  const store = await storeInfo(c, tenantId);
  if (!store) throw errors.notFound('Store');
  const token = randomToken(18);
  const next = await row<any>(c, `UPDATE chat_carts SET status='sent', unresolved='[]', token_hash=$3, token_expires_at=now() + make_interval(hours => $4), sent_at=now(), sent_by=$5
    WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, cart.id, sha256(token), LINK_HOURS, by]);
  const link = `${publicUrlNow()}/s/${store.slug}/c/${token}`;
  const items = lines.map((l) => `• ${qtyText(l.qty)} × ${l.name} — ${money(Number(l.qty) * Number(l.price))}`).join('\n');
  const q = await queueMessage(c, tenantId, {
    event: 'chat_cart', phone: cart.phone, customerId: cart.customer_id, label: cart.customer_label,
    vars: { store: store.name, customer: cart.customer_label || '', code: cart.code, items, total: money(cartTotal(lines)), currency: store.currency === 'EGP' ? 'ج.م' : store.currency, link, hours: String(LINK_HOURS) },
    docType: 'chat_cart', docId: cart.id, docCode: cart.code, dedupeKey: `chat_cart:${cart.id}:${sha256(token).slice(0, 12)}`, createdLabel: by,
  }, store);
  if (!q.ok) throw errors.state(`The message could not be queued (${q.skip})`, 'مقدرناش نبعت الرسالة — اتأكد إن الواتساب متوصّل ورسالة «السلة من الشات» شغّالة');
  return next as ChatCart;
}

/* ------------------------------------------------------------------ the shop fixes a cart */

/** Staff lines in; names and prices come from the catalogue, never from the request. */
export async function setLines(c: PoolClient, tenantId: string, id: string, input: { variant_id: string; qty: number }[], keepUnresolved: boolean): Promise<ChatCart> {
  const cart = await row<any>(c, `SELECT * FROM chat_carts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  if (!cart) throw errors.notFound('Chat order');
  if (!['review', 'sent', 'opened'].includes(cart.status)) throw errors.state('This one is closed', 'الطلب ده اتقفل');
  const ids = [...new Set(input.map((l) => l.variant_id))];
  const found = ids.length ? await rows<any>(c, `
    SELECT v.id, p.name || coalesce(' ' || nullif(v.name, ''), '') AS name, v.price, u.symbol AS unit_label FROM product_variants v
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id LEFT JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
     WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[]) AND v.status='active' AND p.status='active'`, [tenantId, ids]) : [];
  const byId = new Map(found.map((f) => [f.id, f]));
  const said = new Map((cart.lines as MatchedLine[]).map((l) => [l.variant_id, l.said]));
  const lines: MatchedLine[] = [];
  for (const l of input) {
    const f = byId.get(l.variant_id);
    if (!f) throw errors.validation('A product is no longer sold', 'فيه صنف مش متاح للبيع');
    const same = lines.find((x) => x.variant_id === f.id);
    if (same) { same.qty += l.qty; continue; }
    lines.push({ variant_id: f.id, name: f.name, price: num(f.price), unit_label: f.unit_label, qty: l.qty, said: said.get(f.id) || '', source: 'staff' });
  }
  return (await row<any>(c, `UPDATE chat_carts SET lines=$3, unresolved=CASE WHEN $4 THEN unresolved ELSE '[]'::jsonb END WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [tenantId, id, JSON.stringify(lines), keepUnresolved])) as ChatCart;
}

/* ------------------------------------------------------------------ the customer opens the link */

/**
 * The link is the proof the message came from this phone, the same proof a WhatsApp code gives: it signs the
 * customer in as that number and hands back the basket at today's prices. A second open still works until
 * the link expires or the basket becomes an order.
 */
export async function claimCart(c: PoolClient, tenantId: string, token: string): Promise<{ cart: any; customer: any; lines: any[] }> {
  const cart = await row<any>(c, `SELECT * FROM chat_carts WHERE tenant_id=$1 AND token_hash=$2 FOR UPDATE`, [tenantId, sha256(token)]);
  if (!cart || !['sent', 'opened'].includes(cart.status)) throw errors.notFound('Basket');
  if (new Date(cart.token_expires_at) < new Date()) throw errors.state('This link expired', 'اللينك ده انتهى — ابعت طلبك تاني على واتساب');
  const t = await tenantCtxIn(c, tenantId);
  const phone = waPhone(cart.phone, t!.country) || cart.phone;
  let customer = await row<any>(c, `SELECT id, name, phone, status, session_version FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) ORDER BY (phone = $3) DESC LIMIT 1`,
    [tenantId, phoneCandidates(phone, t!.country), phone]);
  if (customer && customer.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف — كلّم {place}');
  if (!customer) {
    const code = `CUS-${String(await nextCounter(c, tenantId, 'customer')).padStart(6, '0')}`;
    customer = await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, last_login_at) VALUES ($1,$2,$3,$4,now()) RETURNING id, name, phone, status, session_version`,
      [tenantId, code, cart.customer_label || phone, phone]);
  } else await c.query(`UPDATE customers SET last_login_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId, customer.id]);
  await c.query(`UPDATE chat_carts SET status='opened', opened_at=coalesce(opened_at, now()), customer_id=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, cart.id, customer.id]);
  const ids = (cart.lines as MatchedLine[]).map((l) => l.variant_id);
  const live = await rows<any>(c, `SELECT v.id, v.price, coalesce(v.image_media_id, p.image_media_id) AS img, u.symbol AS unit_label, p.name || coalesce(' ' || nullif(v.name, ''), '') AS name
      FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id LEFT JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
     WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[]) AND v.status='active' AND p.status='active'`, [tenantId, ids]);
  const byId = new Map(live.map((v) => [v.id, v]));
  const lines = (cart.lines as MatchedLine[]).filter((l) => byId.has(l.variant_id)).map((l) => {
    const v = byId.get(l.variant_id);
    return { variant_id: l.variant_id, name: v.name, price: num(v.price), qty: Number(l.qty), unit_label: v.unit_label, image_url: mediaUrl(v.img, 'sm') };
  });
  return { cart, customer, lines };
}

/** The order the link led to, tied back to its chat so the screen can show where it came from. */
export async function lockCartForOrder(c: PoolClient, tenantId: string, chatId: string, customerId: string): Promise<boolean> {
  const r = await row<any>(c, `SELECT id FROM chat_carts WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 AND status IN ('sent','opened') FOR UPDATE`, [tenantId, chatId, customerId]);
  return !!r;
}
export async function markOrdered(c: PoolClient, tenantId: string, chatId: string, orderId: string): Promise<void> {
  await c.query(`UPDATE chat_carts SET status='ordered', order_id=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, chatId, orderId]);
}
