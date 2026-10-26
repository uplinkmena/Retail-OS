/** Each business speaks its own words: a nursery never says «المحل» to a parent. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillWords, wordsFor } from '../src/catalog/words';

test('a nursery says «الحضانة» and «ولي الأمر»; a hall «القاعة»; a club «العضو»; anything else the shop words', () => {
  assert.equal(fillWords('الحساب ده موقوف — كلّم {place}', 'NURSERY'), 'الحساب ده موقوف — كلّم الحضانة');
  assert.equal(fillWords('ملاحظة {to_customer}', 'NURSERY'), 'ملاحظة لولي الأمر');
  assert.equal(fillWords('جهّز {your_place}', 'EVENTS_HALL'), 'جهّز قاعتك');
  assert.equal(fillWords('{customer} يحجز بنفسه', 'SPORTS_CLUB'), 'العضو يحجز بنفسه');
  assert.equal(fillWords('كلّم {place}', 'SUPERMARKET'), 'كلّم المحل');
  assert.equal(fillWords('call {place}', 'NURSERY', 'en'), 'call the nursery');
  assert.equal(fillWords('بدون كلمات {0}', 'NURSERY'), 'بدون كلمات {0}', 'positional parameters are left alone');
  for (const tpl of ['NURSERY', 'EVENTS_HALL', 'SPORTS_CLUB', 'RESTAURANT', 'SALON', 'BARBER', 'ROASTERY', 'COMPUTER_SERVICE', 'RENTAL', 'CUSTOM', null]) {
    const w = wordsFor(tpl);
    for (const k of ['place', 'a_place', 'your_place', 'to_place', 'customer', 'customers', 'to_customer'] as const) { assert.ok(w.ar[k] && w.en[k], `${tpl} ${k}`); }
  }
});
