/** The two Windows settings the server puts right once on a desktop PC: exactly what it runs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// the settings module wants these before it loads; nothing here talks to a database
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const { careCommands, DB_SERVICE, windowsCare } = require('../src/platform/windows-care') as typeof import('../src/platform/windows-care');

test('the database service restarts by itself after 5, 15 and 60 seconds, the same as the server', () => {
  const [exe, args] = careCommands('D:\\UPLINKO\\Retail OS Data').restart;
  assert.equal(exe, 'sc.exe');
  // sc.exe wants each option and its value as two words: "reset= 3600"
  assert.deepEqual(args, ['failure', DB_SERVICE, 'reset=', '3600', 'actions=', 'restart/5000/restart/15000/restart/60000']);
  assert.equal(DB_SERVICE, 'UPLINKO-RetailOS-DB', 'the name install.ps1 registers');
});

test('Defender is told to leave only the database folder alone, quoted safely', () => {
  const [exe, args] = careCommands('D:\\UPLINKO\\Retail OS Data').defender;
  assert.equal(exe, 'powershell.exe');
  assert.equal(args.at(-1), "Add-MpPreference -ExclusionPath 'D:\\UPLINKO\\Retail OS Data\\pgdata' -ErrorAction Stop");
  const odd = careCommands("C:\\Ibrahim's\\Data").defender[1].at(-1);
  assert.equal(odd, "Add-MpPreference -ExclusionPath 'C:\\Ibrahim''s\\Data\\pgdata' -ErrorAction Stop", 'a quote in the path cannot end the string');
});

test('anywhere but the Windows program it does nothing at all', async () => {
  let said = 0;
  await windowsCare({ info: () => { said++; } });
  assert.equal(said, 0);
});
