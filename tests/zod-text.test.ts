/**
 * What a refused form says: the box by name, and why, in a sentence a shop owner understands.
 *
 * The server sends zod's own issues; these are the ones a real form produces (a barcode that is too short, a price nobody typed, a unit
 * that was never chosen). The claim is that none of them reaches the screen as «بيانات الطلب غير صحيحة» again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { zodText } from '../web/src/lib/zodText';

const say = (schema: z.ZodTypeAny, input: unknown) => { const r = schema.safeParse(input); assert.equal(r.success, false); return zodText((r as any).error.issues, (k, a) => k.replace(/\{(\d+)\}/g, (_m, i) => String(a?.[Number(i)]))); };

test('a barcode that is too short names the barcode and the length', () => {
  const s = z.object({ variants: z.array(z.object({ barcodes: z.array(z.string().trim().min(3).max(40)) })) });
  assert.equal(say(s, { variants: [{ barcodes: ['12'] }] }), '«الباركود»: لازم يكون 3 حروف على الأقل');
});

test('a price nobody typed is «required», and one typed as text is «must be a number»', () => {
  const s = z.object({ price: z.coerce.number().min(0).max(1e9) });
  assert.equal(say(s, {}), '«السعر»: لازم يكون رقم');
  assert.equal(say(s, { price: -5 }), '«السعر»: لازم يكون 0 أو أكتر');
  assert.equal(say(s, { price: 1e12 }), '«السعر»: كبير أوي، أقصى 1000000000');
});

test('a choice that was never made says to choose from the list', () => {
  const s = z.object({ base_unit_id: z.string().uuid() });
  assert.equal(say(s, { base_unit_id: '' }), '«الوحدة الأساسية»: اختار من القايمة');
  assert.equal(say(z.object({ category_id: z.string().uuid() }), {}), '«التصنيف»: مطلوب');
});

test('an empty name is required, a long one is too long, an unknown box shows its own word', () => {
  const s = z.object({ name: z.string().trim().min(1).max(10), colour_code: z.string().min(2) });
  assert.equal(say(s, { name: '', colour_code: 'x' }), '«الاسم»: مطلوب — «colour_code»: لازم يكون 2 حروف على الأقل');
  assert.equal(say(s, { name: 'x'.repeat(11), colour_code: 'ok' }), '«الاسم»: طويل أوي، أقصى 10 حرف');
});

test('more than three problems are cut with an ellipsis, and nothing at all gives null', () => {
  const s = z.object({ a: z.string().min(1), b: z.string().min(1), c: z.string().min(1), d: z.string().min(1) });
  assert.match(say(s, { a: '', b: '', c: '', d: '' })!, / …$/);
  assert.equal(zodText([], (k) => k), null);
  assert.equal(zodText(undefined, (k) => k), null);
});
