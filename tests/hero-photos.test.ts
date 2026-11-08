/**
 * «صورة احترافية»: every trade's decor has its two wide photos and its login photo, each file really shipped and light enough,
 * every one with the Unsplash id it came from; the store saves only the three ways a first screen may open.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DECOR_KEYS } from '../src/catalog/themes';

const SRC = fs.readFileSync(path.join(process.cwd(), 'web/src/ui/decor/photos.ts'), 'utf8');
const DIR = path.join(process.cwd(), 'web/src/ui/decor/photos');

test('every decor has two wide photos and one for the login, and every file is there', () => {
  for (const k of DECOR_KEYS) {
    const m = new RegExp(`^\\s+${k}: \\{ wide: \\[w\\('([\\w-]+)', '([\\w-]+)'[^)]*\\), w\\('([\\w-]+)', '([\\w-]+)'[^)]*\\)\\], login: l\\('([\\w-]+)', '([\\w-]+)'`, 'm').exec(SRC);
    assert.ok(m, `${k} has its photos`);
    for (const name of [m![1], m![3], m![5]]) {
      const f = path.join(DIR, `${name}.webp`);
      assert.ok(fs.existsSync(f), `${name}.webp is shipped`);
      assert.ok(fs.statSync(f).size < 400 * 1024, `${name}.webp stays light (${fs.statSync(f).size} B)`);
    }
    for (const id of [m![2], m![4], m![6]]) assert.match(id, /^\d{10,13}-[0-9a-f]{12}$/, `${k}: the photo's Unsplash id is kept`);
  }
});

test('nothing in the folder that the table does not use', () => {
  const used = new Set([...SRC.matchAll(/[wl]\('([\w-]+)'/g)].map((x) => `${x[1]}.webp`));
  for (const f of fs.readdirSync(DIR)) assert.ok(used.has(f), `${f} is used`);
});
