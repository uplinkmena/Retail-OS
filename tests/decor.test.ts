/**
 * «شكل نشاطك» (web/src/ui/decor, src/catalog/themes.ts DECORS).
 *
 * Claims: the server and the page list the same decors for the same trades; every business template has a decor of its own
 * trade (only the general shop and «مخصص» get the plain shop); every drawing a decor names exists; every decor reads at WCAG AA
 * in light and in dark (inks, the store colour as text and on a button, the sidebar, the status colours); its stylesheet carries
 * the tokens, the drawings and the band for both sides; the till of «شكل نشاطك» is the one the business starts with.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECORS as SERVER_DECORS, DECOR_KEYS, LOOK_KEYS, decorFor as serverDecorFor } from '../src/catalog/themes';
import { TEMPLATES, customerLook } from '../src/catalog/templates';
import { DECOR_LIST, DECORS, decorFor } from '../web/src/ui/decor/decors';
import { ICONS } from '../web/src/ui/decor/icons';
import { artFloor, contrast, decorCss, doodle, inkOn, tokens } from '../web/src/ui/decor/paint';
import fs from 'node:fs';
import path from 'node:path';

// the till's rules live beside the database code, which wants these before it loads
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
const { posLayout, LAYOUT_BY_LOOK } = require('../src/modules/pos/service') as typeof import('../src/modules/pos/service');

test('the server and the page list the same decors for the same trades', () => {
  assert.deepEqual(DECOR_LIST.map((d) => [d.key, [...d.templates].sort()]), SERVER_DECORS.map((d) => [d.key, [...d.templates].sort()]));
  assert.ok(LOOK_KEYS.includes('nashat'), '«شكل نشاطك» is a look the settings accept');
});

test('every business template has a decor of its own trade; only the general shop and «مخصص» get the plain shop', () => {
  for (const t of TEMPLATES) {
    const k = serverDecorFor(t.code);
    assert.equal(decorFor(t.code), k, `${t.code}: the page and the server agree`);
    if (['GENERAL_RETAIL', 'CUSTOM'].includes(t.code)) assert.equal(k, 'shop');
    else assert.notEqual(k, 'shop', `${t.code} has a decor of its own`);
  }
  assert.equal(decorFor('FASHION'), 'boutique');
  assert.equal(decorFor('SPORTS_CLUB'), 'gym');
  assert.equal(decorFor('FASHION', 'gym'), 'gym', 'a store may choose another decor');
  assert.equal(decorFor('FASHION', 'nonsense'), 'boutique', 'an unknown choice falls back to its own trade');
  assert.equal(new Set(DECOR_KEYS).size, DECOR_KEYS.length);
});

test('every drawing a decor names exists, with no colour of its own', () => {
  for (const d of DECOR_LIST) {
    for (const n of [...d.motifs, ...d.hero]) {
      assert.ok(ICONS[n], `${d.key}: «${n}» is drawn`);
      assert.doesNotMatch(ICONS[n], /(fill|stroke)="(?!currentColor|none)/, `${d.key}: «${n}» takes the decor's colour`);
    }
    assert.ok(d.motifs.length >= 8, `${d.key}: enough things to fill a floor`);
  }
});

test('every decor reads at WCAG AA, light and dark', () => {
  const need: [string, string, number][] = [
    ['--ink', '--tile', 7], ['--ink-2', '--tile', 4.5], ['--ink-3', '--tile', 4.5], ['--ink-2', '--ground', 4.5], ['--ink-3', '--ground', 4.5],
    ['--brand-text', '--tile', 4.5], ['--side-ink', '--side-bg', 7], ['--side-ink-2', '--side-bg', 4.5], ['--side-ink-3', '--side-bg', 4.5],
    ['--side-on-ink', '--side-on', 4.5], ['--ok', '--tile', 4.5], ['--warn', '--tile', 4.5], ['--bad', '--tile', 4.5],
    ['--ok', '--ok-soft', 4.5], ['--warn', '--warn-soft', 4.5], ['--bad', '--bad-soft', 4.5],
  ];
  for (const d of DECOR_LIST) {
    for (const mode of ['light', 'dark'] as const) {
      const t = tokens(d, mode);
      for (const [a, b, min] of need) assert.ok(contrast(t[a], t[b]) >= min, `${d.key} ${mode}: ${a} on ${b} is ${contrast(t[a], t[b]).toFixed(2)}, wants ${min}`);
    }
    assert.ok(contrast(inkOn(d.brand), d.brand) >= 4.5, `${d.key}: the text on its buttons`);
  }
});

test('a decor stylesheet carries the shape, the tokens, the drawings and the band, for both sides', () => {
  const css = decorCss('boutique');
  for (const want of ['[data-decor="boutique"]', '--display:"El Messiri"', '--r-3:14px', '[data-theme="light"]', '[data-theme="dark"]', '--decor-doodle:url("data:image/svg+xml', '--decor-band:', '--side-bg:#161211', 'color-mix(in oklab,var(--brand)'])
    assert.ok(css.includes(want), want);
  assert.ok(css.length < 60000, `small enough to write on every switch (${css.length})`);
  // the same floor on every PC: the drawing is the same each time
  assert.equal(doodle(DECORS.gym, '#FF6A13', 0.07), doodle(DECORS.gym, '#FF6A13', 0.07));
  assert.notEqual(doodle(DECORS.gym, '#FF6A13', 0.07), doodle(DECORS.boutique, '#FF6A13', 0.07));
});

test('the till of «شكل نشاطك» is the one the business starts with; a register or the store setting still wins', () => {
  const nashat = { look: 'nashat' };
  for (const t of TEMPLATES) assert.equal(posLayout(nashat, {}, null, t.code), LAYOUT_BY_LOOK[t.look], t.code);
  assert.equal(posLayout(nashat, {}, null, 'SUPERMARKET'), 'scan');
  assert.equal(posLayout(nashat, {}, null, 'FASHION'), 'grid');
  assert.equal(posLayout(nashat, {}, { layout: 'touch' }, 'FASHION'), 'touch');
  assert.equal(posLayout(nashat, { pos: { layout: 'scan' } }, null, 'FASHION'), 'scan');
  assert.equal(posLayout({ look: 'souq' }, {}, null, 'FASHION'), 'touch', 'any other look keeps its own till');
});

test("a customer's page keeps the look the business starts with: «شكل نشاطك» is the store's own screens", () => {
  assert.equal(customerLook('nashat', 'FASHION'), 'raff');
  assert.equal(customerLook('nashat', 'SUPERMARKET'), 'wardiya');
  assert.equal(customerLook('nashat', 'NOPE'), 'pro');
  assert.equal(customerLook('ballour', 'FASHION'), 'ballour');
  assert.equal(customerLook(null, 'FASHION'), null);
});

/** a decor's goods pictures (web/src/ui/decor/art/<decor>.ts, made by web/scripts/decor-art.py) */
const artOf = (key: string) => (require(path.join(__dirname, '..', 'web', 'src', 'ui', 'decor', 'art', `${key}.ts`)).default) as import('../web/src/ui/decor/art-types').ArtSet;

