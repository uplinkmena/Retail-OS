/**
 * Reading an order the way an Egyptian customer types it on WhatsApp.
 *
 * «عايز 2 كيلو رز و3 بيبسي ونص كيلو جبنة رومي» is three lines: a quantity (a digit, a word, or a fraction),
 * sometimes a unit, and the rest is what they want. Nothing here touches the database: the catalogue comes
 * in as a list and the answer goes out as matches and doubts, so every rule can be tested with a string.
 *
 * The matcher is deliberately cautious. A line is settled only when one product clearly wins; two products
 * that fit equally well («بيبسي» when the shop sells a can and a litre) are a question for a person, not a
 * guess — a wrong item delivered costs more than a question asked.
 */

export type CatalogItem = { variant_id: string; name: string; price: number; unit_label: string | null; by_weight: boolean; image_url?: string | null };
export type Segment = { said: string; qty: number; unit: 'kg' | 'g' | null; rest: string; explicitQty: boolean };
export type Candidate = { variant_id: string; name: string; price: number; score: number };
export type MatchedLine = { variant_id: string; name: string; price: number; unit_label: string | null; qty: number; said: string; source: 'rules' | 'ai' | 'staff' };
export type Doubt = { said: string; qty: number; candidates: Candidate[] };
export type Parsed = { lines: MatchedLine[]; unresolved: Doubt[]; looksLikeOrder: boolean };

const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '٫': '.' };

/** One spelling for everything that is spelled several ways: hamzas, ta marbuta, alef maqsura, digits. */
export function normalize(s: string): string {
  return String(s || '')
    .replace(/[٠-٩٫]/g, (d) => AR_DIGITS[d])
    .replace(/[ً-ْـ]/g, '')             // tashkeel and tatweel
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[×xX*]/g, ' x ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.\s]/gu, ' ')
    .replace(/[^\S\n]+/g, ' ')          // one space, but a new line stays a new line: it separates items
    .replace(/ ?\n ?/g, '\n')
    .trim();
}

const NUMBER_WORDS: Record<string, number> = {
  واحد: 1, واحده: 1, حبه: 1, اتنين: 2, اثنين: 2, اتنان: 2, تلاته: 3, ثلاثه: 3, تلات: 3, ثلاث: 3, اربعه: 4, اربع: 4,
  خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تمن: 8, تسعه: 9, تسع: 9, عشره: 10, عشر: 10,
  دسته: 12, نص: 0.5, نصف: 0.5, ربع: 0.25, تلت: 1 / 3,
};
const KG = new Set(['كيلو', 'كيلوجرام', 'كيلو جرام', 'كجم', 'كغ', 'كيلوات', 'كيلوهات']);
const GRAM = new Set(['جرام', 'جم', 'غرام', 'جرامات']);
// words that count things without naming them: dropped, the number before them is the quantity
const COUNT_WORDS = new Set(['علبه', 'علب', 'كيس', 'اكياس', 'ازازه', 'قزازه', 'زجاجه', 'ازايز', 'باكو', 'بكو', 'بواكي', 'قطعه', 'قطع', 'حبات',
  'كانز', 'كان', 'رغيف', 'ارغفه', 'عدد', 'x', 'كرتونه', 'كراتين', 'شكاره', 'برطمان', 'علبتين', 'كيسين', 'ازازتين']);
