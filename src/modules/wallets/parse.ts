/**
 * Reads the text messages a wallet or a bank sends to the shop's own phone — «تم استلام مبلغ 500 جنيه من رقم 010…، رصيدك
 * الحالي 3,250 جنيه» — into what happened: money in or out, how much, the fee the provider took, the balance after, the other
 * number and name, and the provider's reference. Pure functions, no database: tests/wallet-parse.test.ts feeds them real shapes
 * of Vodafone Cash, Etisalat (e&) Cash, Orange Cash, WE Pay, InstaPay through a bank, and Fawry.
 *
 * Message wording changes from time to time, so nothing here depends on one exact sentence: amounts are found by their currency,
 * the balance and the fee by the word before them, the direction by the verbs. A message that does not say clearly how much and
 * which way is kept as it is for a person to look at, never guessed.
 */

export type WalletKind = 'vodafone_cash' | 'etisalat_cash' | 'orange_cash' | 'we_pay' | 'instapay' | 'fawry' | 'aman' | 'masary' | 'bank' | 'other';
export type Parsed = {
  provider: WalletKind | null;
  dir: 'in' | 'out' | null;
  amount: number | null;
  fee: number | null;
  balance: number | null;
  counterparty: string | null;
  name: string | null;
  ref: string | null;
  confident: boolean;
};

