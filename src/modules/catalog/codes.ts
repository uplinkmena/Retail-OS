/**
 * Barcode helpers (pure, unit-tested): GTIN check digits, internal codes, and shop-scale barcodes.
 *
 * Scale barcodes (EAN-13 printed by the shop scale for weighed items):
 *   [prefix][PLU][value][check]  e.g. prefix "21", PLU 5 digits, value 5 digits, 1 check digit = 13
 *   value = weight in grams (mode "weight") or price in the smallest currency unit (mode "price").
 */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += d * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}
/** True for a GTIN-8/12/13/14 with a valid check digit. */
export function isGtin(code: string): boolean {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}
export function normalizeCode(raw: string): string { return String(raw || '').trim().replace(/\s+/g, ''); }
/** A UPC-A code reaches us as 12 digits from some scanners and as 13 (leading 0) from others: accept both. */
export function codeVariants(code: string): string[] {
  const out = [code];
  if (/^0\d{12}$/.test(code)) out.push(code.slice(1));
  if (/^\d{12}$/.test(code)) out.push('0' + code);
  return out;
}

/** In-store EAN-13: "200" + 9-digit counter + check digit (restricted-circulation range, never a real product code). */
export const INTERNAL_PREFIX = '200';
export function internalEan13(counter: number): string {
  const body = INTERNAL_PREFIX + String(counter).padStart(9, '0');
  if (body.length !== 12) throw new Error('internal barcode counter overflow');
  return body + gtinCheckDigit(body);
}

export type ScaleConfig = { enabled: boolean; prefixes: string[]; plu_length: number; value_length: number; mode: 'weight' | 'price' };
export const DEFAULT_SCALE: ScaleConfig = { enabled: false, prefixes: ['21', '22', '23'], plu_length: 5, value_length: 5, mode: 'weight' };

export type ScaleRead = { plu: string; value: number; mode: 'weight' | 'price' };
/** Decodes a scale barcode; returns null when the code is not one (wrong prefix, length or check digit). */
export function decodeScale(code: string, cfg: ScaleConfig): ScaleRead | null {
  if (!cfg.enabled || !/^\d{13}$/.test(code) || !isGtin(code)) return null;
  const prefix = cfg.prefixes.find((p) => code.startsWith(p));
  if (!prefix || prefix.length + cfg.plu_length + cfg.value_length + 1 !== 13) return null;
  const plu = code.slice(prefix.length, prefix.length + cfg.plu_length);
  const raw = Number(code.slice(prefix.length + cfg.plu_length, 12));
  return { plu, mode: cfg.mode, value: cfg.mode === 'weight' ? raw / 1000 : raw / 100 };
}
/** Builds a scale barcode (used by tests and by the label printer for pre-packed weighed goods). */
export function encodeScale(prefix: string, plu: string, value: number, cfg: Pick<ScaleConfig, 'plu_length' | 'value_length' | 'mode'>): string {
  const v = Math.round(cfg.mode === 'weight' ? value * 1000 : value * 100);
  const body = prefix + plu.padStart(cfg.plu_length, '0') + String(v).padStart(cfg.value_length, '0');
  return body + gtinCheckDigit(body);
}
