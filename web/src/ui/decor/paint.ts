import { DECORS, type Decor, type DecorKey, type FontKey, type Palette } from './decors';
import type { ArtSet } from './art-types';
import { ICONS } from './icons';

/**
 * Turns a decor (decors.ts) into what the page needs: every colour token for light and dark worked out from the few a designer
 * chose (mixed in OKLab, so a softer ink is the same ink, lighter), the drawings on the floor as one small repeating picture,
 * the band, the fonts. Written once per decor into <style id="ros-decor">; kept free of Vue so tests/decor.test.ts can check
 * every decor's contrast.
 */

/* ---------------------------------------------------------------- colour */

type RGB = [number, number, number];
const hex2rgb = (h: string): RGB => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgb2hex = (c: RGB) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const toLin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const fromLin = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function toOklab([r, g, b]: RGB): RGB {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: RGB): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [fromLin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), fromLin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), fromLin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
/** `pct` % of `a` into `b`, the way CSS color-mix(in oklab, a pct%, b) does it */
export function mix(a: string, pct: number, b: string): string {
  const A = toOklab(hex2rgb(a)), B = toOklab(hex2rgb(b)); const t = pct / 100;
  return rgb2hex(fromOklab([A[0] * t + B[0] * (1 - t), A[1] * t + B[1] * (1 - t), A[2] * t + B[2] * (1 - t)]));
}
const lum = (h: string) => { const [r, g, b] = hex2rgb(h).map(toLin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG contrast ratio of two colours */
export function contrast(a: string, b: string): number { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const alpha = (h: string, a: number) => h + Math.round(a * 255).toString(16).padStart(2, '0').toUpperCase();
/** black or white on a colour, whichever reads better (the same rule as theme.ts inkFor) */
export const inkOn = (h: string) => (contrast(h, '#15120A') >= contrast(h, '#FFFFFF') ? '#15120A' : '#FFFFFF');

/* ---------------------------------------------------------------- tokens */

const STATUS = {
  light: { ok: '#0B7A4A', warn: '#955200', bad: '#B42318' },
  dark: { ok: '#3CCB7F', warn: '#F2B544', bad: '#FF8577' },
};

/**
 * How much of the store colour goes into its text (the rest is ink): as much as reads at 4.5:1 on the cards, starting from the
 * decor's own choice. A deep plum on a dark card needs a lot of ink; a light gold on ivory needs a lot of ink too.
 */
export function brandTextPct(d: Decor, mode: 'light' | 'dark', brand = d.brand): number {
  const p = d[mode]; let pct = p.brandText ?? 78;
  while (pct > 20 && contrast(mix(brand, pct, p.ink), p.tile) < 4.6) pct -= 2;
  return pct;
}
const iconOnSide = (d: Decor, p: Palette) => contrast(d.brand, p.side) >= 3;

/** Every colour token of one decor on one side (light or dark), as hex, for the decor's own colour (decorCss keeps the brand live). */
export function tokens(d: Decor, mode: 'light' | 'dark'): Record<string, string> {
  const p: Palette = d[mode]; const dark = mode === 'dark'; const st = STATUS[mode];
  const brandText = mix(d.brand, brandTextPct(d, mode), p.ink);
  return {
    '--ground': p.ground, '--tile': p.tile, '--tile-2': mix(p.ink, dark ? 5 : 4, p.tile), '--tile-3': mix(p.ink, dark ? 10 : 9, p.tile),
    '--ink': p.ink, '--ink-2': mix(p.ink, 80, p.tile), '--ink-3': mix(p.ink, dark ? 62 : 64, p.tile), '--on-ink': p.tile, '--ink-hover': p.ink,
    '--line': mix(p.ink, dark ? 12 : 10, p.tile), '--line-strong': mix(p.ink, dark ? 22 : 20, p.tile),
    '--ok': st.ok, '--ok-soft': mix(st.ok, dark ? 16 : 9, p.tile), '--warn': st.warn, '--warn-soft': mix(st.warn, dark ? 16 : 10, p.tile),
    '--bad': st.bad, '--bad-soft': mix(st.bad, dark ? 16 : 9, p.tile),
    '--brand-text': brandText,
    '--top-bg': alpha(p.tile, 0.82),
    '--side-bg': p.side, '--side-ink': p.sideInk, '--side-ink-2': mix(p.sideInk, 80, p.side), '--side-ink-3': mix(p.sideInk, 64, p.side),
    '--side-hover': mix(p.sideInk, 7, p.side), '--side-on': mix(d.brand, 18, p.side), '--side-on-ink': p.sideInk,
    '--side-on-icon': iconOnSide(d, p) ? d.brand : mix(d.brand, 55, p.sideInk), '--side-line': mix(p.sideInk, 11, p.side), '--side-tile': mix(p.sideInk, 13, p.side),
    '--decor-accent': p.motif, '--hero-1': mix(d.brand, dark ? 22 : 14, p.tile), '--hero-2': mix(p.motif, dark ? 20 : 16, p.tile),
    '--hero-ink': p.ink, '--hero-brand': contrast(brandText, p.tile) >= 3 ? brandText : p.ink,
  };
}

/* ---------------------------------------------------------------- drawings */

/** a small steady sequence, so every PC draws the same floor */
function rand(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const seedOf = (k: string) => [...k].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
const svgUrl = (svg: string) => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;

/** One drawing, centred on (x, y), `size` px wide, turned `turn` degrees: the inner SVG of a 24x24 icon. */
export function placed(name: string, x: number, y: number, size: number, turn = 0): string {
  const k = size / 24;
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(0)}) scale(${k.toFixed(3)}) translate(-12 -12)">${ICONS[name] || ''}</g>`;
}

export const TILE = 288;
/**
 * The floor's repeating picture: the decor's things scattered over a 4x4 grid (a jitter inside each cell, so nothing crosses the
 * edge and the repeat never shows a seam), a few cells left empty to breathe; confetti or bubbles in between for the decors
 * that have them.
 */
export function doodle(d: Decor, color: string, strength: number, extra?: string): string {
  const r = rand(seedOf(d.key)); const cell = TILE / 4; let g = ''; let i = 0;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      if ((row * 4 + col) % 5 === 3) continue;
      const name = d.motifs[i++ % d.motifs.length]; const size = 24 + r() * 10;
      const x = col * cell + cell / 2 + (r() - 0.5) * (cell - size - 14); const y = row * cell + cell / 2 + (r() - 0.5) * (cell - size - 14);
      g += placed(name, x, y, size, (r() - 0.5) * 50);
    }
  }
  let bits = '';
  if (d.layer === 'confetti') {
    for (let k = 0; k < 14; k++) {
      const x = r() * TILE, y = r() * TILE, c = k % 3 === 0 ? d.brand : extra || color;
      bits += k % 2 ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.6 + r() * 1.6).toFixed(1)}" fill="${c}"/>` : `<path d="M${x.toFixed(1)} ${y.toFixed(1)}l4 1.5l-1.5 4z" fill="${c}"/>`;
    }
  }
  if (d.layer === 'petals') {
    for (let k = 0; k < 12; k++) {
      const x = r() * TILE, y = r() * TILE, a = Math.floor(r() * 180), c = k % 3 === 0 ? d.brand : extra || color;
      bits += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(2.2 + r() * 1.8).toFixed(1)}" ry="${(4.6 + r() * 2.6).toFixed(1)}" transform="rotate(${a} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${c}"/>`;
    }
  }
  if (d.layer === 'bubbles') {
    for (let k = 0; k < 9; k++) bits += `<circle cx="${(r() * TILE).toFixed(1)}" cy="${(r() * TILE).toFixed(1)}" r="${(3 + r() * 9).toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.2"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}"><g opacity="${strength}" fill="none" stroke="${color}" color="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${g}</g>${bits ? `<g opacity="${Math.min(1, strength * 2.4).toFixed(2)}">${bits}</g>` : ''}</svg>`;
  return svgUrl(svg);
}

