/**
 * «ابعت تقرير للدعم»: what a log line becomes before it leaves the shop, and who may ask for the report.
 *
 * The report is read by somebody who is not the shop's owner, so the claims are about what it must NOT carry: ordinary request
 * chatter, a customer's phone number, an email address. And that the log lines which say what went wrong still arrive.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const { logLine } = require('../src/modules/platform/support-report') as typeof import('../src/modules/platform/support-report');

const pino = (o: any) => JSON.stringify({ time: Date.UTC(2026, 10, 1, 12, 30, 0), pid: 1, hostname: 'x', ...o });

test('ordinary request chatter stays out of the report', () => {
  assert.equal(logLine(pino({ level: 30, msg: 'request completed', req: { url: '/api/v1/customers?phone=01012345678' } })), null);
  assert.equal(logLine(''), null);
  assert.equal(logLine('   '), null);
});

test('the lines that say how the program started are kept', () => {
  const l = logLine(pino({ level: 30, msg: 'migrations applied', ran: ['039_tailor_press.sql'] }));
  assert.match(l!, /^2026-11-01T12:30:00.000Z INFO migrations applied/);
});

test('a warning and an error keep their time, level and message, and an error keeps the top of its stack', () => {
  const w = logLine(pino({ level: 40, msg: 'redis is slow' }));
  assert.match(w!, /^2026-11-01T12:30:00.000Z WARN redis is slow$/);
  const e = logLine(pino({ level: 50, msg: 'request failed', err: { type: 'Error', message: 'relation "x" does not exist', stack: 'Error: relation\n    at a (a.js:1)\n    at b (b.js:2)' } }));
  assert.match(e!, /ERROR request failed \| Error relation "x" does not exist/);
  assert.match(e!, /at a \(a\.js:1\)/);
});

test('a phone number and an email address are masked, wherever they turn up', () => {
  const e = logLine(pino({ level: 50, msg: 'send failed', err: { type: 'Error', message: 'could not send to +201012345678 / owner@shop.example' } }))!;
  assert.doesNotMatch(e, /01012345678/);
  assert.doesNotMatch(e, /owner@shop/);
  assert.match(e, /\[number\]/);
  assert.match(e, /\[email\]/);
  const plain = logLine('2026-11-01 12:30 customer 0101 234 5678 asked')!;
  assert.doesNotMatch(plain, /5678/);
  assert.match(plain, /^2026-11-01 12:30 customer /, 'a date is not a phone number: the time of a plain line survives');
});

test('a line that is not JSON passes through, shortened', () => {
  assert.equal(logLine('Service started successfully'), 'Service started successfully');
  assert.equal(logLine('x'.repeat(900))!.length, 400);
});
