/**
 * A USB barcode scanner is a keyboard that types very fast. Three things go wrong with it at a shop's till, and all three are
 * handled here, with nothing to set up:
 *  - Windows is set to Arabic: a code with letters (a receipt «INV-000123», a SKU) arrives as Arabic letters and signs, key for
 *    key. The keys of Windows' «Arabic (101)» layout are known, so the code is read back as it was printed.
 *  - Arabic digits (٠١٢…) from a scanner or a keyboard set that way are read as 0-9.
 *  - a scanner set up without Enter at the end leaves the code sitting in the box: a burst of keys too fast for a person, then a
 *    short pause, is finished as if Enter had come.
 * Kept free of Vue and of the page, so it is tested on its own (tests/scanner.test.ts).
 */

/** What each key of a US keyboard types on Windows' «Arabic (101)» layout, unshifted and shifted. */
const AR101: [string, string][] = [
  ['q', 'ض'], ['w', 'ص'], ['e', 'ث'], ['r', 'ق'], ['t', 'ف'], ['y', 'غ'], ['u', 'ع'], ['i', 'ه'], ['o', 'خ'], ['p', 'ح'], ['[', 'ج'], [']', 'د'],
  ['a', 'ش'], ['s', 'س'], ['d', 'ي'], ['f', 'ب'], ['g', 'ل'], ['h', 'ا'], ['j', 'ت'], ['k', 'ن'], ['l', 'م'], [';', 'ك'], ["'", 'ط'],
  ['z', 'ئ'], ['x', 'ء'], ['c', 'ؤ'], ['v', 'ر'], ['b', 'لا'], ['n', 'ى'], ['m', 'ة'], [',', 'و'], ['.', 'ز'], ['/', 'ظ'], ['`', 'ذ'],
  ['Q', 'َ'], ['W', 'ً'], ['E', 'ُ'], ['R', 'ٌ'], ['T', 'لإ'], ['Y', 'إ'], ['U', '‘'], ['I', '÷'], ['O', '×'], ['P', '؛'], ['{', '<'], ['}', '>'],
  ['A', 'ِ'], ['S', 'ٍ'], ['D', ']'], ['F', '['], ['G', 'لأ'], ['H', 'أ'], ['J', 'ـ'], ['K', '،'], ['L', '/'],
  ['Z', '~'], ['X', 'ْ'], ['C', '}'], ['V', '{'], ['B', 'لآ'], ['N', 'آ'], ['M', '’'], ['<', ','], ['>', '.'], ['?', '؟'], ['~', 'ّ'],
];
/** Arabic output → the key that typed it; the two-letter outputs (لا, لأ, لإ, لآ) are tried first. */
const BACK = new Map(AR101.map(([k, a]) => [a, k]));
const PAIRS = AR101.filter(([, a]) => a.length === 2).map(([k, a]) => [a, k] as [string, string]);
/** Letters and marks only the Arabic layout types: their presence is what tells a scrambled code from a code. */
const ARABIC = /[؀-ۿ‘’÷×]/;

/** Arabic-Indic and Persian digits as 0-9. */
export function latinDigits(s: string): string {
  return s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

/**
 * A code typed through the Arabic layout, read back as the keys that were pressed: «÷آ{-000123» is «INV-000123». Null when the
 * text is not that (no Arabic in it, or a character no key of the layout types): an Arabic product name is not a scrambled code.
 */
export function fromArabicLayout(text: string): string | null {
  const s = latinDigits(text);
  if (!ARABIC.test(s)) return null;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const pair = PAIRS.find(([a]) => s.startsWith(a, i));
    if (pair) { out += pair[1]; i++; continue; }
    const ch = s[i];
    if (/[0-9\-=_+!@#$%^&*()\\|":]/.test(ch)) { out += ch; continue; }
    const k = BACK.get(ch);
    if (k === undefined) return null;
    out += k;
  }
  return out;
}

/** Looks like something printed as a barcode: letters, digits and a few marks, with at least one digit or 3+ characters. */
export function codeLike(s: string): boolean {
  return /^[A-Za-z0-9\-_.\/+]{3,48}$/.test(s);
}

/**
 * The code to look up. A scanner's burst is read back from the Arabic layout straight away; a code a person typed is left as it
 * is (it may be an Arabic name to search for), and `alternative` offers the read-back for a last try.
 */
export function cleanScan(raw: string, scanned = false): string {
  const s = latinDigits(raw.trim());
  if (scanned) { const back = fromArabicLayout(s); if (back && codeLike(back)) return back; }
  return s;
}
export function alternative(raw: string): string | null {
  const back = fromArabicLayout(raw.trim());
  return back && codeLike(back) ? back : null;
}

/**
 * Did a scanner type this? People press a key every 100-300 ms; a USB scanner every 2-20 ms, a Bluetooth one up to about 40.
 * `gaps` are the times between the keys of one entry.
 */
export function looksScanned(gaps: number[]): boolean {
  if (gaps.length < 3) return false;
  const sorted = [...gaps].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] <= 40 && sorted[sorted.length - 1] < 150;
}

export type ScanRead = { scanned: boolean; enter: boolean; gaps: number[]; at: number };

/**
 * Watches the code boxes of a page (`[data-pos-scan]`, `[data-scan]`): how each entry was typed, and — when `autoEnter` says so — an
 * Enter for a scanner that does not send one. `take()` hands the last entry's story to whoever reads the code, once.
 */
export function watchScans(o: { autoEnter: () => boolean; selector?: string; doc?: Document; enterEvent?: () => Event }) {
  const doc = o.doc || document;
  const enterEvent = o.enterEvent || (() => new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  const sel = o.selector || '[data-pos-scan],[data-scan]';
  let box: HTMLInputElement | null = null; let times: number[] = []; let timer: ReturnType<typeof setTimeout> | null = null;
  let last: ScanRead | null = null; let firing = false;
  const gaps = () => times.slice(1).map((t, i) => t - times[i]);
  const done = (enter: boolean) => { last = { scanned: looksScanned(gaps()), enter, gaps: gaps(), at: Date.now() }; times = []; if (timer) { clearTimeout(timer); timer = null; } };
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    // the box itself, or a box inside a marked wrapper (UiInput puts the attribute on its wrapper)
    if (!t || t.tagName !== 'INPUT' || !t.closest(sel)) return;
    if (t !== box) { box = t as HTMLInputElement; times = []; }
    const now = performance.now();
    if (e.key === 'Enter') { if (!firing) done(true); return; }
    const printable = !e.ctrlKey && !e.altKey && !e.metaKey && (e.key.length === 1 || (e.key.length === 2 && !/^F\d$/.test(e.key)));
    if (!printable) return;
    if (times.length && now - times[times.length - 1] > 400) times = [];
    times.push(now);
    if (timer) clearTimeout(timer);
    if (o.autoEnter()) timer = setTimeout(() => finish(t as HTMLInputElement), 140);
  };
  function finish(t: HTMLInputElement) {
    timer = null;
    if (!looksScanned(gaps()) || !t.value.trim() || doc.activeElement !== t) return;
    done(false);
    firing = true;
    try { t.dispatchEvent(enterEvent()); } finally { firing = false; }
  }
  doc.addEventListener('keydown', onKey, true);
  return {
    take(): ScanRead | null { const l = last; last = null; return l && Date.now() - l.at < 2000 ? l : null; },
    stop() { doc.removeEventListener('keydown', onKey, true); if (timer) clearTimeout(timer); },
  };
}