export const ART_TILE = 480;
/**
 * The floor of goods: the decor's own goods (web/src/ui/decor/art) spread over a 4x4 grid, two cells left empty to breathe, each
 * good picked at random (never the same one twice side by side) and jittered inside its cell, so nothing crosses an edge, the repeat
 * never shows a seam and no row repeats the one above it; turned this way and that like goods poured on a counter. Softened (less
 * colour, see-through) so the work in front stays easy to read; a little stronger in light, where the floor is pale.
 */
export function artFloor(d: Decor, art: ArtSet, dark: boolean): string {
  const r = rand(seedOf(`${d.key}:goods`));
  const used = art.floor.filter((k) => art.items[k]);
  if (!used.length) return 'linear-gradient(transparent,transparent)';
  const n = 4, cell = ART_TILE / n;
  let uses = ''; let last = ''; const above: string[] = [];
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if ((row * n + col) % 7 === 5) { above[col] = ''; continue; }
      let name = used[Math.floor(r() * used.length)];
      for (let tries = 0; tries < 4 && (name === last || name === above[col]); tries++) name = used[Math.floor(r() * used.length)];
      last = name; above[col] = name;
      const size = 46 + r() * 26;
      const x = col * cell + (cell - size) / 2 + (r() - 0.5) * (cell - size - 6);
      const y = row * cell + (cell - size) / 2 + (r() - 0.5) * (cell - size - 6);
      const turn = (r() - 0.5) * 80;
      uses += `<use href="#g-${name}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" transform="rotate(${turn.toFixed(0)} ${(x + size / 2).toFixed(1)} ${(y + size / 2).toFixed(1)})"/>`;
    }
  }
  const defs = [...new Set(used)].map((k) => `<symbol id="g-${k}" viewBox="0 0 32 32">${art.items[k]}</symbol>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ART_TILE}" height="${ART_TILE}" viewBox="0 0 ${ART_TILE} ${ART_TILE}"><defs><filter id="soft" x="-5%" y="-5%" width="110%" height="110%"><feColorMatrix type="saturate" values="${dark ? 0.55 : 0.72}"/></filter>${defs}</defs><g opacity="${dark ? 0.16 : 0.26}" filter="url(#soft)">${uses}</g></svg>`;
  return `${svgUrl(svg)} 0 0/${ART_TILE}px ${ART_TILE}px repeat`;
}

