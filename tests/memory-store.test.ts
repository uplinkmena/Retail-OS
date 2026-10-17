/**
 * The in-process stand-in for Redis that a copy on one shop's own PC runs with (REDIS_URL=memory):
 * the same answers to the few commands the system uses, so rate limits, the outbox lease and login codes
 * behave the same with no Redis server anywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.REDIS_URL = 'memory';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const r = require('../src/platform/redis') as typeof import('../src/platform/redis');
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

test('memory mode is chosen by REDIS_URL=memory and answers ping', async () => {
  assert.equal(r.inMemory, true);
  assert.equal(await r.redis.ping(), 'PONG');
});

test('hit() counts in a fixed window and opens again when it ends', async () => {
  for (let i = 0; i < 3; i++) assert.equal(await r.hit('rl:t:a', 3, 1), true);
  assert.equal(await r.hit('rl:t:a', 3, 1), false);
  await wait(1100);
  assert.equal(await r.hit('rl:t:a', 3, 1), true, 'a new window');
});

test('the window does not slide with every hit (expire NX)', async () => {
  await r.hit('rl:t:b', 10, 1);
  await wait(600);
  await r.hit('rl:t:b', 10, 1);
  await wait(500);
  // 1.1 s after the first hit the window has ended even though the last hit was 0.5 s ago
  assert.equal(await r.redis.get('rl:t:b'), null);
});

test('set NX is a lease: the second taker gets nothing until it expires or is released', async () => {
  assert.equal(await r.redis.set('lock', 'a', 'PX', 300, 'NX'), 'OK');
  assert.equal(await r.redis.set('lock', 'b', 'PX', 300, 'NX'), null);
  assert.equal(await r.redis.get('lock'), 'a');
  await wait(350);
  assert.equal(await r.redis.set('lock', 'b', 'PX', 300, 'NX'), 'OK');
  await r.redis.del('lock');
  assert.equal(await r.redis.get('lock'), null);
});

test('set with EX keeps a value for that long', async () => {
  await r.redis.set('pending', JSON.stringify({ phone: '+20100' }), 'EX', 1);
  assert.deepEqual(JSON.parse((await r.redis.get('pending'))!), { phone: '+20100' });
  await wait(1100);
  assert.equal(await r.redis.get('pending'), null);
});
