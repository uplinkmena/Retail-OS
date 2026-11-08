/**
 * The database closing a connection must not take the server down (found on a real Windows PC with 0.41.0: stopping the database
 * service crashed the server with «Unhandled 'error' event», 57P01, and only Windows' restart brought it back). Against a real
 * PostgreSQL (TEST_DATABASE_URL); only this test's own connections are closed.
 *
 * Claims: a connection the database closes while it waits in the pool, or while it is lent out between two queries, is written down
 * and dropped; this process keeps running; and the next query works on a new connection.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
after(async () => { if (db) await db.pool.end(); });

/** Closes one backend from another connection, the way PostgreSQL does when it stops (57P01). */
async function terminate(pid: number) {
  const { Client } = require('pg');
  const k = new Client({ connectionString: url });
  await k.connect();
  try { await k.query('SELECT pg_terminate_backend($1)', [pid]); } finally { await k.end(); }
}

test('a connection closed while it waits in the pool is dropped, and the next query works', { skip }, async () => {
  assert.equal((await db!.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  const c = await db!.pool.connect();
  const pid = (await c.query('SELECT pg_backend_pid() AS p')).rows[0].p;
  c.release();
  await terminate(pid);
  await sleep(300);
  const after = (await db!.pool.query('SELECT pg_backend_pid() AS p')).rows[0].p;
  assert.notEqual(after, pid, 'a new connection');
});

test('a connection closed while it is lent out, between two queries, fails only its own next query', { skip }, async () => {
  const c = await db!.pool.connect();
  const pid = (await c.query('SELECT pg_backend_pid() AS p')).rows[0].p;
  await terminate(pid);
  await sleep(300);
  await assert.rejects(c.query('SELECT 1'));
  c.release(true);
  assert.equal((await db!.pool.query('SELECT 1 AS one')).rows[0].one, 1, 'the pool carries on');
});