/** what lies under the drawings: a grid, a blueprint's two grids, ruled paper or diagonal stripes */
function layer(d: Decor, p: Palette, dark: boolean): string | null {
  const c = alpha(p.motif, dark ? 0.07 : 0.05), c2 = alpha(p.motif, dark ? 0.12 : 0.09);
  switch (d.layer) {
    case 'grid': return `linear-gradient(${c} 1px,transparent 1px) 0 0/28px 28px,linear-gradient(90deg,${c} 1px,transparent 1px) 0 0/28px 28px`;
    case 'blueprint': return `linear-gradient(${c2} 1px,transparent 1px) 0 0/140px 140px,linear-gradient(90deg,${c2} 1px,transparent 1px) 0 0/140px 140px,linear-gradient(${c} 1px,transparent 1px) 0 0/28px 28px,linear-gradient(90deg,${c} 1px,transparent 1px) 0 0/28px 28px`;
    case 'lines': return `repeating-linear-gradient(180deg,transparent 0 31px,${c2} 31px 32px)`;
    case 'stripes': return `repeating-linear-gradient(120deg,${alpha(p.motif, dark ? 0.045 : 0.035)} 0 2px,transparent 2px 26px)`;
    // a butcher's white wall: subway tiles, every other row half a tile along
    case 'tiles': return `${svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32" viewBox="0 0 64 32"><g fill="none" stroke="${c2}" stroke-width="1"><path d="M0 .5H64M0 16.5H64M.5 0V16M32.5 0V16M16.5 16V32M48.5 16V32"/></g></svg>`)} 0 0/64px 32px`;
    // the grain of a sawn plank: long soft waves with a knot now and then
    case 'grain': return `${svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="96" viewBox="0 0 240 96"><g fill="none" stroke="${c2}" stroke-width="1.1" stroke-linecap="round"><path d="M0 12C40 6 80 18 120 12S200 6 240 12"/><path d="M0 30C50 24 70 40 120 34S190 22 240 30"/><path d="M0 50C30 46 60 56 96 52C120 49 128 40 150 44S210 56 240 50"/><path d="M0 72C60 66 90 80 140 74S200 66 240 72"/><path d="M0 88C40 84 100 92 150 88S210 84 240 88"/><ellipse cx="128" cy="44" rx="9" ry="4.5"/><ellipse cx="128" cy="44" rx="4" ry="2"/></g></svg>`)} 0 0/240px 96px`;
    // a chalkboard: the soft smudges a duster leaves
    case 'chalk': return `radial-gradient(ellipse 380px 120px at 18% 22%,${alpha(p.motif, dark ? 0.05 : 0.04)},transparent 70%),radial-gradient(ellipse 300px 90px at 78% 64%,${alpha(p.motif, dark ? 0.045 : 0.035)},transparent 70%),radial-gradient(ellipse 260px 70px at 40% 88%,${alpha(p.motif, dark ? 0.04 : 0.03)},transparent 70%)`;
    // a screen's scan lines over a fine grid
    case 'scan': return `repeating-linear-gradient(0deg,${alpha(p.motif, dark ? 0.05 : 0.035)} 0 1px,transparent 1px 4px),linear-gradient(90deg,${c} 1px,transparent 1px) 0 0/48px 48px`;
    default: return null;
  }
}