const AR = '٠١٢٣٤٥٦٧٨٩'; const FA = '۰۱۲۳۴۵۶۷۸۹';
/** Western digits, «٫» as a decimal point and «٬» as a thousands mark, one space between words. */
export function normalise(s: string): string {
  return String(s || '')
    .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)))
    .replace(/٫/g, '.').replace(/٬/g, ',').replace(/[‎‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ').trim();
}

const CUR = String.raw`(?:EGP|E\.?G\.?P|L\.?E\.?|LE|جنيه(?:اً|ا)?|جنية|جنيهات|ج\.?\s?م\.?|جم)`;
const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;
const MONEY = new RegExp(String.raw`(?:${CUR}\s*${NUM})|(?:${NUM}\s*${CUR})`, 'gi');
const money = (a?: string, b?: string) => { const v = Number(String(a ?? b ?? '').replace(/,/g, '')); return Number.isFinite(v) ? v : null; };

type Hit = { at: number; end: number; value: number };
function amounts(text: string): Hit[] {
  const out: Hit[] = [];
  for (const m of text.matchAll(MONEY)) { const v = money(m[1], m[2]); if (v !== null) out.push({ at: m.index!, end: m.index! + m[0].length, value: v }); }
  return out;
}
/** The amount right after a label («رصيدك الحالي», «مصاريف الخدمة», «balance») within a few words. */
function labelled(text: string, hits: Hit[], label: RegExp): Hit | null {
  for (const m of text.matchAll(new RegExp(label.source, 'gi'))) {
    const from = m.index! + m[0].length;
    const h = hits.find((x) => x.at >= m.index! && x.at - from <= 42);
    if (h) return h;
  }
  return null;
}

const BALANCE = /(?:رصيد(?:ك|كم)?(?: حسابك| محفظتك| المحفظة)?(?: الحالي| المتاح| الجديد| بعد العملية)?|الرصيد(?: الحالي| المتاح)?|(?:current |available |new )?balance(?: is)?)/;
const FEE = /(?:مصاريف(?: الخدمة| التحويل)?|رسوم(?: الخدمة| التحويل)?|عمولة|fees?|charges?|service fee)/;

const PHONE = /(?:\+?2|002)?(01[0125]\d{8})\b/g;
const REF = /(?:رقم العملية|رقم المعاملة|رقم المرجع|الرقم المرجعي|المرجع|كود العملية|transaction id|trx id|txn id|trans(?:action)? no\.?|ref(?:erence)?(?: no\.?| number)?)\s*[:#：]?\s*([A-Za-z0-9-]{4,})/i;
const NAME = /(?:المسجل(?:ة)? باسم|باسم|من السيد|من السيدة|from|to)\s*[:]?\s*([A-Za-z؀-ۿ][A-Za-z؀-ۿ .'-]{1,40}?)(?=\s*(?:[.,،؛;]|رصيد|برصيد|بمصاريف|on |at |رقم|في |يوم|$|\d))/i;

// money that left the shop's wallet: «تم تحويل … إلى»، «تم ارسال»، «تم إيداع … في محفظة رقم»، «sent to», «debited»
const OUT = [/تم (?:تحويل|ارسال|إرسال|دفع|سداد|خصم|سحب)/, /(?:حولت|ارسلت|أرسلت|دفعت|سددت)/, /(?:ايداع|إيداع)\s+(?:مبلغ\s+)?[\d.,]+\s*\S*\s*(?:في|لـ?|ل)\s*(?:محفظة|رقم)/, /\b(?:sent|transferred|paid|debited|withdrawn|deducted)\b/i, /(?:تحويل|إرسال|ارسال)\s+(?:مبلغ\s+)?[\d.,]+[^.]*?(?:إلى|الى|لرقم|ل رقم|لحساب)/];
// money that came in: «تم استلام»، «تم استقبال»، «تم إضافة … إلى حسابك/محفظتك»، «received», «credited»
const IN = [/تم (?:استلام|استقبال|إضافة|اضافة|إيداع|ايداع|تحويل مبلغ [\d.,]+ \S+ (?:إلى|الى) (?:حسابك|محفظتك))/, /(?:استلمت|وصلك|وصل لك|لقد تلقيت|تلقيت)/, /\b(?:received|credited|deposited|added to your)\b/i, /(?:وارد|إيداع وارد|تحويل وارد)/];

export function providerOf(sender: string, text: string): WalletKind | null {
  const s = `${sender || ''} ${text || ''}`.toLowerCase();
  if (/insta ?pay|انستا ?باي|إنستا ?باي|انستاباي|إنستاباي|ipn/.test(s)) return 'instapay';
  if (/vf[- ]?cash|vodafone|فودافون/.test(s)) return 'vodafone_cash';
  if (/etisalat|e&|اتصالات|إتصالات/.test(s)) return 'etisalat_cash';
  if (/orange|أورنج|اورنج|اورانج/.test(s)) return 'orange_cash';
  if (/we ?pay|وي ?باي|telecom egypt|المصرية للاتصالات/.test(s) || /^we$/i.test(String(sender || '').trim())) return 'we_pay';
  if (/fawry|فوري/.test(s)) return 'fawry';
  if (/\baman\b|أمان/.test(s)) return 'aman';
  if (/masary|مصاري/.test(s)) return 'masary';
  if (/bank|بنك|\bcib\b|\bnbe\b|banque|البنك الأهلي|بنك مصر/.test(s)) return 'bank';
  return null;
}

/**
 * One message → what happened. `own` are the shop's own numbers (its wallet lines), so the other party is never taken to be
 * the shop itself.
 */
export function parseMessage(sender: string, raw: string, own: string[] = []): Parsed {
  const text = normalise(raw);
  const hits = amounts(text);
  const bal = labelled(text, hits, BALANCE);
  const fee = labelled(text, hits, FEE);
  const amountHit = hits.find((h) => h !== bal && h !== fee) || null;
  const outAt = Math.min(...OUT.map((re) => { const m = text.match(re); return m ? m.index! : Infinity; }));
  const inAt = Math.min(...IN.map((re) => { const m = text.match(re); return m ? m.index! : Infinity; }));
  // both kinds of verb in one message: the one that comes first says what happened («تم استلام … وتم خصم مصاريف»)
  // an agent's «تم إيداع … في محفظة رقم …» is the shop's money going into a customer's wallet
  const depositOut = /(?:ايداع|إيداع)\s+(?:مبلغ\s+)?[\d.,]+\s*\S*\s*(?:في|لـ?|ل)\s*(?:محفظة|رقم)/.test(text);
  const dir: Parsed['dir'] = depositOut ? 'out' : outAt === Infinity && inAt === Infinity ? null : outAt < inAt ? 'out' : 'in';
  const mine = new Set(own.map((n) => n.replace(/\D/g, '').slice(-11)));
  let counterparty: string | null = null;
  for (const m of text.matchAll(PHONE)) { if (!mine.has(m[1])) { counterparty = m[1]; break; } }
  const ref = text.match(REF)?.[1] ?? null;
  const nm = text.match(NAME)?.[1]?.trim() ?? null;
  const name = nm && !/^(رقم|محفظة|حساب|your|account|wallet)/i.test(nm) ? nm : null;
  const amount = amountHit?.value ?? null;
  return { provider: providerOf(sender, text), dir, amount, fee: fee?.value ?? null, balance: bal?.value ?? null, counterparty, name, ref: ref && !/^0+$/.test(ref) ? ref : null, confident: !!dir && !!amount && amount > 0 };
}

/**
 * The body a forwarder app sends: the open-source «Incoming SMS to URL forwarder» ({from, text, sentStamp, receivedStamp, sim}),
 * the common shapes of others ({sender|number|phone, message|body|msg}, a notification's {app, title, text}), or plain text.
 */
export function readForward(body: any, contentType = ''): { sender: string; text: string; at: Date | null; sim: string | null } | null {
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    const s = String(body).trim();
    if (!s) return null;
    if (/json/i.test(contentType) || s.startsWith('{')) { try { return readForward(JSON.parse(s)); } catch { /* fall through: a plain message */ } }
    const form = /urlencoded/i.test(contentType) ? Object.fromEntries(new URLSearchParams(s)) : null;
    if (form) return readForward(form);
    return { sender: '', text: s.slice(0, 2000), at: null, sim: null };
  }
  if (!body || typeof body !== 'object') return null;
  const pick = (...k: string[]) => { for (const x of k) { const v = body[x]; if (v !== undefined && v !== null && String(v).trim()) return String(v).trim(); } return ''; };
  const text = pick('text', 'message', 'body', 'msg', 'content', 'sms', 'Body');
  if (!text) return null;
  const sender = pick('from', 'sender', 'number', 'phone', 'address', 'From', 'title', 'app');
  const stamp = pick('receivedStamp', 'sentStamp', 'timestamp', 'time', 'date', 'received_at');
  let at: Date | null = null;
  if (stamp) { const n = Number(stamp); const d = Number.isFinite(n) && n > 1e9 ? new Date(n > 1e12 ? n : n * 1000) : new Date(stamp); at = Number.isNaN(d.getTime()) ? null : d; }
  return { sender: sender.slice(0, 80), text: text.slice(0, 2000), at, sim: pick('sim', 'simSlot', 'slot') || null };
}
