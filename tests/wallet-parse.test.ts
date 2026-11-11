/**
 * Reading wallet and bank messages (src/modules/wallets/parse.ts): the amount, which way, the fee, the balance, the other number,
 * the reference — in Arabic and English, Arabic digits or not, thousands marks or not. A message that is not clear is not guessed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, parseMessage, providerOf, readForward } from '../src/modules/wallets/parse';

const OWN = ['01000000001'];

test('Vodafone Cash: money in, with the name, the balance and the reference', () => {
  const p = parseMessage('VF-Cash', 'تم استلام مبلغ 500.00 جنيه من رقم 01012345678 المسجل باسم AHMED MOHAMED؛ رصيدك الحالي 3,250.50 جنيه. رقم العملية: 012345678901', OWN);
  assert.equal(p.provider, 'vodafone_cash'); assert.equal(p.dir, 'in'); assert.equal(p.amount, 500); assert.equal(p.balance, 3250.5);
  assert.equal(p.counterparty, '01012345678'); assert.equal(p.ref, '012345678901'); assert.equal(p.name, 'AHMED MOHAMED'); assert.equal(p.confident, true);
});
test('Vodafone Cash: money out, with the provider fee not taken for the amount', () => {
  const p = parseMessage('Vodafone', 'تم تحويل مبلغ 200 جنيه لرقم 01098765432 مصاريف الخدمة 1 جنيه رصيد حسابك الحالي 3049.50 جنيه رقم العملية 012345678902', OWN);
  assert.deepEqual([p.dir, p.amount, p.fee, p.balance, p.counterparty], ['out', 200, 1, 3049.5, '01098765432']);
});
test('English wording, Arabic digits, and the shop\'s own number is never the other party', () => {
  const e = parseMessage('VF-Cash', 'You have received EGP 1,500.00 from 01000000001 / 01155556666. Your current balance is EGP 4,750.50. Transaction ID: AB12CD34', OWN);
  assert.deepEqual([e.dir, e.amount, e.balance, e.counterparty, e.ref], ['in', 1500, 4750.5, '01155556666', 'AB12CD34']);
  const a = parseMessage('Etisalat', 'تم استقبال ٣٠٠ ج.م من ٠١١١٢٣٤٥٦٧٨ الرصيد الحالي ١٬٢٠٠ ج.م', OWN);
  assert.deepEqual([a.provider, a.dir, a.amount, a.balance, a.counterparty], ['etisalat_cash', 'in', 300, 1200, '01112345678']);
});
test('Orange Cash and WE Pay', () => {
  const o = parseMessage('Orange Cash', 'تم إضافة مبلغ 150 جنيه إلى محفظتك من 01212345678. رصيدك 900 جنيه', OWN);
  assert.deepEqual([o.provider, o.dir, o.amount, o.balance], ['orange_cash', 'in', 150, 900]);
  const w = parseMessage('WE', 'تم تحويل 100 جنيه إلى 01512345678 بنجاح. رصيدك المتاح 400 جنيه', OWN);
  assert.deepEqual([w.provider, w.dir, w.amount, w.balance, w.counterparty], ['we_pay', 'out', 100, 400, '01512345678']);
});
test('an agent depositing into a customer wallet is money out of the shop', () => {
  const p = parseMessage('VF-Cash', 'تم ايداع مبلغ 1000 جنيه في محفظة رقم 01033334444 بنجاح. رصيدك الحالي 2000 جنيه', OWN);
  assert.deepEqual([p.dir, p.amount, p.balance, p.counterparty], ['out', 1000, 2000, '01033334444']);
});
test('InstaPay through a bank, both ways', () => {
  const i = parseMessage('CIB', 'Your account **1234 was credited with EGP 2,000.00 via InstaPay from MONA ALI on 09/11/2026. Available balance EGP 25,400.00', OWN);
  assert.deepEqual([i.provider, i.dir, i.amount, i.balance], ['instapay', 'in', 2000, 25400]);
  const o = parseMessage('NBE', 'تم خصم 300.00 ج.م من حسابكم رقم ***1234 تحويل إنستاباي إلى 01023456789 الرصيد المتاح 1,700.00 ج.م', OWN);
  assert.deepEqual([o.provider, o.dir, o.amount, o.balance, o.counterparty], ['instapay', 'out', 300, 1700, '01023456789']);
});
test('a message that is not clear is not guessed', () => {
  const p = parseMessage('Vodafone', 'عرض خاص: اشحن 50 جنيه واحصل على 500 ميجا مجاناً', OWN);
  assert.equal(p.confident, false);
  const q = parseMessage('VF-Cash', 'تم تفعيل خدمة فودافون كاش بنجاح', OWN);
  assert.equal(q.amount, null); assert.equal(q.confident, false);
});
test('providers by sender or by words', () => {
  assert.equal(providerOf('Fawry', 'تم شحن رصيد الماكينة'), 'fawry');
  assert.equal(providerOf('', 'تحويل انستا باي'), 'instapay');
  assert.equal(providerOf('Bank', 'we have credited your account'), 'bank');
  assert.equal(normalise('١٢٣٫٥٠ ج.م'), '123.50 ج.م');
});
test('what a forwarder app sends', () => {
  const a = readForward({ from: 'VF-Cash', text: 'تم استلام 50 جنيه', sentStamp: 1762700000000, receivedStamp: 1762700001000, sim: 'sim1' });
  assert.equal(a!.sender, 'VF-Cash'); assert.equal(a!.sim, 'sim1'); assert.equal(a!.at!.getTime(), 1762700001000);
  const b = readForward('{"sender":"Orange","message":"تم استلام 10 جنيه","timestamp":"1762700000"}', 'application/json');
  assert.equal(b!.sender, 'Orange'); assert.equal(b!.at!.getTime(), 1762700000000);
  const c = readForward('تم استلام 75 جنيه من 01011112222', 'text/plain');
  assert.equal(c!.text, 'تم استلام 75 جنيه من 01011112222');
  const d = readForward('from=WE&text=%D8%AA%D9%85', 'application/x-www-form-urlencoded');
  assert.equal(d!.sender, 'WE');
  assert.equal(readForward({ title: 'x' }), null);
});
