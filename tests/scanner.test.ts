/**
 * The barcode scanner at the till (web/src/app/pos/scanner.ts): a code typed through Windows' Arabic layout read back as printed,
 * Arabic digits read as 0-9, an Arabic name never mistaken for a scrambled code, a scanner told from a person by its speed, and an
 * Enter added for a scanner that sends none — but never for a person, and never twice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternative, cleanScan, codeLike, fromArabicLayout, latinDigits, looksScanned, watchScans } from '../web/src/app/pos/scanner';

test('a code typed through the Arabic layout is read back as it was printed', () => {
  assert.equal(fromArabicLayout('÷آ{-000123'), 'INV-000123', 'a receipt: capitals come through Shift');
  assert.equal(fromArabicLayout('سنع-12'), 'sku-12');
  assert.equal(fromArabicLayout('لاشس'), 'bas', 'the one key that types two letters');
  assert.equal(fromArabicLayout('ث٦٢٢١'), 'e6221', 'with Arabic digits in it');
  assert.equal(fromArabicLayout('6221234567890'), null, 'nothing Arabic in it: not scrambled');
  assert.equal(fromArabicLayout('شاي بالنعناع'), null, 'a product name with a space is a name');
});

test('digits, and what is tried first', () => {
  assert.equal(latinDigits('٦٢٢١٢٣٤٥٦٧٨٩٠'), '6221234567890');
  assert.equal(latinDigits('۱۲۳'), '123');
  assert.equal(cleanScan(' ٦٢٢١٢٣ '), '622123');
  assert.equal(cleanScan('÷آ{-000123', true), 'INV-000123', 'a scanner burst is read back straight away');
  assert.equal(cleanScan('شاي', false), 'شاي', 'what a person typed is searched as it is');
  assert.equal(alternative('÷آ{-000123'), 'INV-000123', 'and read back only as a last try');
  assert.equal(alternative('شاي بالنعناع'), null);
  assert.ok(codeLike('INV-000123') && !codeLike('ab') && !codeLike('a b c'));
});

test('a scanner is told from a person by its speed', () => {
  assert.equal(looksScanned([5, 6, 4, 7, 5]), true, 'USB: a few milliseconds a key');
  assert.equal(looksScanned([30, 38, 25, 35]), true, 'Bluetooth: slower, still far too fast for a hand');
  assert.equal(looksScanned([120, 200, 90, 160]), false, 'a person');
  assert.equal(looksScanned([8, 9, 300]), false, 'a pause in the middle is a person');
  assert.equal(looksScanned([5, 5]), false, 'too short to tell');
});

/** A page with one marked box, enough for the watcher: keys go to the box, events it sends are recorded. */
function page() {
  const listeners: ((e: any) => void)[] = [];
  const sent: any[] = [];
  const box: any = { tagName: 'INPUT', value: '', closest: (s: string) => (s.includes('[data-pos-scan]') ? box : null), dispatchEvent: (e: any) => { sent.push(e); for (const l of listeners) l({ ...e, target: box }); return true; } };
  const doc: any = { activeElement: box, addEventListener: (_: string, f: any) => listeners.push(f), removeEventListener: () => undefined };
  const key = (k: string) => { if (k !== 'Enter') box.value += k; for (const l of listeners) l({ key: k, target: box, ctrlKey: false, altKey: false, metaKey: false }); };
  return { doc, box, sent, key };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a scanner that sends no Enter gets one; its story is told once', async () => {
  const p = page();
  const w = watchScans({ autoEnter: () => true, doc: p.doc, enterEvent: () => ({ key: 'Enter', synthetic: true }) });
  for (const k of '6221234567890') { p.key(k); await sleep(2); }
  await sleep(220);
  assert.equal(p.sent.length, 1, 'one Enter, added');
  const r = w.take();
  assert.ok(r && r.scanned && !r.enter, 'scanned, and the Enter was not its own');
  assert.equal(w.take(), null, 'told once');
  w.stop();
});

test('a scanner that sends Enter, and a person typing, get nothing added', async () => {
  const p = page();
  const w = watchScans({ autoEnter: () => true, doc: p.doc, enterEvent: () => ({ key: 'Enter' }) });
  for (const k of '6221234567890') { p.key(k); await sleep(2); }
  p.key('Enter');
  await sleep(220);
  assert.equal(p.sent.length, 0, 'its own Enter came first');
  const r = w.take(); assert.ok(r && r.scanned && r.enter);
  for (const k of 'شاي') { p.key(k); await sleep(130); }
  await sleep(220);
  assert.equal(p.sent.length, 0, 'a person is never hurried');
  w.stop();
});
