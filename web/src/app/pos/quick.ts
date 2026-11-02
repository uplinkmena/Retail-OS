import { latinDigits } from './scanner';

/**
 * The amount typed in quick sale: «300», «45.5», Arabic digits, a comma or «٫» for the point, and simple sums a cashier does in
 * their head anyway: «3*25» (three at 25) and «300+50». Anything else is null, never a guess. Kept free of Vue (tests/quick-pos.test.ts).
 */
export function parseAmount(text: string): number | null {
  const s = latinDigits(String(text || '')).replace(/[٫,]/g, '.').replace(/[×xX]/g, '*').replace(/\s+/g, '');
  if (!s || !/^[0-9.*+]+$/.test(s)) return null;
  let total = 0;
  for (const term of s.split('+')) {
    if (!term) return null;
    let product = 1;
    for (const f of term.split('*')) {
      if (!/^(\d+(\.\d+)?|\.\d+)$/.test(f)) return null;
      product *= Number(f);
    }
    total += product;
  }
  const r = Math.round(total * 100) / 100;
  return Number.isFinite(r) && r <= 10_000_000 ? r : null;
}

/** A barcode typed or scanned into the amount box is a product, not 6 trillion pounds. */
export const looksLikeCode = (text: string) => /^\d{8,}$/.test(latinDigits(String(text || '').trim()));