const DUAL: Record<string, number> = { علبتين: 2, كيسين: 2, ازازتين: 2, كيلوين: 2, باكوين: 2, رغيفين: 2 };
// words that are about the conversation, not the goods
const FILLER = new Set(['عايز', 'عاوز', 'عايزه', 'عاوزه', 'محتاج', 'محتاجه', 'ابعت', 'ابعتلي', 'ابعتولي', 'هات', 'هاتلي', 'لو', 'سمحت', 'سمحتي',
  'من', 'فضلك', 'فضلكم', 'عندكم', 'عندك', 'فيه', 'في', 'كمان', 'برضه', 'و', 'يا', 'ريت', 'ياريت', 'الله', 'السلام', 'عليكم', 'ازيك', 'ازيكم', 'مساء',
  'صباح', 'الخير', 'النور', 'شكرا', 'تمام', 'اوك', 'ok', 'طلب', 'طلبيه', 'اطلب', 'نطلب', 'بس', 'حاجه', 'حاجات', 'عشان', 'علي', 'على', 'الي', 'لي', 'ليا', 'انا', 'وبس', 'ممكن', 'عايزين', 'عاوزين', 'محتاجين', 'نفسي', 'ابغي', 'اريد', 'حضرتك', 'لوسمحت', 'بعد', 'اذنك']);

const isNum = (t: string) => /^\d+(\.\d+)?$/.test(t);

/** Splits a message into one piece per item: new lines, commas, «+», and «و» where a new quantity starts. */
export function splitItems(text: string, vocabulary?: Set<string>): string[] {
  const n = normalize(String(text || '').replace(/[,،+؛;]+/g, '\n'))
    // halves and quarters that belong to the kilo before them, before «و» is read as «and another item»
    .replace(/(\d+(?:\.\d+)?)\s+كيلو\s+ونص(?=\s|$)/g, (_m, d) => `${Number(d) + 0.5} كيلو`)
    .replace(/(\d+(?:\.\d+)?)\s+كيلو\s+وربع(?=\s|$)/g, (_m, d) => `${Number(d) + 0.25} كيلو`)
    .replace(/(^|\s)كيلو\s+ونص(?=\s|$)/g, '$1 1.5 كيلو')
    .replace(/(^|\s)كيلو\s+وربع(?=\s|$)/g, '$1 1.25 كيلو')
    .replace(/(^|\s)كيلو\s+الا\s+ربع(?=\s|$)/g, '$1 0.75 كيلو')
    .replace(/\s+و\s*(?=\d)/g, '\n')                                     // «و3 بيبسي»
    .replace(/\s+و(?=(?:واحد|اتنين|تلاته|اربعه|خمسه|سته|سبعه|تمانيه|تسعه|عشره|نص|ربع|كيلو|علبه|كيس|ازازه)(?:\s|$))/g, '\n')
    .replace(/\s+و\s+/g, '\n')
    // «وزيت»: an «و» glued to a word starts a new item, unless the shop sells something spelled with that «و»
    .replace(/(^|\s)و(\p{L}{3,})/gu, (m, sp, w) => (vocabulary?.has('و' + w) ? m : `\n${w}`));
  return n.split(/\n+/).map((s) => s.trim()).filter(Boolean);
}

/** Reads the quantity and unit off one piece; the rest is the name of the thing wanted. */
export function readSegment(piece: string): Segment {
  const toks = piece.split(' ').filter(Boolean);
  let qty: number | null = null; let unit: Segment['unit'] = null; let explicitQty = false;
  const rest: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]; const next = toks[i + 1];
    if (DUAL[t]) { qty = (qty ?? 0) + DUAL[t]; explicitQty = true; if (t === 'كيلوين') unit = 'kg'; continue; }
    if (isNum(t) || NUMBER_WORDS[t] !== undefined) {
      const v = isNum(t) ? Number(t) : NUMBER_WORDS[t];
      // «1 لتر» or «500 مل» inside a name is a size, not how many
      if (isNum(t) && next && /^(لتر|ل|مل|ملي|سم|متر|وات|جيجا|انش)$/.test(next)) { rest.push(t, next); i++; continue; }
      if (next && KG.has(next)) { qty = (qty ?? 0) + v; unit = 'kg'; explicitQty = true; i++; continue; }
      if (next && GRAM.has(next)) { qty = (qty ?? 0) + v; unit = 'g'; explicitQty = true; i++; continue; }
      if (qty === null || !explicitQty) { qty = (qty ?? 0) + v; explicitQty = true; continue; }
      rest.push(t); continue;
    }
    if (KG.has(t)) { unit = 'kg'; if (qty === null) { qty = 1; explicitQty = true; } continue; }   // «كيلو ونص» / «كيلو رز»
    if (GRAM.has(t)) { unit = 'g'; continue; }
    if (COUNT_WORDS.has(t)) continue;
    if (FILLER.has(t)) continue;
    rest.push(t);
  }
  return { said: piece, qty: qty && qty > 0 ? qty : 1, unit, rest: rest.join(' '), explicitQty };
}

