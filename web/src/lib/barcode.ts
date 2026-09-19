/**
 * Barcode rendering for labels (no dependency): EAN-13 / EAN-8 / UPC-A for numeric product codes, Code 128-B for anything else.
 * encode() returns the module pattern ("1" = bar, "0" = space); toSvg() draws it with the human-readable text.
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
function code128(text: string): string {
  const vals = [104];
  for (const ch of text) { const v = ch.charCodeAt(0) - 32; if (v < 0 || v > 95) throw new Error('unsupported character'); vals.push(v); }
  let sum = vals[0];
  for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103, 106);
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
