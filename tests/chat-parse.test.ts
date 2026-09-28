/** The chat order parser on its own: Egyptian Arabic in, lines and doubts out. No database. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, parseOrder, readSegment, score, splitItems, type CatalogItem } from '../src/modules/chat/parse';

const item = (id: string, name: string, price: number, by_weight = false): CatalogItem => ({ variant_id: id, name, price, unit_label: by_weight ? 'كجم' : 'قطعة', by_weight });
const CATALOG = [
  item('rice', 'أرز مصري', 35, true), item('pepsi-can', 'بيبسي كانز 330 مل', 15), item('pepsi-l', 'بيبسي 1 لتر', 25),
  item('cheese', 'جبنة رومي', 280, true), item('oil', 'زيت عافية 1 لتر', 92.5), item('sugar', 'سكر الأسرة 1 كيلو', 35),
  item('tea', 'شاي العروسة 250 جم', 62.5), item('bread', 'عيش فينو', 2),
];

test('spellings collapse: hamzas, ta marbuta, Arabic digits', () => {
  assert.equal(normalize('أرز  مِصريّ ٢'), 'ارز مصري 2');
  assert.equal(normalize('جبنة'), 'جبنه');
});

test('a message splits where a new quantity starts, and a half kilo stays with its kilo', () => {
  assert.deepEqual(splitItems('عايز 2 كيلو رز و3 بيبسي'), ['عايز 2 كيلو رز', '3 بيبسي']);
  assert.deepEqual(splitItems('كيلو ونص رز\nزيت عافية'), ['1.5 كيلو رز', 'زيت عافيه']);
  assert.deepEqual(splitItems('2 كيلو ونص سكر، شاي'), ['2.5 كيلو سكر', 'شاي']);
});

test('quantities come from digits, words and units; sizes inside a name are not quantities', () => {
  assert.deepEqual([readSegment('3 بيبسي').qty, readSegment('3 بيبسي').rest], [3, 'بيبسي']);
  assert.deepEqual([readSegment('رز 2 كيلو').qty, readSegment('رز 2 كيلو').unit, readSegment('رز 2 كيلو').rest], [2, 'kg', 'رز']);
  assert.equal(readSegment('تلاته عيش فينو').qty, 3);
  assert.equal(readSegment('نص كيلو جبنه رومي').qty, 0.5);
  const oil = readSegment('2 زيت عافيه 1 لتر');
  assert.deepEqual([oil.qty, oil.rest], [2, 'زيت عافيه 1 لتر']);
  assert.equal(readSegment('بيبسي x 4').qty, 4);
  assert.equal(readSegment('علبتين شاي').qty, 2);
});

test('the score prefers the product that holds every word asked for', () => {
  assert.ok(score('رز', 'أرز مصري') >= 0.75, 'رز fits أرز');
  assert.ok(score('جبنه رومي', 'جبنة رومي') > score('جبنه رومي', 'عيش فينو'));
});

test('a clear order settles every line', () => {
  const p = parseOrder('السلام عليكم\nعايز 2 كيلو رز و3 عيش فينو ونص كيلو جبنه رومي وزيت عافيه', CATALOG);
  assert.equal(p.unresolved.length, 0);
  assert.deepEqual(p.lines.map((l) => [l.variant_id, l.qty]), [['rice', 2], ['bread', 3], ['cheese', 0.5], ['oil', 1]]);
  assert.ok(p.looksLikeOrder);
});

test('politeness is not part of the name', () => {
  const p = parseOrder('ممكن 3 بيبسي لو سمحت', CATALOG);
  assert.equal(p.unresolved[0].said, 'ممكن 3 بيبسي لو سمحت');
  assert.equal(p.unresolved[0].candidates.length, 2);
});

test('grams on a weighed item become kilos', () => {
  const p = parseOrder('250 جرام جبنه رومي', CATALOG);
  assert.deepEqual(p.lines.map((l) => [l.variant_id, l.qty]), [['cheese', 0.25]]);
});

test('two products that fit equally are a question, not a guess', () => {
  const p = parseOrder('3 بيبسي', CATALOG);
  assert.equal(p.lines.length, 0);
  assert.equal(p.unresolved.length, 1);
  assert.deepEqual(p.unresolved[0].candidates.map((c) => c.variant_id).sort(), ['pepsi-can', 'pepsi-l']);
  assert.equal(p.unresolved[0].qty, 3);
  assert.ok(p.looksLikeOrder);
});

test('a thing the shop does not sell, asked for with a quantity, waits for a person', () => {
  const p = parseOrder('2 كيلو رز و1 كيلو لحمه', CATALOG);
  assert.deepEqual(p.lines.map((l) => l.variant_id), ['rice']);
  assert.equal(p.unresolved.length, 1);
  assert.equal(p.unresolved[0].candidates.length, 0);
});

test('conversation is not an order', () => {
  for (const t of ['السلام عليكم', 'شكرا يا فندم', 'تمام', '1', 'الطلب اتأخر ليه؟']) assert.equal(parseOrder(t, CATALOG).looksLikeOrder, false, t);
});

test('the same product twice adds up', () => {
  const p = parseOrder('عيش فينو 5\nو 5 عيش فينو', CATALOG);
  assert.deepEqual(p.lines.map((l) => [l.variant_id, l.qty]), [['bread', 10]]);
});