/** the signature band: a barber's pole, hazard tape, the four inks of a press, a tailor's tape, a gym's stripes, a gold hairline */
export function band(d: Decor, p: Palette): string {
  switch (d.band) {
    case 'pole': return `repeating-linear-gradient(-45deg,#C62828 0 8px,#FFFFFF 8px 16px,#1B2A6B 16px 24px,#FFFFFF 24px 32px)`;
    case 'hazard': return `repeating-linear-gradient(-45deg,#FACC15 0 10px,#111111 10px 20px)`;
    case 'cmyk': return `linear-gradient(90deg,#00A0E3 0 25%,#E6007E 25% 50%,#FFED00 50% 75%,#111111 75%)`;
    case 'tape': return `repeating-linear-gradient(90deg,#1A1A1A 0 1px,transparent 1px 8px),linear-gradient(#F2C230,#F2C230)`;
    case 'stripes': return `repeating-linear-gradient(-55deg,${d.brand} 0 9px,${p.side} 9px 15px)`;
    case 'gold': return `linear-gradient(90deg,transparent,${p.motif} 18%,${mix(p.motif, 60, '#FFF6DA')} 50%,${p.motif} 82%,transparent)`;
    case 'awning': return `repeating-linear-gradient(90deg,${d.brand} 0 14px,#FFFFFF 14px 28px)`;
    case 'brick': return `repeating-linear-gradient(90deg,#A2412B 0 22px,#D9CFC2 22px 24px)`;
    case 'wood': return `linear-gradient(90deg,#6F4724,#A9743F 22%,#8A5A2B 40%,#B98450 63%,#7A4E28 82%,#9C6A38)`;
    case 'chalk': return `repeating-linear-gradient(90deg,#F4F1E6 0 18px,transparent 18px 26px),linear-gradient(${p.side},${p.side})`;
    case 'neon': return `linear-gradient(90deg,#22D3EE,${d.brand} 50%,#F43F5E)`;
    case 'cross': return `repeating-linear-gradient(90deg,${d.brand} 0 22px,#A7F3D0 22px 26px,#FFFFFF 26px 44px,#A7F3D0 44px 48px)`;
    case 'signal': return `repeating-linear-gradient(90deg,${d.brand} 0 10px,transparent 10px 14px),linear-gradient(${p.side},${p.side})`;
    case 'bloom': return `linear-gradient(90deg,#16A34A,${d.brand} 35%,#F472B6 65%,#16A34A)`;
    default: return d.brand;
  }
}

/* ---------------------------------------------------------------- fonts */

const FAMILY: Record<FontKey, string> = {
  plex: '"IBM Plex Sans Arabic"', almarai: '"Almarai"', kufi: '"Noto Kufi Arabic"', lalezar: '"Lalezar"', messiri: '"El Messiri"', changa: '"Changa"',
  baloo: '"Baloo Bhaijaan 2"', markazi: '"Markazi Text"', reem: '"Reem Kufi"', rakkas: '"Rakkas"', jbmono: '"JetBrains Mono"', plexmono: '"IBM Plex Mono"',
};
const stack = (k: FontKey, tail = 'system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif') => `${FAMILY[k]},${k === 'plex' ? '' : FAMILY.plex + ','}${tail}`;
/** the font files a decor needs (theme.ts loads them; they ship with the app, so an offline PC still has them) */
export const decorFonts = (d: Decor): FontKey[] => [...new Set<FontKey>([d.font, d.display, d.title || d.display, d.mono || 'plexmono'])];

/* ---------------------------------------------------------------- the stylesheet */

