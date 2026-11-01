/**
 * The bytes a thermal receipt printer understands (ESC/POS), kept free of the browser and of Vue so they can be tested
 * on their own. A receipt is drawn on a canvas by the browser (so Arabic is right on every printer) and sent as raster
 * strips; the cut and the cash-drawer pulse are single short commands.
 */
export const INIT = [0x1b, 0x40];
/** Feed four lines, then (optionally) a partial cut. */
export const FEED_CUT = (cut: boolean): number[] => [0x1b, 0x64, 4, ...(cut ? [0x1d, 0x56, 0x42, 0x00] : [])];
/** «ESC p pin on off»: pin 2 is drawer connector pin 2 (m=0), pin 5 is m=1; 50 ms on, 500 ms off. */
export const KICK = (pin: 2 | 5): number[] => [0x1b, 0x70, pin === 5 ? 1 : 0, 25, 250];
/** A canvas, or anything that can hand over its pixels the way a canvas does (so the packing can be tested without a browser). */
export type PixelSource = { width: number; height: number; getContext: (kind: '2d') => { getImageData: (x: number, y: number, w: number, h: number) => { data: ArrayLike<number> } } | null };

/**
 * A drawn receipt as printer dots, `GS v 0` strips of at most 255 rows each (a printer's buffer is small). Transparent pixels
 * print as paper, and anything darker than the threshold prints as ink.
 */
export function raster(canvas: PixelSource, threshold = 150): Uint8Array {
  const w = canvas.width, h = canvas.height; const px = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const bw = Math.ceil(w / 8); const strips = Math.ceil(h / 255);
  // sized up front: a long invoice is a hundred thousand bytes, far too many to hand to push(...) in one go
  const out = new Uint8Array(strips * 8 + bw * h); let n = 0;
  for (let y0 = 0; y0 < h; y0 += 255) {
    const rows = Math.min(255, h - y0);
    out.set([0x1d, 0x76, 0x30, 0x00, bw & 255, bw >> 8, rows & 255, rows >> 8], n); n += 8;
    for (let y = y0; y < y0 + rows; y++) {
      for (let bx = 0; bx < bw; bx++) {
        let b = 0;
        for (let k = 0; k < 8; k++) {
          const x = bx * 8 + k; if (x >= w) continue;
          const i = (y * w + x) * 4; const a = px[i + 3];
          const lum = a < 128 ? 255 : 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          if (lum < threshold) b |= 0x80 >> k;
        }
        out[n++] = b;
      }
    }
  }
  return out;
}
/** Glue pieces of a print job together without ever spreading a big array into a call. */
export function concat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let n = 0;
  for (const p of parts) { out.set(p as ArrayLike<number> & Iterable<number>, n); n += p.length; }
  return out;
}
