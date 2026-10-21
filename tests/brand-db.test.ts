/**
 * The platform's own logo, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: with no logo every address still answers (the built-in icon), a logo set by the operator is
 * what the brand door and the favicon serve, a store's own logo is untouched by it, and taking it away
 * brings the built-in icon back without a broken image anywhere.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.MEDIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-brand-'));

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const brand = url ? require('../src/modules/platform/brand') as typeof import('../src/modules/platform/brand') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const actor = { type: 'platform' as const, id: null, label: 'test' };

let app: any;
before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const Fastify = require('fastify');
  app = Fastify();
  await app.register(brand!.publicBrandRoutes);
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); fs.rmSync(process.env.MEDIA_DIR!, { recursive: true, force: true }); });

async function png(color: string): Promise<Buffer> {
  const sharp = require('sharp');
  return sharp({ create: { width: 600, height: 600, channels: 3, background: color } }).png().toBuffer();
}

test('no logo yet: the brand door names the product and every icon address falls back to the built-in one', { skip }, async () => {
  const b = await (await app.inject({ url: '/api/v1/brand' })).json();
  assert.equal(b.name, 'UPLINKO Retail OS');
  assert.equal(b.logo_url, null);
  assert.equal(b.icon_url, '/icons/icon.svg');
  const icon = await app.inject({ url: '/brand/icon/sm.webp' });
  assert.equal(icon.statusCode, 302);
  assert.equal(icon.headers.location, '/icons/icon.svg');
  const man = await (await app.inject({ url: '/app.webmanifest' })).json();
  assert.equal(man.name, 'UPLINKO Retail OS');
  assert.equal(man.icons[0].src, '/icons/icon.svg');
});

test('a logo set by the operator is what the brand door, the favicon and the app manifest serve', { skip }, async () => {
  const id = await brand!.setPlatformLogo(await png('#1d4ed8'), 'image/png', actor, 'retail-os.png');
  const m = await db!.pone<any>(`SELECT tenant_id, kind, status, is_public FROM media_assets WHERE id=$1`, [id]);
  assert.deepEqual(m, { tenant_id: null, kind: 'logo', status: 'active', is_public: true }, 'a platform-global, public, active logo');

  const b = await (await app.inject({ url: '/api/v1/brand' })).json();
  assert.equal(b.logo_url, `/media/${id}/md.webp`);
  assert.equal(b.icon_url, '/brand/icon/sm.webp');
  for (const v of ['sm', 'md']) {
    const r = await app.inject({ url: `/brand/icon/${v}.webp` });
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['content-type'], 'image/webp');
    assert.ok(r.rawPayload.length > 100);
  }
  assert.equal((await app.inject({ url: '/brand/icon/lg.webp' })).statusCode, 404, 'only the two sizes it makes');
  const man = await (await app.inject({ url: '/app.webmanifest' })).json();
  assert.deepEqual(man.icons.map((i: any) => i.src), ['/brand/icon/sm.webp', '/brand/icon/md.webp']);

  const audit = await db!.pone<any>(`SELECT action, target_id FROM platform_audit_log ORDER BY id DESC LIMIT 1`);
  assert.deepEqual(audit, { action: 'platform.logo_set', target_id: id }, 'and the change is on the platform log');
});

test('replacing it moves the brand to the new one; removing it brings the built-in icon back', { skip }, async () => {
  const second = await brand!.setPlatformLogo(await png('#16a34a'), 'image/png', actor);
  assert.equal((await (await app.inject({ url: '/api/v1/brand' })).json()).logo_url, `/media/${second}/md.webp`);
  await brand!.clearPlatformLogo(actor);
  const b = await (await app.inject({ url: '/api/v1/brand' })).json();
  assert.equal(b.logo_url, null);
  assert.equal((await app.inject({ url: '/brand/icon/md.webp' })).statusCode, 302);
  assert.equal((await db!.pone<any>(`SELECT action FROM platform_audit_log ORDER BY id DESC LIMIT 1`))!.action, 'platform.logo_removed');
});

test('a file that is not an image is refused and changes nothing', { skip }, async () => {
  await assert.rejects(() => brand!.setPlatformLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', actor));
  await assert.rejects(() => brand!.setPlatformLogo(Buffer.from('not a png at all'), 'image/png', actor));
  assert.equal((await (await app.inject({ url: '/api/v1/brand' })).json()).logo_url, null);
});
