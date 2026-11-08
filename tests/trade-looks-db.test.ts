/**
 * Every store in its own trade's look (Ibrahim, 2026-11-08: «فعّل الأشكال والهوية لكل نظام»), against a real PostgreSQL
 * (TEST_DATABASE_URL, wiped here).
 *
 * Claims: a new store opens in «شكل نشاطك» in its trade's colour and side (a roastery brown and light, a gym orange and dark), unless
 * another look is asked for; migration 040 moves only the stores still on «احترافي»: one that kept «احترافي»'s gold takes its trade's
 * colour and side, one with a colour of its own keeps it, one on another look is not touched, and a till that followed its look keeps
 * the grid it had.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const actor = { type: 'platform' as const, id: null, label: 'test' };
const make = (template: string, slug: string, look?: any) => plat!.createStore({ template, name: `محل ${slug}`, slug, look, owner: { name: 'المالك', username: 'owner' } as any, branch: { name: 'الرئيسي' } }, actor);
const branding = async (id: string) => (await db!.pone<any>(`SELECT branding, settings FROM tenants WHERE id=$1`, [id]))!;

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});
after(async () => { if (db) await db.pool.end(); });

test('a new store opens in its own trade\'s look, colour and side', { skip }, async () => {
  const roastery = (await branding((await make('ROASTERY', 'look-roast')).tenant.id)).branding;
  assert.deepEqual([roastery.look, roastery.brand, roastery.mode], ['nashat', '#8B4513', 'light']);
  const gym = (await branding((await make('SPORTS_CLUB', 'look-gym')).tenant.id)).branding;
  assert.deepEqual([gym.look, gym.brand, gym.mode], ['nashat', '#FF6A13', 'dark']);
  const asked = (await branding((await make('ROASTERY', 'look-pro', 'pro')).tenant.id)).branding;
  assert.equal(asked.look, 'pro', 'another look when it is asked for');
});

test('migration 040 moves only the stores still on «احترافي», and keeps a colour of their own and the till they had', { skip }, async () => {
  const gold = (await make('BAKERY', 'mig-gold')).tenant.id;
  const own = (await make('SWEETS', 'mig-own')).tenant.id;
  const other = (await make('SUPERMARKET', 'mig-other')).tenant.id;
  await db!.asPlatform(async (c) => {
    // as 037 left them: «احترافي» with its gold, «احترافي» with the owner's own colour, and a store on another look
    await c.query(`UPDATE tenants SET branding = branding || '{"look":"pro","brand":"#F2B233","mode":"light"}'::jsonb, settings = jsonb_set(settings, '{pos,layout}', '"auto"') WHERE id=$1`, [gold]);
    await c.query(`UPDATE tenants SET branding = branding || '{"look":"pro","brand":"#123456","mode":"dark"}'::jsonb WHERE id=$1`, [own]);
    await c.query(`UPDATE tenants SET branding = branding || '{"look":"wardiya","brand":"#F2B233","mode":"dark"}'::jsonb WHERE id=$1`, [other]);
  });
  // run again here the way the migrations run (with the rights to see every store)
  await db!.asPlatform((c) => c.query(fs.readFileSync(path.join(__dirname, '..', 'migrations', '040_trade_looks.sql'), 'utf8')));
  const g = await branding(gold), o = await branding(own), w = await branding(other);
  assert.deepEqual([g.branding.look, g.branding.brand, g.branding.mode], ['nashat', '#B45309', 'light'], 'the bakery takes its own colour');
  assert.equal(g.settings.pos.layout, 'grid', 'its till keeps the grid «احترافي» gave it');
  assert.deepEqual([o.branding.look, o.branding.brand, o.branding.mode], ['nashat', '#123456', 'dark'], 'a colour of its own stays');
  assert.deepEqual([w.branding.look, w.branding.brand], ['wardiya', '#F2B233'], 'another look is not touched');
});
