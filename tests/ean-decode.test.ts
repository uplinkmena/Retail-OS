/**
 * Reading a barcode from a picture for the camera stock count (web/src/lib/ean-decode.ts): EAN-13, UPC-A and EAN-8 drawn by the
 * shop's own label code, at different sizes, upside down, turned, blurred and noisy, in poor light — and a picture with no
 * barcode, or a damaged one, gives nothing rather than a wrong number.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../web/src/lib/barcode';
import { decodeGray, decodeRuns, lineRuns } from '../web/src/lib/ean-decode';

/** Draws a code like a camera would see it: margins, a module width, blur, noise, dim light, maybe turned or flipped. */
function picture(code: string, o: { mod?: number; blur?: number; noise?: number; dim?: number; flip?: boolean; turn?: boolean; seed?: number } = {}) {
  const bits = encode(code).modules; const mod = o.mod ?? 3; const W0 = (bits.length + 24) * mod; const H0 = 120;
  let rnd = o.seed ?? 7; const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const row = new Float32Array(W0).fill(235);
  for (let i = 0; i < bits.length; i++) if (bits[i] === '1') for (let k = 0; k < mod; k++) row[(12 + i) * mod + k] = 25;
  let line = row;
  if (o.blur) { const b = new Float32Array(W0); for (let x = 0; x < W0; x++) { let s = 0, n = 0; for (let k = -o.blur; k <= o.blur; k++) { const j = x + k; if (j >= 0 && j < W0) { s += row[j]; n++; } } b[x] = s / n; } line = b; }
  let w = W0, h = H0; let px = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (o.flip ? line[w - 1 - x] : line[x]) * (o.dim ?? 1) + ((o.noise ?? 0) ? (rand() - 0.5) * 2 * o.noise! : 0); px[y * w + x] = Math.max(0, Math.min(255, v)); }
  if (o.turn) { const t = new Uint8ClampedArray(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[x * h + y] = px[y * w + x]; px = t; [w, h] = [h, w]; }
  return { px, w, h };
}

test('EAN-13, UPC-A and EAN-8 are read back exactly', () => {
  for (const code of ['6221031491252', '5901234123457', '0012345678905', '96385074']) {
    const p = picture(code);
    assert.equal(decodeGray(p.px, p.w, p.h), code.length === 12 ? '0' + code : code, code);
  }
});
test('upside down, turned on its side, small, blurred, noisy and dim', () => {
  const code = '6221031491252';
  for (const o of [{ flip: true }, { turn: true }, { mod: 2 }, { mod: 5, blur: 2 }, { noise: 40, seed: 3 }, { dim: 0.45 }, { turn: true, flip: true, noise: 25 }]) {
    const p = picture(code, o as any);
    assert.equal(decodeGray(p.px, p.w, p.h), code, JSON.stringify(o));
  }
});
test('nothing, or a damaged code, gives nothing — never a wrong number', () => {
  const blank = new Uint8ClampedArray(400 * 120).fill(200);
  assert.equal(decodeGray(blank, 400, 120), null);
  const p = picture('6221031491252');
  for (let y = 0; y < p.h; y++) for (let x = Math.floor(p.w * 0.4); x < Math.floor(p.w * 0.48); x++) p.px[y * p.w + x] = 235;   // a stripe of glare over the middle
  const r = decodeGray(p.px, p.w, p.h);
  assert.ok(r === null || r === '6221031491252');
  // runs that are almost right but whose check digit is wrong are refused
  const runs = lineRuns(Float32Array.from(picture('6221031491252').px.slice(0, picture('6221031491252').w)));
  assert.equal(decodeRuns(runs), '6221031491252');
  const bad = [...runs]; bad[10] += 2; bad[11] -= 1;
  const b = decodeRuns(bad);
  assert.ok(b === null || b === '6221031491252');
});
