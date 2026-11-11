/**
 * Reads an EAN-13, UPC-A or EAN-8 barcode from a picture (no dependency), for counting stock with a phone's camera where the
 * browser has no barcode reader of its own (a phone on the shop's network over plain http, an iPhone). Each scan line across the
 * picture is cut into bars and spaces, the widths are matched to the digit patterns, and only a code whose check digit is right
 * is returned — a bad read gives nothing, never a wrong number. Lines across and down are both tried, in both directions.
 */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((p) => p.split('').map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((p) => p.split('').reverse().join(''));   // the G codes are the R codes read backwards
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** A pattern of 7 modules as the widths of its four runs, starting with whatever its first module is. */
const runs = (p: string) => { const out: number[] = []; let n = 1; for (let i = 1; i <= p.length; i++) { if (p[i] === p[i - 1]) n++; else { out.push(n); n = 1; } } return out; };
const TL = L.map(runs), TG = G.map(runs), TR = R.map(runs);

function checkOk(code: string): boolean {
  const body = code.slice(0, -1); let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}
/** The digit whose run widths are closest to these four, if close enough; with which table it matched. */
function digit(w: number[], tables: { t: number[][]; tag: string }[]): { d: number; tag: string } | null {
  const sum = w[0] + w[1] + w[2] + w[3]; if (!sum) return null;
  const n = w.map((x) => (x * 7) / sum);
  let best: { d: number; tag: string; e: number } | null = null;
  for (const { t, tag } of tables) for (let d = 0; d < 10; d++) {
    const p = t[d]; const e = Math.abs(n[0] - p[0]) + Math.abs(n[1] - p[1]) + Math.abs(n[2] - p[2]) + Math.abs(n[3] - p[3]);
    if (!best || e < best.e) best = { d, tag, e };
  }
  return best && best.e < 1.6 ? { d: best.d, tag: best.tag } : null;
}
const guardOk = (w: number[], mod: number) => w.every((x) => x > mod * 0.45 && x < mod * 1.9);

/** Tries to read one code from the runs of one line (first run a bar). */
export function decodeRuns(r: number[]): string | null {
  for (let s = 0; s + 43 <= r.length; s += 2) {
    const mod = (r[s] + r[s + 1] + r[s + 2]) / 3;
    if (!guardOk([r[s], r[s + 1], r[s + 2]], mod)) continue;
    // EAN-13 / UPC-A: guard, six digits, middle guard, six digits, guard = 59 runs
    if (s + 59 <= r.length && guardOk(r.slice(s + 27, s + 32), mod) && guardOk(r.slice(s + 56, s + 59), mod)) {
      let parity = ''; let left = ''; let ok = true;
      for (let k = 0; k < 6 && ok; k++) { const x = digit(r.slice(s + 3 + k * 4, s + 7 + k * 4), [{ t: TL, tag: 'L' }, { t: TG, tag: 'G' }]); if (!x) ok = false; else { parity += x.tag; left += x.d; } }
      let right = '';
      for (let k = 0; k < 6 && ok; k++) { const x = digit(r.slice(s + 32 + k * 4, s + 36 + k * 4), [{ t: TR, tag: 'R' }]); if (!x) ok = false; else right += x.d; }
      if (ok) { const first = PARITY.indexOf(parity); if (first >= 0) { const code = `${first}${left}${right}`; if (checkOk(code)) return code; } }
    }
    // EAN-8: guard, four digits, middle guard, four digits, guard = 43 runs
    if (guardOk(r.slice(s + 19, s + 24), mod) && guardOk(r.slice(s + 40, s + 43), mod)) {
      let code = ''; let ok = true;
      for (let k = 0; k < 4 && ok; k++) { const x = digit(r.slice(s + 3 + k * 4, s + 7 + k * 4), [{ t: TL, tag: 'L' }]); if (!x) ok = false; else code += x.d; }
      for (let k = 0; k < 4 && ok; k++) { const x = digit(r.slice(s + 24 + k * 4, s + 28 + k * 4), [{ t: TR, tag: 'R' }]); if (!x) ok = false; else code += x.d; }
      if (ok && checkOk(code)) return code;
    }
  }
  return null;
}

/** Cuts one line of brightness values into run widths, dark first, with a threshold that follows the light along the line. */
export function lineRuns(v: Float32Array | number[]): number[] {
  const n = v.length; if (n < 60) return [];
  const win = Math.max(8, Math.floor(n / 10));
  const pre = new Float64Array(n + 1); for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + v[i];
  let lo = 255, hi = 0; for (let i = 0; i < n; i++) { if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
  if (hi - lo < 40) return [];
  const dark: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - win), b = Math.min(n, i + win); const mean = (pre[b] - pre[a]) / (b - a); dark[i] = v[i] < Math.min(mean, (lo + hi) / 2 + (hi - lo) * 0.15); }
  const out: number[] = []; let i = 0;
  while (i < n && !dark[i]) i++;
  while (i < n) { const c = dark[i]; let k = i; while (k < n && dark[k] === c) k++; out.push(k - i); i = k; }
  return out;
}

/** Reads a code from a grey picture (one byte a pixel, `w` wide): lines across and down, each both ways; two lines must agree. */
export function decodeGray(px: Uint8ClampedArray | Uint8Array, w: number, h: number): string | null {
  const seen = new Map<string, number>();
  const tryLine = (vals: Float32Array) => {
    for (const dir of [0, 1]) {
      const line = dir ? Float32Array.from(vals).reverse() : vals;
      const code = decodeRuns(lineRuns(line));
      if (code) { const n = (seen.get(code) || 0) + 1; seen.set(code, n); if (n >= 2) return code; }
    }
    return null;
  };
  const rows = 24;
  for (let k = 0; k < rows; k++) {
    const y = Math.floor(h * (0.2 + (0.6 * k) / (rows - 1)));
    const vals = new Float32Array(w); for (let x = 0; x < w; x++) vals[x] = px[y * w + x];
    const c = tryLine(vals); if (c) return c;
  }
  for (let k = 0; k < rows; k++) {
    const x = Math.floor(w * (0.2 + (0.6 * k) / (rows - 1)));
    const vals = new Float32Array(h); for (let y = 0; y < h; y++) vals[y] = px[y * w + x];
    const c = tryLine(vals); if (c) return c;
  }
  // one clean line is enough when nothing else was read at all
  if (seen.size === 1) return [...seen.keys()][0];
  return null;
}

/** RGBA from a canvas → grey, then read. */
export function decodeImageData(img: { data: Uint8ClampedArray; width: number; height: number }): string | null {
  const { data, width: w, height: h } = img; const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  return decodeGray(g, w, h);
}