test('every decor has its goods pictures: the floor and the picture name only pictures it carries, each with its ids its own', () => {
  for (const d of DECOR_LIST) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'web', 'src', 'ui', 'decor', 'art', `${d.key}.ts`)), `${d.key} has a file of goods`);
    const a = artOf(d.key);
    assert.ok(a.floor.length >= 6, `${d.key}: enough goods to spread`);
    for (const k of [...a.floor, a.hero.main, a.hero.two, a.hero.three, ...a.hero.scatter]) assert.ok(a.items[k], `${d.key}: «${k}» is drawn`);
    for (const [k, svg] of Object.entries(a.items)) {
      for (const id of svg.match(/\sid="([^"]+)"/g) || []) assert.ok(id.includes(`"${k}-`), `${d.key}/${k}: ${id} is prefixed with its picture's name`);
      assert.doesNotMatch(svg, /<script|on[a-z]+=|javascript:/i, `${d.key}/${k}: a picture and nothing else`);
    }
  }
  const roastery = artOf('roastery');
  for (const k of ['seeds-black', 'seeds-white', 'peanut-pair', 'almond', 'cashew', 'pistachio', 'hazelnut', 'coffee-beans']) assert.ok(roastery.floor.includes(k), `the roastery's floor has ${k}`);
  assert.equal(roastery.hero.main, 'paper-cone', 'the roastery\'s picture is a paper cone of seeds');
});

test('the floor of goods is one tile that repeats: every good once in its defs, placed and turned, softened, for both sides', () => {
  const d = DECORS.roastery; const a = artOf('roastery');
  for (const dark of [false, true]) {
    const css = artFloor(d, a, dark);
    assert.match(css, /^url\("data:image\/svg\+xml;charset=utf-8,.+"\) 0 0\/480px 480px repeat$/);
    const svg = decodeURIComponent(css.slice(css.indexOf(',') + 1, css.lastIndexOf('")')));
    for (const k of new Set(a.floor)) assert.ok((svg.match(new RegExp(`<symbol id="g-${k}"`, 'g')) || []).length <= 1, `${k} defined once at most`);
    assert.equal((svg.match(/<use /g) || []).length, 14, 'fourteen goods on the tile, two spots left empty');
    for (const id of svg.match(/href="#g-[^"]+"/g) || []) assert.ok(svg.includes(`<symbol id="${id.slice(7, -1)}"`), `${id} is defined`);
    assert.match(svg, new RegExp(`opacity="${dark ? '0.16' : '0.26'}"`), 'see-through, so the work stays easy to read');
  }
  assert.equal(artFloor(d, a, false), artFloor(d, a, false), 'every PC draws the same floor');
  // the stylesheet uses the goods once they are here, and nothing (not the line drawings) while they are on their way
  assert.match(decorCss('roastery', a), /--decor-doodle:url\("data:image\/svg\+xml;charset=utf-8,[^"]*"\) 0 0\/480px 480px repeat/);
  assert.match(decorCss('roastery', null, true), /--decor-doodle:linear-gradient\(transparent,transparent\)/);
});

test('the server and the page start each trade in the same colour and on the same side', () => {
  for (const d of DECOR_LIST) {
    const s = SERVER_DECORS.find((x) => x.key === d.key)!;
    assert.equal(s.brand.toUpperCase(), d.brand.toUpperCase(), `${d.key}: colour`);
    assert.equal(s.mode, d.mode, `${d.key}: side`);
  }
});
