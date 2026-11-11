/** A shop scale's frames read into kilos (web/src/lib/scale-parse.ts): the common dialects, steady or settling, kilos or grams. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScale } from '../web/src/lib/scale-parse';

test('the common dialects', () => {
  assert.deepEqual(parseScale('ST,GS,+  1.250kg\r\n'), { kg: 1.25, stable: true, raw: 'ST,GS,+  1.250kg' });
  assert.equal(parseScale('US,GS,+  1.255kg\r\n')!.stable, false);
  assert.equal(parseScale('  0.875 kg\r\n')!.kg, 0.875);
  assert.equal(parseScale('+001.250\r\n')!.kg, 1.25);
  assert.equal(parseScale('W 1.25kg')!.kg, 1.25);
  assert.equal(parseScale('ST,NT,+0000750 g')!.kg, 0.75);
  assert.equal(parseScale('0001250', 'g')!.kg, 1.25);
  assert.equal(parseScale('\x02 2,500 kg\x03')!.kg, 2.5);
});
test('the last complete frame wins, and nothing gives nothing', () => {
  assert.equal(parseScale('ST,GS,+  1.000kg\r\nST,GS,+  1.500kg\r\nST,GS,')!.kg, 1.5);
  assert.equal(parseScale(''), null);
  assert.equal(parseScale('ERR\r\n'), null);
  assert.equal(parseScale('ST,GS,-  0.020kg')!.kg, -0.02);
});
test('the server\'s copy and the browser\'s copy are the same file', () => {
  const fs = require('node:fs');
  assert.equal(fs.readFileSync('src/platform/scale-parse.ts', 'utf8'), fs.readFileSync('web/src/lib/scale-parse.ts', 'utf8'));
});
