/** The Windows settings the server puts right once on a desktop PC: exactly what it runs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// the settings module wants these before it loads; nothing here talks to a database
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const { careSteps, withStartStop, DB_SERVICE, APP_SERVICE, windowsCare } = require('../src/platform/windows-care') as typeof import('../src/platform/windows-care');

const steps = careSteps('D:\\UPLINKO\\Retail OS Data', 'D:\\UPLINKO\\Retail OS');
const step = (label: string) => steps.find((s) => s[0] === label)!;

test('the database service restarts by itself after 5, 15 and 60 seconds, also after a clean stop with an error', () => {
  assert.deepEqual(step('db restarts').slice(1), ['sc.exe', ['failure', DB_SERVICE, 'reset=', '3600', 'actions=', 'restart/5000/restart/15000/restart/60000']]);
  assert.deepEqual(step('db failure flag').slice(1), ['sc.exe', ['failureflag', DB_SERVICE, '1']]);
  assert.deepEqual(step('app failure flag').slice(1), ['sc.exe', ['failureflag', APP_SERVICE, '1']]);
  assert.equal(DB_SERVICE, 'UPLINKO-RetailOS-DB', 'the name install.ps1 registers');
  assert.equal(APP_SERVICE, 'UPLINKO-RetailOS', 'the name in RetailOS.xml');
});

test('the server no longer waits on the database service to be started', () => {
  // sc.exe wants each option and its value as two words; "/" is "no dependencies"
  assert.deepEqual(step('app on its own').slice(1), ['sc.exe', ['config', APP_SERVICE, 'depend=', '/']]);
});

test('Defender leaves the program folder and the database folder alone, quoted safely', () => {
  const cmd = step('defender')[2].at(-1);
  assert.equal(cmd, "Add-MpPreference -ExclusionPath 'D:\\UPLINKO\\Retail OS','D:\\UPLINKO\\Retail OS Data\\pgdata' -ErrorAction Stop");
  const odd = careSteps("C:\\Ibrahim's\\Data", null).find((s) => s[0] === 'defender')![2].at(-1);
  assert.equal(odd, "Add-MpPreference -ExclusionPath 'C:\\Ibrahim''s\\Data\\pgdata' -ErrorAction Stop", 'a quote cannot end the string; no program folder known, only the data');
});

test('the people signed in at the PC may start and stop the services; rights are added once, before the audit part', () => {
  const plain = 'D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)S:(AU;FA;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;WD)';
  const next = withStartStop(plain)!;
  assert.equal(next, 'D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)(A;;RPWPCR;;;IU)S:(AU;FA;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;WD)');
  assert.equal(withStartStop(next), null, 'already there: nothing to change');
  assert.equal(withStartStop('D:(A;;CCLCSWLOCRRC;;;IU)'), 'D:(A;;CCLCSWLOCRRC;;;IU)(A;;RPWPCR;;;IU)', 'no audit part');
  assert.equal(withStartStop(''), null, 'nothing read: nothing written');
  assert.equal(withStartStop('[SC] OpenService FAILED 5:'), null);
});

test('anywhere but the Windows program it does nothing at all', async () => {
  let said = 0;
  await windowsCare({ info: () => { said++; } });
  assert.equal(said, 0);
});
