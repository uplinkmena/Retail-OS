/**
 * The server answers before its database is ready, and says how far it has got: the program's window shows it, and the API waits.
 * Here: the words read from Windows and from PostgreSQL's log, and the stage moving on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const { serviceState, postgresReason, startup, setStage, isReady, probeDatabase } = require('../src/platform/startup') as typeof import('../src/platform/startup');

test('the database service as sc query says it', () => {
  assert.equal(serviceState('SERVICE_NAME: UPLINKO-RetailOS-DB\r\n        TYPE               : 10  WIN32_OWN_PROCESS\r\n        STATE              : 1  STOPPED\r\n'), 'stopped');
  assert.equal(serviceState('        STATE              : 4  RUNNING\r\n'), 'running');
  assert.equal(serviceState('        STATE              : 2  START_PENDING\r\n'), 'starting');
  assert.equal(serviceState('[SC] EnumQueryServicesStatus:OpenService FAILED 1060:\r\n\r\nThe specified service does not exist as an installed service.'), 'missing');
});

test("why PostgreSQL would not start: its last FATAL or PANIC line, without the time stamp", () => {
  const log = [
    '2026-11-07 21:10:01.123 EET [4412] LOG:  database system was interrupted; last known up at 2026-11-07 20:55:12 EET',
    '2026-11-07 21:10:01.456 EET [4412] LOG:  database system was not properly shut down; automatic recovery in progress',
    '2026-11-07 21:10:02.001 EET [4412] FATAL:  could not open file "base/16384/2601": Permission denied',
    '',
  ].join('\r\n');
  assert.equal(postgresReason(log), 'FATAL:  could not open file "base/16384/2601": Permission denied');
  assert.equal(postgresReason('2026-11-07 21:10:01.123 EET [4412] LOG:  database system is ready to accept connections'), '', 'a healthy log has no reason');
  assert.ok(postgresReason(`2026-11-07 21:10:01.123 EET [1] PANIC:  ${'x'.repeat(500)}`).length <= 300, 'cut short');
});

test('the stage moves on, and only "ready" opens the door', () => {
  setStage('database', 'ECONNREFUSED');
  assert.equal(isReady(), false);
  assert.equal(startup.detail, 'ECONNREFUSED');
  const t = startup.since;
  setStage('database', 'ECONNREFUSED');
  assert.equal(startup.since, t, 'the same stage keeps its start time');
  setStage('ready');
  assert.equal(isReady(), true);
  assert.equal(startup.detail, '');
});

test('a database that takes the connection and then never answers fails the check in its time; startup is never held at «starting»', async () => {
  const net = require('node:net');
  const held: any[] = [];
  // takes every connection and says nothing: a hung PostgreSQL, or another program holding its port
  const silent = net.createServer((sock: any) => { held.push(sock); });
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
  const began = Date.now();
  try {
    await assert.rejects(probeDatabase(`postgres://u:p@127.0.0.1:${silent.address().port}/db`, 300));
    assert.ok(Date.now() - began < 3000, `gave up after its time, not ${Date.now() - began} ms`);
  } finally {
    for (const s of held) s.destroy();
    silent.close();
  }
});

test('a backup is named by the time on the shop\'s clock (Egypt), not UTC', () => {
  const { stamp } = require('../src/platform/backup') as typeof import('../src/platform/backup');
  assert.equal(stamp(new Date('2026-11-08T04:38:42Z')), '20261108-063842', 'winter: two hours ahead of UTC');
  assert.equal(stamp(new Date('2026-07-01T04:38:42Z')), '20260701-073842', 'summer time: three hours ahead');
  assert.equal(stamp(new Date('2026-11-08T23:05:00Z')), '20261109-010500', 'after midnight in Cairo, the next day');
});
