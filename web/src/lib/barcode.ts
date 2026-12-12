/**
 * Barcode rendering for labels (no dependency): EAN-13 / EAN-8 / UPC-A for numeric product codes, Code 128 for anything else.
 * encode() returns the module pattern ("1" = bar, "0" = space); toSvg() draws it with the human-readable text.
 * Code 128 packs runs of digits two to a symbol (code set C): a 15-digit IMEI is 134 modules instead of 200, so it fits a small
 * label without being shrunk below what a scanner can read. It is still plain Code 128 — every scanner that reads Code 128 reads it,
 * and the scanner types exactly the same characters, leading zeros included.
 */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += (body.charCodeAt(body.length - 1 - i) - 48) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}
export const isGtin = (c: string) => /^\d+$/.test(c) && [8, 12, 13].includes(c.length) && checkDigit(c.slice(0, -1)) === Number(c[c.length - 1]);

function ean13(code: string): string {
  const d = code.split('').map(Number);
  const par = PARITY[d[0]];
  let s = '101';
  for (let i = 1; i <= 6; i++) s += (par[i - 1] === 'L' ? L : G)[d[i]];
  s += '01010';
  for (let i = 7; i <= 12; i++) s += R[d[i]];
  return s + '101';
}
function ean8(code: string): string {
  const d = code.split('').map(Number);
  let s = '101';
  for (let i = 0; i < 4; i++) s += L[d[i]];
  s += '01010';
  for (let i = 4; i < 8; i++) s += R[d[i]];
  return s + '101';
}

// Code 128 bar/space widths for values 0..106 (106 = stop)
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');
const START_B = 104, START_C = 105, TO_C = 99, TO_B = 100, STOP = 106;
const isDigit = (ch: string | undefined) => ch !== undefined && ch >= '0' && ch <= '9';
/** How many digits follow from `i`. */
const digitRun = (t: string, i: number) => { let n = 0; while (isDigit(t[i + n])) n++; return n; };
/**
 * The symbol values for a text: set B for letters and marks, set C for digit pairs where that is shorter (the usual rule: a run of
 * 4+ digits at the start or end, 6+ in the middle; an odd run gives its first digit to set B). Start, data and switches; no check.
 */
export function code128Values(text: string): number[] {
  for (const ch of text) { const v = ch.charCodeAt(0) - 32; if (v < 0 || v > 95) throw new Error('unsupported character'); }
  const n = text.length;
  const worthC = (i: number) => { const r = digitRun(text, i); return r >= (i === 0 || i + r === n ? 4 : 6) || (i === 0 && r === n && r >= 2 && r % 2 === 0); };
  const vals: number[] = [];
  let set: 'B' | 'C';
  let i = 0;
  if (worthC(0) && digitRun(text, 0) % 2 === 0) { vals.push(START_C); set = 'C'; } else { vals.push(START_B); set = 'B'; }
  while (i < n) {
    if (set === 'C') {
      if (isDigit(text[i]) && isDigit(text[i + 1])) { vals.push(Number(text.slice(i, i + 2))); i += 2; continue; }
      vals.push(TO_B); set = 'B';
      continue;
    }
    if (worthC(i)) {
      if (digitRun(text, i) % 2 === 1) { vals.push(text.charCodeAt(i) - 32); i++; }   // odd run: one digit stays in B
      vals.push(TO_C); set = 'C';
      continue;
    }
    vals.push(text.charCodeAt(i) - 32); i++;
  }
  return vals;
}
function code128(text: string): string {
  const vals = code128Values(text);
  let sum = vals[0];
  for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103, STOP);
  let s = '';
  for (const v of vals) C128[v].split('').forEach((w, i) => { s += (i % 2 === 0 ? '1' : '0').repeat(Number(w)); });
  return s;
}

export type Encoded = { kind: 'ean13' | 'ean8' | 'code128'; modules: string; text: string };
export function encode(raw: string): Encoded {
  const code = String(raw || '').trim();
  if (/^\d{12}$/.test(code) && isGtin(code)) return { kind: 'ean13', modules: ean13('0' + code), text: code };
  if (/^\d{13}$/.test(code) && isGtin(code)) return { kind: 'ean13', modules: ean13(code), text: code };
  if (/^\d{8}$/.test(code) && isGtin(code)) return { kind: 'ean8', modules: ean8(code), text: code };
  return { kind: 'code128', modules: code128(code), text: code };
}

