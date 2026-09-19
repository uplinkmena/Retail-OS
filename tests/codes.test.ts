import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gtinCheckDigit, isGtin, internalEan13, decodeScale, encodeScale, DEFAULT_SCALE, codeVariants } from '../src/modules/catalog/codes';
import { parseCsv, csvCell } from '../src/modules/catalog/csv';

test('GTIN check digits', () => {
  assert.equal(gtinCheckDigit('400638133393'), 1);
  assert.equal(gtinCheckDigit('9638507'), 4);
  assert.ok(isGtin('4006381333931'));        // EAN-13
  assert.ok(isGtin('96385074'));             // EAN-8
  assert.ok(isGtin('036000291452'));         // UPC-A
  assert.ok(!isGtin('4006381333932'));       // wrong check digit
  assert.ok(!isGtin('ABC123'));
  assert.ok(!isGtin('12345'));
});

test('UPC-A is found whether the scanner sends 12 or 13 digits', () => {
  assert.deepEqual(codeVariants('036000291452'), ['036000291452', '0036000291452']);
  assert.deepEqual(codeVariants('0036000291452'), ['0036000291452', '036000291452']);
  assert.deepEqual(codeVariants('4006381333931'), ['4006381333931']);
});

test('internal codes are valid EAN-13 in the 200 range', () => {
  const c = internalEan13(42);
  assert.equal(c.length, 13);
  assert.ok(c.startsWith('200'));
  assert.ok(isGtin(c));
});

test('scale barcodes decode weight and price', () => {
  const cfg = { ...DEFAULT_SCALE, enabled: true };
  const w = encodeScale('21', '00123', 0.45, cfg);
  assert.ok(isGtin(w));
  assert.deepEqual(decodeScale(w, cfg), { plu: '00123', mode: 'weight', value: 0.45 });
  const pcfg = { ...cfg, mode: 'price' as const };
  const p = encodeScale('22', '00007', 72.5, pcfg);
  assert.deepEqual(decodeScale(p, pcfg), { plu: '00007', mode: 'price', value: 72.5 });
  assert.equal(decodeScale(w, { ...cfg, enabled: false }), null, 'disabled');
  assert.equal(decodeScale('4006381333931', cfg), null, 'normal product barcode is not a scale code');
  assert.equal(decodeScale(w.slice(0, 12) + ((Number(w[12]) + 1) % 10), cfg), null, 'bad check digit');
});

test('CSV reader handles quotes, separators and BOM; writer blocks formula injection', () => {
  const rows = parseCsv('﻿name,price\n"أرز ""فاخر""",38.5\r\nسكر,36\n\n');
  assert.deepEqual(rows, [['name', 'price'], ['أرز "فاخر"', '38.5'], ['سكر', '36']]);
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('-5'), '-5');
  assert.equal(csvCell('a,b'), '"a,b"');
});
