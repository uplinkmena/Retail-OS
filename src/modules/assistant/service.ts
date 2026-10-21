import { PoolClient } from 'pg';
import { pone, pq, row, withTenant } from '../../platform/db';
import { seal, unseal } from '../../platform/crypto';
import { ApiError, errors } from '../../platform/errors';
import { toolByName, toolsFor, type ToolCtx } from './tools';

/**
 * A colleague you ask in Arabic about your own shop.
 *
 * The model is somebody else's; the numbers are ours, and the line between them is the whole design. The
 * model never sees the database. It sees a short list of read-only tools — the same functions the
 * analytics screen calls — filtered by the asker's own permissions, and it gets back rows. It cannot
 * write, cannot reach a customer's phone or a key, and cannot ask for a number the asker's screen would
 * hide. What it does with those rows is prose; what it cannot do is invent a figure that was not in a row,
 * and the prompt says so in as many words.
 *
 * The provider is anything that speaks the OpenAI chat API — OpenAI, Groq, OpenRouter, a local Ollama —
 * because that is one interface for a hosted key and for a copy on a shop's own machine. The key is sealed
 * at platform level and never returned; a store switches the feature on, and a daily cap per store keeps a
 * curious afternoon from becoming a bill.
 */

export type AiSettings = { base_url: string; model: string; api_key: string; daily_cap: number; max_tool_calls: number };

export async function aiSettings(): Promise<AiSettings> {
  const r = await pone<any>(`SELECT value FROM platform_settings WHERE key='assistant'`);
  const v = r?.value || {};
  let key = '';
  try { key = v.api_key ? unseal(v.api_key) : ''; } catch { key = ''; }
  return {
    base_url: String(v.base_url || process.env.AI_BASE_URL || '').replace(/\/+$/, ''),
    model: String(v.model || process.env.AI_MODEL || ''),
    api_key: key || process.env.AI_API_KEY || '',
    daily_cap: Math.max(1, Math.min(2000, Number(v.daily_cap) || 200)),
    max_tool_calls: Math.max(1, Math.min(12, Number(v.max_tool_calls) || 6)),
  };
}

export async function publicAiSettings() {
  const s = await aiSettings();
  return { base_url: s.base_url, model: s.model, has_key: !!s.api_key, daily_cap: s.daily_cap, max_tool_calls: s.max_tool_calls, ready: !!(s.base_url && s.model) };
}

export async function setAiSettings(patch: { base_url?: string; model?: string; api_key?: string | null; daily_cap?: number; max_tool_calls?: number }, by: string | null): Promise<void> {
  const cur = (await pone<any>(`SELECT value FROM platform_settings WHERE key='assistant'`))?.value || {};
  const next = {
    base_url: patch.base_url === undefined ? cur.base_url || '' : patch.base_url.trim().replace(/\/+$/, ''),
    model: patch.model === undefined ? cur.model || '' : patch.model.trim(),
    // null keeps the one saved; an empty string forgets it
    api_key: patch.api_key === undefined || patch.api_key === null ? cur.api_key || '' : patch.api_key ? seal(patch.api_key) : '',
    daily_cap: patch.daily_cap ?? cur.daily_cap ?? 200,
    max_tool_calls: patch.max_tool_calls ?? cur.max_tool_calls ?? 6,
  };
  if (next.base_url && !/^https?:\/\/[^\s/]+/i.test(next.base_url)) throw new ApiError(400, 'validation_error', 'That is not an address', 'العنوان مش مظبوط');
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('assistant', $1, $2) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [JSON.stringify(next), by]);
}

const SYSTEM = (store: { name: string; currency: string; timezone: string; today: string }) => `أنت مساعد داخل نظام UPLINKO Retail OS لمحل اسمه «${store.name}». العملة ${store.currency}، التوقيت ${store.timezone}، والنهارده ${store.today}.
قواعدك:
- جاوب بالعربي المصري البسيط، وباختصار، وبالأرقام.
- كل رقم تقوله لازم يكون جاي من نتيجة أداة في نفس المحادثة. لو ماعندكش الرقم، نادي الأداة المناسبة. لو مفيش أداة تجيبه، قول كده صراحة — ماتخمّنش ولا تقرّب من دماغك.
- لو السؤال عن "امبارح" أو "الأسبوع ده" أو "الشهر اللي فات"، احسب التواريخ من النهارده وابعتها للأداة.
- ماتقترحش إجراءات بتحرّك فلوس أو مخزون على إنها اتعملت؛ إنت بتقرا بس.
- لو النتيجة فيها تكلفة أو ربح، ده معناه إن صاحب السؤال مسموح له يشوفهم؛ لو مش موجودين ماتذكرهمش ولا تحسبهم.`;

export type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: any[]; tool_call_id?: string; name?: string };