function block(sel: string, vars: Record<string, string>) { return `${sel}{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`; }
/** the tokens made from the store colour, written so a colour the owner picks flows through them (the same mixes as tokens()) */
function live(d: Decor, mode: 'light' | 'dark'): Record<string, string> {
  const p = d[mode]; const dark = mode === 'dark';
  return {
    '--brand-text': `color-mix(in oklab,var(--brand) ${brandTextPct(d, mode)}%,${p.ink})`,
    '--side-on': `color-mix(in oklab,var(--brand) 18%,${p.side})`,
    '--side-on-icon': iconOnSide(d, p) ? 'var(--brand)' : `color-mix(in oklab,var(--brand) 55%,${p.sideInk})`,
    '--hero-1': `color-mix(in oklab,var(--brand) ${dark ? 22 : 14}%,${p.tile})`,
  };
}

/**
 * The CSS of one decor: shared shape and fonts, then light and dark. With its goods pictures (`art`), the floor is the goods; while
 * they are on their way (`artPending`) the floor is plain, so the line drawings never flash before them.
 */
export function decorCss(key: DecorKey, art?: ArtSet | null, artPending = false): string {
  const d = DECORS[key]; const sel = `:root[data-look="nashat"][data-decor="${key}"]`;
  let css = block(sel, {
    '--font': stack(d.font), '--display': stack(d.display), '--title': stack(d.title || d.display), '--mono': stack(d.mono || 'plexmono', 'ui-monospace,Menlo,monospace'),
    '--r-1': `${d.radius[0]}px`, '--r-2': `${d.radius[1]}px`, '--r-3': `${d.radius[2]}px`,
  });
  for (const mode of ['light', 'dark'] as const) {
    const p = d[mode]; const dark = mode === 'dark';
    const wash = `radial-gradient(900px 620px at 0% -12%,${p.wash[0]},transparent 62%),radial-gradient(760px 560px at 100% 104%,${p.wash[1]},transparent 60%),radial-gradient(700px 520px at 46% 46%,${alpha(p.wash[2], 0.55)},transparent 64%)`;
    const under = layer(d, p, dark);
    css += block(`${sel}[data-theme="${mode}"]`, {
      ...tokens(d, mode), ...live(d, mode),
      '--shadow-1': dark ? '0 1px 2px rgba(0,0,0,.35),0 8px 24px rgba(0,0,0,.22)' : `0 1px 2px ${alpha(p.ink, 0.05)},0 8px 24px ${alpha(p.ink, 0.05)}`,
      '--shadow-pop': dark ? '0 24px 60px rgba(0,0,0,.55),0 2px 8px rgba(0,0,0,.35)' : `0 24px 56px ${alpha(p.ink, 0.16)},0 2px 8px ${alpha(p.ink, 0.07)}`,
      '--scrim': dark ? 'rgba(0,0,0,.6)' : alpha(p.ink, 0.42), 'color-scheme': mode,
      '--decor-doodle': art ? artFloor(d, art, dark) : artPending ? 'linear-gradient(transparent,transparent)' : `${doodle(d, p.motif, p.alpha, p.wash[0])} 0 0/${TILE}px ${TILE}px repeat`,
      '--decor-side-doodle': `${doodle(d, p.sideInk, dark ? 0.06 : (contrast(p.side, '#FFFFFF') > 3 ? 0.07 : 0.08))} 0 0/${TILE}px ${TILE}px repeat`,
      '--decor-layer': under || 'linear-gradient(transparent,transparent)',
      '--decor-wash': wash,
      '--decor-band': band(d, p),
    });
  }
  return css;
}

let current = '';
/** Puts the decor's stylesheet on the page (once per decor and state of its pictures; switching decor rewrites it). */
export function injectDecor(key: DecorKey, art?: ArtSet | null, artPending = false) {
  const state = `${key}:${art ? 'goods' : artPending ? 'waiting' : 'lines'}`;
  if (typeof document === 'undefined' || current === state) return;
  let el = document.getElementById('ros-decor') as HTMLStyleElement | null;
  if (!el) { el = document.createElement('style'); el.id = 'ros-decor'; document.head.appendChild(el); }
  el.textContent = decorCss(key, art, artPending);
  current = state;
}

/** A decor's own colours for a small preview card, whatever look the page is in (Settings and «حسابي»). */
export function swatch(key: DecorKey) {
  const d = DECORS[key]; const p = d.light;
  return { ground: p.ground, tile: p.tile, ink: p.ink, side: p.side, brand: d.brand, brandInk: inkOn(d.brand), band: band(d, p), floor: doodle(d, p.motif, Math.min(0.32, p.alpha * 3.2), p.wash[0]), wash: p.wash[0] };
}
