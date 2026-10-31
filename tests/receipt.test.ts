/** The store's receipt design: old stores keep their header and footer, the saved design wins, the QR is a square of dots. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptSettings, receiptIn, qrRows, RECEIPT_DEFAULTS } from '../src/modules/pos/receipt';

test('an older store keeps its receipt header and till footer until it saves a design', () => {
  const r = receiptSettings({ pos: { receipt_footer: 'الاستبدال خلال أسبوع' } }, { receipt_header: 'فرع المعادي', receipt_footer: 'شكرًا' });
  assert.equal(r.header, 'فرع المعادي'); assert.equal(r.footer, 'الاستبدال خلال أسبوع'); assert.equal(r.paper, '80'); assert.equal(r.qr, 'shop');
  const saved = receiptSettings({ receipt: { ...RECEIPT_DEFAULTS, footer: null, paper: 'a4', copies: 2 } }, { receipt_header: 'قديم' });
  assert.equal(saved.footer, null); assert.equal(saved.paper, 'a4'); assert.equal(saved.copies, 2);
});

test('a custom QR needs its link; copies stay between 1 and 3', () => {
  const ok = { ...RECEIPT_DEFAULTS, qr: 'custom', qr_url: 'https://g.page/r/abc' };
  assert.equal(receiptIn.parse(ok).qr_url, 'https://g.page/r/abc');
  assert.throws(() => receiptIn.parse({ ...ok, qr_url: '' }));
  assert.throws(() => receiptIn.parse({ ...RECEIPT_DEFAULTS, copies: 5 }));
});

test('the QR comes back as a square of 0/1 rows', () => {
  const rows = qrRows('https://retail.uplinko-tech.com/s/hager');
  assert.ok(rows.length >= 21); assert.ok(rows.every((r) => r.length === rows.length && /^[01]+$/.test(r)));
});