const stripAl = (t: string) => (t.length > 4 && t.startsWith('ال') ? t.slice(2) : t);
const tokens = (s: string) => normalize(s).split(' ').filter((t) => t && !FILLER.has(t)).map(stripAl);

function editWithin1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}

/** How well a request fits a product name, 0 to 1: the words asked for, found in the name, most of all. */
export function score(query: string, name: string): number {
  const q = tokens(query); const n = tokens(name);
  if (!q.length || !n.length) return 0;
  const used = new Set<number>();
  let hit = 0;
  for (const w of q) {
    let best = 0; let at = -1;
    n.forEach((x, k) => {
      let s = 0;
      if (x === w) s = 1;
      else if (x === 'ا' + w || w === 'ا' + x) s = 0.95;                    // «رز» for «أرز»: a leading alef is often dropped
      else if (w.length >= 3 && x.length >= 3 && (x.startsWith(w) || w.startsWith(x))) s = 0.85;
      else if (w.length >= 4 && editWithin1(w, x)) s = 0.7;
      if (s > best) { best = s; at = k; }
    });
    hit += best; if (at >= 0) used.add(at);
  }
  const coverage = hit / q.length;
  const nameCoverage = used.size / n.length;
  return Math.round((0.8 * coverage + 0.2 * nameCoverage) * 1000) / 1000;
}

const SETTLE = 0.75;     // a clear match
const MARGIN = 0.12;     // how far ahead of the runner-up it must be
const SUGGEST = 0.45;    // worth showing a person as a choice

/** Matches every piece of a message against the catalogue. */
export function parseOrder(text: string, catalog: CatalogItem[]): Parsed {
  const lines: MatchedLine[] = []; const unresolved: Doubt[] = [];
  let signals = 0;
  const vocabulary = new Set(catalog.flatMap((c) => normalize(c.name).split(/\s+/)));
  for (const piece of splitItems(text, vocabulary)) {
    const seg = readSegment(piece);
    if (!seg.rest) continue;                                    // «2» on its own, or «السلام عليكم»
    const ranked = catalog.map((c) => ({ c, s: score(seg.rest, c.name) })).filter((x) => x.s >= SUGGEST).sort((a, b) => b.s - a.s);
    const best = ranked[0]; const second = ranked[1];
    if (best && best.s >= SETTLE && (!second || best.s - second.s >= MARGIN)) {
      const c = best.c;
      let qty = seg.qty;
      if (c.by_weight && seg.unit === 'g') qty = seg.qty / 1000;
      qty = Math.round(qty * 1000) / 1000;
      const same = lines.find((l) => l.variant_id === c.variant_id);
      if (same) same.qty = Math.round((same.qty + qty) * 1000) / 1000;
      else lines.push({ variant_id: c.variant_id, name: c.name, price: c.price, unit_label: c.unit_label, qty, said: seg.said, source: 'rules' });
      signals++;
      continue;
    }
    if (ranked.length || seg.explicitQty) {
      unresolved.push({ said: seg.said, qty: seg.qty, candidates: ranked.slice(0, 4).map((x) => ({ variant_id: x.c.variant_id, name: x.c.name, price: x.c.price, score: x.s })) });
      signals += ranked.length ? 1 : 0.5;
    }
    // no quantity and nothing like it on the shelf: conversation, left to the people in the inbox
  }
  return { lines, unresolved, looksLikeOrder: lines.length > 0 || signals >= 1 };
}
