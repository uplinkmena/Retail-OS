/**
 * What a shop scale sends down its cable (RS-232 or a USB-serial lead), read into a weight. Shop scales speak many dialects —
 * «ST,GS,+  1.250kg», «US,GS,+  1.255kg» while it settles, «  1.250 kg», «+001.250», «0001250» in grams with no point,
 * «W 1.25kg» — so the reader looks at the last complete frame for a number, its unit if it says one, and whether it is steady.
 * The same file is kept in src/platform/scale-parse.ts (the Windows program's server) and web/src/lib/scale-parse.ts (the browser's
 * own serial reader); tests/scale-parse.test.ts keeps the two identical.
 */
export type ScaleUnit = 'kg' | 'g';
export type ScaleRead = { kg: number; stable: boolean; raw: string };

export function parseScale(raw: string, unit: ScaleUnit = 'kg'): ScaleRead | null {
  const text = String(raw || '').replace(/[\x02\x03]/g, '\n');
  const frames = text.split(/[\r\n]+/).map((f) => f.trim()).filter(Boolean);
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const m = f.match(/([+-])?\s*(\d+(?:[.,]\d+)?)\s*(kg|g|lb)?/i);
    if (!m) continue;
    let v = Number(m[2].replace(',', '.'));
    if (!Number.isFinite(v)) continue;
    const said = (m[3] || '').toLowerCase();
    if (said === 'g' || (!said && unit === 'g' && !/[.,]/.test(m[2]))) v = v / 1000;
    else if (said === 'lb') v = v * 0.45359237;
    if (m[1] === '-') v = -v;
    const stable = !/\b(US|MO|M)\b|unstable|motion|\?/i.test(f);
    return { kg: Math.round(v * 1000) / 1000, stable, raw: f.slice(0, 60) };
  }
  return null;
}
/** What to send to a scale that answers only when asked (most send by themselves and need nothing). */
export const REQUESTS: Record<string, string> = { none: '', W: 'W', P: 'P', ENQ: '\x05', SI: 'SI\r\n', R: 'R' };
