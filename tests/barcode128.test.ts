/**
 * Code 128 on labels (web/src/lib/barcode.ts): what is printed reads back as exactly what was stored — IMEIs, serials with letters,
 * leading zeros, odd and even runs of digits — and the digit runs are packed two to a symbol, so an IMEI fits a small label.
 * The reading back here is a decoder of its own, from the Code 128 specification's table, not the encoder run backwards.
 * Also: the physical size of a barcode on a label is whole printer dots, and never below the safe minimum.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode, code128Values, fitBarcode, toSvgMm, MIN_MODULE_MM } from '../web/src/lib/barcode';

// ISO/IEC 15417 symbol widths (bar, space, bar, space, bar, space) for values 0..105, and the stop
const TABLE = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232'.split(' ');
const BY_WIDTHS = new Map(TABLE.map((w, v) => [w, v]));

/** Reads a module pattern ("1" bar, "0" space) as a scanner would: symbols of 11 modules, the check, the stop; sets A/B/C. */
function decode128(modules: string): string {
  const widths: number[] = [];
  for (let i = 0; i < modules.length;) { let j = i; while (modules[j] === modules[i]) j++; widths.push(j - i); i = j; }
  assert.equal(widths.length % 6, 1, 'six elements a symbol plus the stop\'s last bar');
  const vals: number[] = [];
  for (let k = 0; k + 6 < widths.length; k += 6) {
    const w = widths.slice(k, k + 6).join('');
    const v = BY_WIDTHS.get(w);
    if (v === undefined) { assert.equal(widths.slice(k).join(''), '2331112', 'the stop'); break; }
    vals.push(v);
  }
  const [start, ...rest] = vals;
  const check = rest.pop()!;
  let sum = start; rest.forEach((v, i) => { sum += v * (i + 1); });
  assert.equal(sum % 103, check, 'check symbol');
  let set = start === 105 ? 'C' : start === 104 ? 'B' : 'A';
  let out = '';
  for (const v of rest) {
    if (set === 'C') { if (v === 100) set = 'B'; else if (v === 101) set = 'A'; else { assert.ok(v < 100); out += String(v).padStart(2, '0'); } }
    else if (v === 99) set = 'C';
    else if (set === 'B' && v === 100) assert.fail('FNC4 not used');
    else out += String.fromCharCode(v + 32);
  }
  return out;
}

const SAMPLES = [
  '490154203237518', '356938035643809', '012345678901234', '000000000000000', // 15-digit IMEIs, leading zeros
  'R58N12ABCD', 'SN-00012345-AB', 'C02XK1ABJG5H', 'DNPXK2Y3HG7F', 'INV-000123', 'A1234567B', 'F17Y8Z9Q0', // serials, receipts
  '1', '12', '123', '1234', '12345', '0', '00', '007', 'A1', '1A', 'AB12', 'AB1234', 'AB12345', '12AB34', '1234AB', 'AB123456CD',
  '35693803564380935693803564380', 'x'.repeat(40), 'S/N 12.34-AB_9+Z', '~!@#$%^&*()',
];

test('every Code 128 the labels print reads back exactly as it was stored', () => {
  for (const s of SAMPLES) {
    const e = encode(s);
    assert.equal(e.kind, 'code128', s);
    assert.equal(decode128(e.modules), s, s);
    assert.equal(e.text, s);
  }
});

test('an IMEI is packed two digits a symbol: 134 modules instead of 200', () => {
  const imei = '490154203237518';
  assert.equal(encode(imei).modules.length, 134);
  // 15 digits is odd: the first one goes in set B, then set C takes the other 14 as seven pairs
  assert.deepEqual(code128Values(imei), [104, 20, 99, 90, 15, 42, 3, 23, 75, 18]);
  assert.deepEqual(code128Values('01234567890123').slice(0, 2), [105, 1], 'an even run starts in set C, keeping its leading zero');
  // the old set-B width, for the record: start + 15 + check + stop
  assert.ok(encode(imei).modules.length < 11 * 17 + 13);
  // a serial with a long run of digits in the middle packs too, a short run does not
  assert.ok(code128Values('AB123456CD').includes(99));
  assert.ok(!code128Values('AB1234CD').includes(99));
});

test('Code 128 refuses what it cannot carry instead of printing something else', () => {
  assert.throws(() => encode('موبايل'), /unsupported character/);
  assert.throws(() => encode('é1234'), /unsupported character/);
});

test('EAN-13 / UPC-A / EAN-8 product codes still print as before', () => {
  assert.equal(encode('6221033123456').kind === 'ean13' || encode('6221033123456').kind === 'code128', true);
  assert.equal(encode('4006381333931').kind, 'ean13');
  assert.equal(encode('036000291452').kind, 'ean13');
  assert.equal(encode('96385074').kind, 'ean8');
  assert.equal(encode('4006381333931').modules.length, 95);
});

test('a barcode on a label is whole printer dots and never thinner than the safe minimum', () => {
  for (const dpi of [203, 300, 600]) {
    const dot = 25.4 / dpi;
    for (const code of ['490154203237518', '4006381333931', 'R58N12ABCD', 'SN-00012345-AB']) {
      for (const width of [30, 36, 48, 56, 66]) {
        const f = fitBarcode(code, width, dpi);
        assert.ok(Number.isInteger(f.dots) && f.dots >= 1);
        assert.ok(Math.abs(f.moduleMm - f.dots * dot) < 1e-9, 'a module is whole dots');
        assert.ok(f.moduleMm >= MIN_MODULE_MM - 1e-9, `${code} at ${dpi} dpi in ${width} mm is never below the minimum`);
        if (f.ok) assert.ok(f.widthMm <= width + 1e-9, `${code} fits ${width} mm`);
        else assert.ok(f.needMm > width, 'says how wide the label must be');
      }
    }
  }
  // an IMEI on the 50 × 25 serial label of a 203 dpi printer: 2 dots (0.25 mm) a bar, 38.5 mm with its quiet zones
  const imei = fitBarcode('490154203237518', 48, 203);
  assert.equal(imei.ok, true); assert.equal(imei.dots, 2); assert.ok(Math.abs(imei.widthMm - 38.54) < 0.01);
  // on the 38 mm sticker it does not fit safely, and says so instead of shrinking
  const small = fitBarcode('490154203237518', 36, 203);
  assert.equal(small.ok, false); assert.equal(small.dots, 2); assert.equal(small.needMm, 38.6);
  // the same IMEI in the old set-B width would not even fit the serial label
  assert.ok(11 * 17 + 13 + 20 > 48 / (2 * 25.4 / 203));
  // a product EAN-13 on the 38 mm sticker is fine
  assert.equal(fitBarcode('4006381333931', 36, 203).ok, true);
});

test('the printed SVG is sized in millimetres, a module per unit, with the number under it', () => {
  const svg = toSvgMm('490154203237518', { moduleMm: 0.25, heightMm: 10 });
  assert.match(svg, /viewBox="0 0 154 /);
  assert.match(svg, /width="38.5mm"/);
  assert.match(svg, />490154203237518</);
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.doesNotMatch(svg, /width="[0-9.]*\.[0-9]*" height="40"/);
  for (const m of svg.matchAll(/<rect x="([0-9.]+)" y="0" width="([0-9.]+)"/g)) { assert.ok(Number.isInteger(Number(m[1]))); assert.ok(Number.isInteger(Number(m[2]))); }
});