/** SVG markup (quiet zones included). Width is the module width in px; height the bar height. */
export function toSvg(raw: string, opts: { module?: number; height?: number; text?: boolean; font?: string } = {}): string {
  const e = encode(raw);
  const m = opts.module ?? 2, h = opts.height ?? 60, quiet = 10 * m, textH = opts.text === false ? 0 : 14;
  const width = e.modules.length * m + quiet * 2;
  let rects = '';
  for (let i = 0; i < e.modules.length;) {
    if (e.modules[i] === '1') { let j = i; while (e.modules[j] === '1') j++; rects += `<rect x="${quiet + i * m}" y="0" width="${(j - i) * m}" height="${h}"/>`; i = j; } else i++;
  }
  const label = textH ? `<text x="${width / 2}" y="${h + 12}" text-anchor="middle" font-size="12" font-family="${opts.font || 'monospace'}" fill="#000">${e.text.replace(/[<&>"]/g, '')}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${h + textH}" width="${width}" height="${h + textH}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g>${label}</svg>`;
}

/** Narrowest bar we print on purpose: 0.19 mm (about 7.5 mil), the smallest a common handheld scanner reads reliably. */
export const MIN_MODULE_MM = 0.19;
/** Quiet zone each side, in modules (Code 128 and EAN both ask for about ten). */
export const QUIET_MODULES = 10;
export type Fit = { ok: boolean; dots: number; moduleMm: number; widthMm: number; needMm: number; modules: number; kind: Encoded['kind'] };
/**
 * The widest bar that fits `widthMm` on a printer of `dpi` dots per inch, as a whole number of printer dots — a bar of 1.6 dots is
 * printed as 1 or 2 at random, which is what makes a barcode that looks right on screen unreadable on a thermal label. `ok` is
 * false when even the safe minimum does not fit; `needMm` then says how wide the label must be. It never picks a thinner bar.
 */
export function fitBarcode(raw: string, widthMm: number, dpi = 203): Fit {
  const e = encode(raw);
  const modules = e.modules.length + QUIET_MODULES * 2;
  const dot = 25.4 / dpi;
  const minDots = Math.max(1, Math.ceil(MIN_MODULE_MM / dot - 1e-9));
  const fitDots = Math.floor(widthMm / (modules * dot) + 1e-9);
  const dots = Math.max(minDots, Math.min(fitDots, 4 * minDots));
  const moduleMm = dots * dot;
  return { ok: fitDots >= minDots, dots, moduleMm, widthMm: modules * moduleMm, needMm: Math.ceil(modules * minDots * dot * 10) / 10, modules, kind: e.kind };
}
/** The same SVG as toSvg, sized in millimetres for print, with each bar a whole number of printer dots (see fitBarcode). */
export function toSvgMm(raw: string, o: { moduleMm: number; heightMm: number; text?: boolean }): string {
  const e = encode(raw);
  const quiet = QUIET_MODULES, w = e.modules.length + quiet * 2, h = Math.max(1, Math.round(o.heightMm / o.moduleMm));
  const textH = o.text === false ? 0 : Math.round(3.2 / o.moduleMm);
  let rects = '';
  for (let i = 0; i < e.modules.length;) {
    if (e.modules[i] === '1') { let j = i; while (e.modules[j] === '1') j++; rects += `<rect x="${quiet + i}" y="0" width="${j - i}" height="${h}"/>`; i = j; } else i++;
  }
  const label = textH ? `<text x="${w / 2}" y="${h + textH * 0.85}" text-anchor="middle" font-size="${textH * 0.85}" font-family="monospace" fill="#000">${e.text.replace(/[<&>"]/g, '')}</text>` : '';
  const mm = (x: number) => `${Math.round(x * o.moduleMm * 1000) / 1000}mm`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h + textH}" width="${mm(w)}" height="${mm(h + textH)}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g>${label}</svg>`;
}
