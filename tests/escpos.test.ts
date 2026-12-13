/** The bytes a thermal printer is sent: the receipt as raster strips, the cut, and the cash-drawer pulse. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INIT, FEED_CUT, KICK, raster, rasterColumns, concat, packBits, type PixelSource } from '../web/src/app/escpos';

/** A canvas stand-in: width × height pixels, black where `ink(x, y)` says so, transparent elsewhere (paper). */
const paper = (w: number, h: number, ink: (x: number, y: number) => boolean): PixelSource => ({
  width: w, height: h,
  getContext: () => ({ getImageData: () => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (ink(x, y)) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 255; } } return { data: d }; } }),
});

test('a receipt becomes one GS v 0 strip with the right width and height, and ink is a set bit', () => {
  const out = raster(paper(16, 3, (x, y) => x === 0 && y === 1));
  assert.deepEqual([...out.slice(0, 8)], [0x1d, 0x76, 0x30, 0x00, 2, 0, 3, 0], 'header: 16 px = 2 bytes wide, 3 rows');
  assert.equal(out.length, 8 + 2 * 3);
  assert.deepEqual([...out.slice(8)], [0, 0, 0x80, 0, 0, 0], 'the pixel at x=0 of row 1 is the top bit of its first byte');
});

test('a width that is not a multiple of 8 is padded with paper, and white or see-through pixels print nothing', () => {
  const out = raster(paper(10, 1, (x) => x === 9));
  assert.deepEqual([...out.slice(0, 8)], [0x1d, 0x76, 0x30, 0x00, 2, 0, 1, 0]);
  assert.deepEqual([...out.slice(8)], [0, 0x40], 'x=9 is bit 1 of the second byte');
  const white = raster({ width: 8, height: 1, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(8 * 4).fill(255) }) }) });
  assert.deepEqual([...white.slice(8)], [0], 'opaque white is paper');
});

test('a long receipt is cut into strips of at most 255 rows, and is far too long to spread into a call', () => {
  const w = 576, h = 1400; const out = raster(paper(w, h, (x, y) => (x + y) % 7 === 0));
  const bw = w / 8; let pos = 0; let rows = 0; let strips = 0;
  while (pos < out.length) {
    assert.deepEqual([...out.slice(pos, pos + 4)], [0x1d, 0x76, 0x30, 0x00]);
    assert.equal(out[pos + 4] + (out[pos + 5] << 8), bw);
    const r = out[pos + 6] + (out[pos + 7] << 8); assert.ok(r >= 1 && r <= 255, 'a strip never exceeds 255 rows');
    rows += r; strips++; pos += 8 + bw * r;
  }
  assert.equal(rows, h); assert.equal(strips, Math.ceil(h / 255));
  assert.ok(out.length > 100000, 'about 100 KB: the size that used to overflow Array.push(...bytes)');
  assert.doesNotThrow(() => concat(INIT, out, FEED_CUT(true), out, FEED_CUT(true)), 'two copies of it still go together');
});

test('the cut feeds first and cuts partially; the drawer pulse is ESC p with the right pin', () => {
  assert.deepEqual(FEED_CUT(true), [0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0x00]);
  assert.deepEqual(FEED_CUT(false), [0x1b, 0x64, 4], 'no cutter: just feed');
  assert.deepEqual(KICK(2), [0x1b, 0x70, 0, 25, 250]);
  assert.deepEqual(KICK(5), [0x1b, 0x70, 1, 25, 250]);
  assert.deepEqual([...concat(INIT, KICK(2))], [0x1b, 0x40, 0x1b, 0x70, 0, 25, 250]);
});

test('a drawer whose pin is not known gets both pulses, and a stiff latch a longer push', () => {
  assert.deepEqual(KICK(0), [0x1b, 0x70, 0, 25, 250, 0x1b, 0x70, 1, 25, 250]);
  assert.deepEqual(KICK(5, true), [0x1b, 0x70, 1, 60, 250], '120 ms instead of 50');
});

test('the older printers get the same picture as ESC * bands 24 dots high, a column of three bytes at a time', () => {
  // 2 dots wide, 30 high: two bands; ink at (0,0), (1,9) and (0,24)
  const out = rasterColumns(paper(2, 30, (x, y) => (x === 0 && y === 0) || (x === 1 && y === 9) || (x === 0 && y === 24)));
  assert.deepEqual([...out.slice(0, 3)], [0x1b, 0x33, 24], 'line spacing = one band');
  const band = 5 + 2 * 3 + 1;
  assert.deepEqual([...out.slice(3, 8)], [0x1b, 0x2a, 33, 2, 0], 'band 1: 24-dot double density, 2 columns');
  assert.deepEqual([...out.slice(8, 14)], [0x80, 0, 0, 0, 0x40, 0], 'column 0: top dot; column 1: dot 9 = second byte, bit 1');
  assert.equal(out[14], 0x0a, 'the band is printed and the paper moves one band');
  assert.deepEqual([...out.slice(3 + band, 3 + band + 5)], [0x1b, 0x2a, 33, 2, 0], 'band 2');
  assert.deepEqual([...out.slice(3 + band + 5, 3 + band + 11)], [0x80, 0, 0, 0, 0, 0], 'row 24 is the top of band 2; rows past the picture are paper');
  assert.deepEqual([...out.slice(-2)], [0x1b, 0x32], 'the usual line spacing comes back');
  assert.equal(out.length, 3 + 2 * band + 2);
});

test('glued parts keep their order and nothing is lost', () => {
  assert.deepEqual([...concat([1, 2], new Uint8Array([3]), [], [4, 5])], [1, 2, 3, 4, 5]);
  assert.equal(concat().length, 0);
});

test('the picture for the Windows driver is the same dots as ESC/POS, with no commands: rows of ceil(w/8) bytes, 1 = black', () => {
  const src = paper(10, 3, (x, y) => (x === 0 && y === 0) || (x === 9 && y === 2));
  const p = packBits(src);
  assert.deepEqual([p.width, p.height], [10, 3]);
  assert.equal(p.bits.length, 2 * 3, '10 dots are 2 bytes a row');
  assert.deepEqual([...p.bits], [0x80, 0, 0, 0, 0, 0x40]);
  // exactly the rows the raster strip carries after its 8-byte header
  const r = raster(src);
  assert.deepEqual([...p.bits], [...r.slice(8)]);
});
