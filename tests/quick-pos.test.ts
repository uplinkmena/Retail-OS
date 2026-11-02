/** The amount typed in quick sale (web/src/app/pos/quick.ts): plain numbers, Arabic digits, a comma for the point, small sums; nothing else. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCode, parseAmount } from '../web/src/app/pos/quick';

test('an amount is read as typed, in either digits, with a comma or a point', () => {
  assert.equal(parseAmount('300'), 300);
  assert.equal(parseAmount(' 45.5 '), 45.5);
  assert.equal(parseAmount('٣٠٠'), 300);
  assert.equal(parseAmount('١٢٫٥'), 12.5);
  assert.equal(parseAmount('1,5'), 1.5);
  assert.equal(parseAmount('.5'), 0.5);
});

test('the sums a cashier does in their head: three at 25, and 300 plus 50', () => {
  assert.equal(parseAmount('3*25'), 75);
  assert.equal(parseAmount('3×25'), 75);
  assert.equal(parseAmount('3x25'), 75);
  assert.equal(parseAmount('300+50'), 350);
  assert.equal(parseAmount('2*10+5'), 25);
  assert.equal(parseAmount('2*2.5+1'), 6);
});

test('anything else is nothing, never a guess', () => {
  for (const bad of ['', 'abc', '3**2', '300-50', '+', '3*', '12.3.4', '1e5', '999999999999']) assert.equal(parseAmount(bad), null, JSON.stringify(bad));
});

test('a barcode in the amount box is a product, not an amount', () => {
  assert.equal(looksLikeCode('6221234567890'), true);
  assert.equal(looksLikeCode('٦٢٢١٢٣٤٥٦٧٨'), true);
  assert.equal(looksLikeCode('300'), false);
  assert.equal(looksLikeCode('1234567'), false, 'seven digits is still an amount');
});