/** One question, answered. Every tool call and the answer are written down before the caller sees them. */
export async function ask(o: { tenantId: string; userId: string; store: { name: string; currency: string; timezone: string }; can: (p: string) => boolean; question: string; history?: { role: 'user' | 'assistant'; content: string }[] }): Promise<{ answer: string; tools: any[]; turn_id: number }> {
  const s = await aiSettings();
  if (!s.base_url || !s.model) throw new ApiError(503, 'ai_not_configured', 'The assistant has no model configured', 'المساعد لسه مش متظبط — UPLINKO محتاجة تحط عنوان النموذج ومفتاحه في إعدادات المنصة');
  const used = await withTenant(o.tenantId, (c) => row<any>(c, `SELECT count(*)::int AS n FROM assistant_turns WHERE tenant_id=$1 AND at > now() - interval '24 hours'`, [o.tenantId]));
  if ((used?.n || 0) >= s.daily_cap) throw new ApiError(429, 'ai_cap', 'The store used up today’s questions', 'المحل استهلك أسئلة النهارده — بكرة تاني');

  const ctx: ToolCtx = { tenantId: o.tenantId, timezone: o.store.timezone, withCost: o.can('report.financial') || o.can('product.cost'), can: o.can };
  const tools = toolsFor(ctx);
  if (!tools.length) throw errors.forbidden('Nothing here is yours to ask about', 'report.view');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: o.store.timezone });
  const messages: Msg[] = [{ role: 'system', content: SYSTEM({ ...o.store, today }) }, ...(o.history || []).slice(-8).map((h) => ({ role: h.role, content: h.content.slice(0, 2000) })), { role: 'user', content: o.question.slice(0, 2000) }];
  const called: any[] = []; let inTok = 0, outTok = 0; const started = Date.now();
  let answer = '';
  try {
    for (let step = 0; step <= s.max_tool_calls; step++) {
      const res = await chat(s, messages, step < s.max_tool_calls ? tools : []);
      inTok += res.usage?.prompt_tokens || 0; outTok += res.usage?.completion_tokens || 0;
      const m = res.choices?.[0]?.message;
      if (!m) throw new Error('empty answer');
      if (m.tool_calls?.length) {
        messages.push({ role: 'assistant', content: m.content ?? null, tool_calls: m.tool_calls });
        for (const tc of m.tool_calls) {
          const def = toolByName(tc.function?.name);
          let args: any = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { args = {}; }
          let result: any;
          if (!def || !ctx.can(def.perm)) result = { error: 'not allowed' };
          else { try { result = await withTenant(o.tenantId, (c: PoolClient) => def.run(c, ctx, args)); } catch (e: any) { result = { error: String(e?.message || e).slice(0, 200) }; } }
          const rowsOut = Array.isArray(result) ? result.slice(0, 60) : result;
          called.push({ name: tc.function?.name, args, rows: Array.isArray(result) ? result.length : 1 });
          messages.push({ role: 'tool', tool_call_id: tc.id, name: tc.function?.name, content: JSON.stringify(rowsOut).slice(0, 20000) });
        }
        continue;
      }
      answer = String(m.content || '').trim();
      break;
    }
    if (!answer) answer = 'مقدرتش أوصل لإجابة من الأرقام المتاحة. جرّب تسأل بشكل تاني.';
  } catch (e: any) {
    const err = String(e?.message || e).slice(0, 300);
    const t = await withTenant(o.tenantId, (c) => row<any>(c, `INSERT INTO assistant_turns (tenant_id, user_id, question, tools, model, input_tokens, output_tokens, ms, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [o.tenantId, o.userId, o.question.slice(0, 2000), JSON.stringify(called), s.model, inTok, outTok, Date.now() - started, err]));
    throw new ApiError(502, 'ai_error', `The model did not answer: ${err}`, 'النموذج مارّدش — جرّب تاني بعد شوية', { turn_id: t?.id });
  }
  const t = await withTenant(o.tenantId, (c) => row<any>(c, `INSERT INTO assistant_turns (tenant_id, user_id, question, answer, tools, model, input_tokens, output_tokens, ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [o.tenantId, o.userId, o.question.slice(0, 2000), answer, JSON.stringify(called), s.model, inTok, outTok, Date.now() - started]));
  return { answer, tools: called, turn_id: t!.id };
}

/** The one place the network is touched. Anything that speaks the OpenAI chat API fits here. */
let transport: ((s: AiSettings, body: any) => Promise<any>) | null = null;
export function __setTransportForTests(fn: typeof transport): void { transport = fn; }
export async function chat(s: AiSettings, messages: Msg[], tools: any[]): Promise<any> {
  const body = { model: s.model, messages, temperature: 0.1, ...(tools.length ? { tools, tool_choice: 'auto' } : {}) };
  if (transport) return transport(s, body);
  const res = await fetch(`${s.base_url}/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(s.api_key ? { authorization: `Bearer ${s.api_key}` } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
