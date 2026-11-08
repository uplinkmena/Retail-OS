/**
 * The password rule (src/platform/http.ts). Ibrahim, 2026-11-08, on the first-run form: «عايز الرقم السري تبقى اسهل من كدا زي ما
 * العميل ما يحب، ارقام حروف الاتنين مع بعض، ميبقاش في شرط».
 *
 * Claims: the Windows program takes any password that is not empty, digits only, letters only or both, short or long; nothing over
 * 128 characters. (A server keeps eight characters: tests/auth tests cover it with EDITION unset.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.EDITION = 'desktop';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const { passwordSchema, PASSWORD_MIN } = require('../src/platform/http') as typeof import('../src/platform/http');

test('the Windows program takes any password the shop likes, only not an empty one', () => {
  assert.equal(PASSWORD_MIN, 1);
  for (const pw of ['1', '1234', 'abc', 'Aa1', 'محل', '0101111001', 'ASDFasdf123']) assert.equal(passwordSchema.safeParse(pw).success, true, `«${pw}» is taken`);
  assert.equal(passwordSchema.safeParse('').success, false, 'an empty password is not');
  assert.equal(passwordSchema.safeParse('x'.repeat(129)).success, false, 'nor one longer than 128');
});
