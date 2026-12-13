import { api, errText } from '../api';
import { toast, fmtDec, fmtNum, fmtDate, currencyLabel } from '../ui';
import { t } from '../i18n';
import { toSvg } from '../lib/barcode';
import { devices, direct, drawerReady, driverRoll, ipc, kickDrawer, paperPx, printCanvas, printPicture, rollMm } from './devices';

/**
 * Printing a sale. On a direct thermal printer the receipt is drawn here — the browser shapes the Arabic — and sent
 * as dots, with the drawer kicked for cash; on a printer with its own driver the program prints the receipt page with no dialog;
 * otherwise it opens the receipt page and the print dialog.
 */

const METHODS = (): Record<string, string> => ({ cash: t('كاش'), card: t('كارت'), wallet: t('محفظة'), transfer: t('تحويل'), credit: t('آجل') });
const loadImg = (src: string) => new Promise<HTMLImageElement | null>((ok) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ok(null); setTimeout(() => ok(null), 3000); i.src = src; });

/** The receipt as a picture the width of the paper (384 dots for 58 mm, 576 for 80 mm). */
export async function drawReceipt(d: any, rs: any, W: number): Promise<HTMLCanvasElement> {
  const scratch = document.createElement('canvas'); scratch.width = W; scratch.height = 6000;
  const c = scratch.getContext('2d')!;
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const base = (W >= 576 ? 22 : 17) + (rs.font === 'large' ? 4 : 0);
  const pad = 8; let y = 6;
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, scratch.height); c.fillStyle = '#000'; c.direction = 'rtl'; c.textBaseline = 'top';
  const setF = (size: number, bold = false) => { c.font = `${bold ? 700 : 400} ${size}px ${font}`; };
  const wrap = (text: string, max: number): string[] => {
    const out: string[] = []; let line = '';
    for (const w of String(text).split(/\s+/)) { const tryL = line ? `${line} ${w}` : w; if (c.measureText(tryL).width > max && line) { out.push(line); line = w; } else line = tryL; }
    if (line) out.push(line); return out;
  };
  const center = (text: string, size: number, bold = false) => { setF(size, bold); c.textAlign = 'center'; for (const l of wrap(text, W - pad * 2)) { c.fillText(l, W / 2, y); y += size * 1.35; } };
  // the value on the left reads in its own direction: a number left to right, a date or a name in Arabic right to left (an
  // Arabic date drawn left to right comes out as «نوفمبر 2026، 10:58 ص 2»)
  const pair = (r: string, l: string, size = base, bold = false) => { setF(size, bold); c.textAlign = 'right'; c.fillText(r, W - pad, y); c.textAlign = 'left'; c.direction = /[\u0600-\u06FF]/.test(l) ? 'rtl' : 'ltr'; c.fillText(l, pad, y); c.direction = 'rtl'; y += size * 1.4; };
  const rule = (dash = true) => { c.save(); c.strokeStyle = '#000'; c.lineWidth = dash ? 1 : 2; if (dash) c.setLineDash([5, 4]); c.beginPath(); c.moveTo(pad, y + 4); c.lineTo(W - pad, y + 4); c.stroke(); c.restore(); y += 12; };

  if (rs.show_logo && d.store.logo_url) {
    const img = await loadImg(d.store.logo_url);
    if (img) { const h = Math.min(90, img.height * (W * 0.5 / img.width)); const w = img.width * (h / img.height); c.drawImage(img, (W - w) / 2, y, w, h); y += h + 6; }
  }
  center(d.store.name, base + 8, true);
  if (rs.show_address && (d.branch?.address || d.store.address)) center([d.branch?.name, d.branch?.address || d.store.address].filter(Boolean).join(' · '), base - 3);
  if (rs.show_phone && (d.branch?.phone || d.store.phone)) center(String(d.branch?.phone || d.store.phone), base - 3);
  if (rs.show_tax_no && d.store.tax_number) center(`${t('رقم التسجيل الضريبي')} ${d.store.tax_number}`, base - 3);
  if (rs.show_cr && d.store.commercial_register) center(`${t('سجل تجاري')} ${d.store.commercial_register}`, base - 3);
  if (rs.header) for (const l of String(rs.header).split('\n')) center(l, base - 2);
  if (d.sale.kind === 'return') center(t('إيصال مرتجع'), base + 2, true);
  rule();
  pair(t('رقم'), d.sale.code, base - 2);
  pair(t('التاريخ'), fmtDate(d.sale.completed_at || d.sale.created_at, true), base - 2);
  if (rs.show_cashier) pair(t('الكاشير'), d.sale.sold_by_name || '—', base - 2);
  if (rs.show_customer && d.sale.customer_label) pair(t('العميل'), d.sale.customer_label, base - 2);
  if (d.sale.note) { setF(base - 2); c.textAlign = 'right'; for (const l of wrap(d.sale.note, W - pad * 2)) { c.fillText(l, W - pad, y); y += (base - 2) * 1.35; } }
  rule();
  for (const l of d.lines) {
    setF(base, true); c.textAlign = 'right';
    for (const s of wrap(l.name, W - pad * 2)) { c.fillText(s, W - pad, y); y += base * 1.3; }
    pair(`${fmtNum(l.qty, 3)} × ${fmtDec(l.unit_price)}`, fmtDec(l.total), base - 2);
    if (Number(l.discount_amount) > 0) pair(t('خصم'), `−${fmtDec(l.discount_amount)}`, base - 4);
  }
  rule();
  pair(t('المجموع'), fmtDec(Number(d.sale.subtotal) + Number(d.sale.discount_total)));
  if (Number(d.sale.discount_total) > 0) pair(t('الخصم'), `−${fmtDec(d.sale.discount_total)}`);
  if (Number(d.sale.tax_total) > 0) pair(t('الضريبة'), fmtDec(d.sale.tax_total));
  rule(false);
  pair(d.sale.kind === 'return' ? t('المرتجع') : t('الإجمالي'), `${fmtDec(d.sale.total)} ${currencyLabel(d.store.currency)}`, base + 6, true);
  rule(false);
  for (const p of d.payments || []) pair(METHODS()[p.method] || p.method, fmtDec(p.amount));
  if (Number(d.sale.change_given) > 0) pair(t('الباقي'), fmtDec(d.sale.change_given));
  if (Number(d.sale.credit_total) > 0) pair(t('على الحساب'), fmtDec(d.sale.credit_total), base, true);
  y += 6;
  if (rs.show_barcode) {
    const svg = toSvg(String(d.sale.code).replace(/[^0-9A-Za-z]/g, '') || '0', { module: 2, height: 60, text: false });
    const img = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    if (img) { const w = Math.min(W - pad * 2, img.width); const h = img.height * (w / img.width); c.drawImage(img, (W - w) / 2, y, w, h); y += h + 8; }
  }
  const foot = rs.footer || d.footer; if (foot) for (const l of String(foot).split('\n')) center(l, base - 2);
  if (rs.policy) for (const l of String(rs.policy).split('\n')) center(l, base - 4);
  if (d.qr?.rows?.length) {
    const n = d.qr.rows.length; const m = Math.floor((W * 0.42) / n); const x0 = Math.floor((W - n * m) / 2); y += 6;
    d.qr.rows.forEach((r: string, yy: number) => { for (let xx = 0; xx < n; xx++) if (r[xx] === '1') c.fillRect(x0 + xx * m, y + yy * m, m, m); });
    y += n * m + 6;
    if (rs.qr_label) center(rs.qr_label, base - 3);
  }
  if (rs.thanks) center(rs.thanks, base, true);
  y += 10;
  const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y);
  out.getContext('2d')!.drawImage(scratch, 0, 0);
  return out;
}

/**
 * The printer wizard's test page: a frame from one edge of the paper to the other (both sides must show whole, or the picture is
 * too wide for this printer's head), Arabic and both kinds of digits, a total in large print, and the time.
 */
export function drawTestPage(W: number, store: string): HTMLCanvasElement {
  const scratch = document.createElement('canvas'); scratch.width = W; scratch.height = 900;
  const c = scratch.getContext('2d')!;
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const base = W >= 512 ? 22 : 17; const pad = 14; let y = 8;
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, scratch.height); c.fillStyle = '#000'; c.direction = 'rtl'; c.textBaseline = 'top';
  const line = (s: string, size: number, bold = false) => { c.font = `${bold ? 700 : 400} ${size}px ${font}`; c.textAlign = 'center'; c.fillText(s, W / 2, y); y += size * 1.4; };
  const pair = (r: string, l: string, bold = false) => { c.font = `${bold ? 700 : 400} ${base}px ${font}`; c.textAlign = 'right'; c.fillText(r, W - pad, y); c.textAlign = 'left'; c.direction = 'ltr'; c.fillText(l, pad, y); c.direction = 'rtl'; y += base * 1.45; };
  line('UPLINKO', base + 10, true);
  line(t('ورقة تجربة الطابعة'), base + 2, true);
  if (store) line(store, base - 2);
  y += 8;
  // the frame, edge to edge
  const top = y; c.fillRect(0, top, W, 4); c.fillRect(0, top + 70, W, 4); c.fillRect(0, top, 10, 74); c.fillRect(W - 10, top, 10, 74);
  y = top + 16; line(t('الإطار ده لازم يظهر كامل'), base - 2, true); line(t('من الطرفين'), base - 4);
  y = top + 86;
  pair(t('قميص قطن أبيض'), '250.00');
  pair(t('شراب رياضي × 3'), '135.00');
  pair(t('حزام جلد'), '85.00');
  c.fillRect(pad, y + 2, W - pad * 2, 2); y += 12;
  pair(t('الإجمالي'), '470.00', true);
  y += 4;
  line('١٢٣٤٥٦٧٨٩٠  ·  1234567890', base - 2);
  line(new Date().toLocaleString('ar-EG'), base - 4);
  y += 6;
  line(t('لو الورقة دي واضحة وكاملة، الطابعة تمام'), base - 2, true);
  y += 10;
  const out = document.createElement('canvas'); out.width = W; out.height = Math.ceil(y);
  out.getContext('2d')!.drawImage(scratch, 0, 0);
  return out;
}

/* ---------------------------------------------------------------- pages printed with no dialog (desktop/shell/src/silent.rs) */

/** The paper of a page, in millimetres: a sheet, or a roll (no height: as long as the page). */
export type Paper = { widthMm: number; heightMm?: number; marginMm?: number };
export const PAPER = {
  a4: { widthMm: 210, heightMm: 297, marginMm: 10 } as Paper,
  a5: { widthMm: 148, heightMm: 210, marginMm: 0 } as Paper,
  r80: { widthMm: 80 } as Paper,
  r58: { widthMm: 58 } as Paper,
};
/** a full page (an invoice on A4, a contract, a quote, a prescription) or a page the size of a receipt (a bill, a ticket) */
export type PageKind = 'a4' | 'a5' | 'receipt';
/** The printer fixed in Settings for this kind of page on this PC, and its paper; none when nothing is fixed. */
export function fixedPrinter(kind: PageKind): { printer: string; paper: Paper } | null {
  if (kind === 'receipt') {
    if (devices.printer !== 'windows' || !devices.windows) return null;
    const paper = devices.receipt_via === 'driver' ? PAPER[devices.receipt_paper] : devices.width === 58 ? PAPER.r58 : PAPER.r80;
    return { printer: devices.windows, paper };
  }
  return devices.doc_printer ? { printer: devices.doc_printer, paper: PAPER[kind] } : null;
}
/** Windows' answer (`step:code` from the program) in the owner's words. */
function silentError(raw: string, printer: string): string {
  const step = raw.split(':')[0];
  if (step === 'unavailable') return t('الطابعة «{0}» مش متاحة دلوقتي. اتأكد إنها شغالة ومتوصلة، أو اختار غيرها من الإعدادات.', [printer]);
  if (step === 'old') return t('WebView2 على الجهاز ده قديم ومش بيطبع من غير سؤال. حدّث ويندوز وجرّب تاني.');
  if (step === 'timeout') return t('الصفحة اتأخرت ومتطبعتش. جرّب تاني.');
  if (step === 'printer') return t('ويندوز مش لاقي الطابعة «{0}». اختارها تاني من الإعدادات.', [printer]);
  if (step === 'page') return t('الصفحة ماتفتحتش عشان تتطبع: {0}', [raw.slice(5)]);
  return t('الطابعة ماطبعتش ({0}).', [raw]);
}
/** Ask the program to print one of the system's pages on that printer, with no dialog; resolves once it has printed. */
export async function printPath(path: string, printer: string, paper: Paper, copies = 1): Promise<void> {
  const door = ipc();
  if (!door) throw new Error(t('الطباعة من غير سؤال من برنامج UPLINKO على الويندوز بس.'));
  try { await door.invoke('print_url', { path, printer, paper, copies }); }
  catch (e) { throw new Error(silentError(String((e as any)?.message ?? e), printer)); }
}
/**
 * The test page through the printer's own Windows driver — the same road a Windows test page takes, so a printer Windows prints on
 * prints this too, whatever its make, and nothing it may not understand (ESC/POS) is sent to it. The page names the printer, its
 * driver and port, the way and the paper, so the sheet itself says which printer and which settings it came from.
 * Resolves when Windows has taken the job, which is not yet the paper: the caller asks the person, and looks at the queue after.
 */
export async function printDriverTest(o: { printer: string; paper: 'r80' | 'r58' | 'a4'; driver?: string; port?: string }): Promise<void> {
  const q = new URLSearchParams({ paper: o.paper, printer: o.printer, driver: o.driver || '', port: o.port || '', way: 'driver', silent: '1' });
  await printPath(`/print-test?${q.toString()}`, o.printer, PAPER[o.paper]);
}
/** Is this page the copy the program opened off screen to print? It prints itself and is closed. */
const isPrintCopy = () => new URLSearchParams(location.search).get('silent') === '1' && !!(window as any).__TAURI_INTERNALS__;
/** fonts and pictures in, two frames drawn: what would show is what prints */
async function settled() {
  try { await (document as any).fonts?.ready; } catch { /* drawn with what there is */ }
  await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 4000); }))));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}
async function printThisCopy(measure?: () => number, failed?: string | null) {
  const door = (window as any).__TAURI_INTERNALS__;
  // a copy that could not load its page says so at once, rather than leave the till waiting
  if (failed) { try { await door.invoke('print_ready', { heightMm: 0, failed: String(failed).slice(0, 200) }); } catch { /* closed either way */ } return; }
  await settled();
  const px = measure ? measure() : document.documentElement.scrollHeight;
  try { await door.invoke('print_ready', { heightMm: Math.ceil((px * 25.4) / 96), failed: null }); } catch { /* the program closes this copy either way */ }
}
/** This page's address for its off-screen copy. */
function copyPath() { const u = new URL(location.href); u.searchParams.delete('print'); u.searchParams.set('silent', '1'); return u.pathname + u.search; }
/**
 * A page of the system that prints itself (a bill, an invoice, a contract…): on the printer fixed for its kind in Settings with no
 * dialog in the program's own window; the print dialog anywhere else, or when nothing is fixed. `measure` is the printed height
 * in CSS px, for a page on a roll.
 */
export async function printPage(kind: PageKind = 'a4', measure?: () => number): Promise<void> {
  if (isPrintCopy()) return printThisCopy(measure);
  const fixed = fixedPrinter(kind);
  if (fixed && ipc()) {
    try { await printPath(copyPath(), fixed.printer, fixed.paper); toast.success(t('اتبعت للطابعة «{0}»', [fixed.printer])); return; }
    catch (e) { toast.error(errText(e)); }
  }
  window.print();
}
/** Called by a print page once it has loaded (or failed to): the program's off-screen copy prints itself; any other page does nothing. */
export function printIfCopy(kind: PageKind = 'a4', opts: { measure?: () => number; failed?: string | null } = {}) {
  if (isPrintCopy()) setTimeout(() => void printThisCopy(opts.measure, opts.failed), 60);
}

/**
 * What every receipt of this shop shares (the shop, the branch, the receipt's own settings), kept from the last one printed: a sale
 * kept on the PC while the database was away prints with the same header and footer, with no dialog (printKept).
 */
const RECEIPT_CTX = 'ros.receipt-ctx';
function rememberReceipt(d: any) {
  try { localStorage.setItem(RECEIPT_CTX, JSON.stringify({ store: d.store, branch: d.branch, receipt: d.receipt, footer: d.footer })); } catch { /* the next one tries again */ }
}
function keptReceiptContext(): any {
  try { return JSON.parse(localStorage.getItem(RECEIPT_CTX) || 'null'); } catch { return null; }
}
/**
 * A sale the server has not seen yet (kept on the PC), printed with no dialog on a printer that takes dots — the usual thermal one.
 * False when it cannot be (no such printer, or no receipt printed here before): the caller opens a print window instead.
 */
export async function printKept(local: any, opts: { cash?: boolean } = {}): Promise<boolean> {
  if (!direct()) return false;
  // no receipt printed on this PC yet (its first day, the database away): the shop's name heads it, the receipt as it starts
  const ctx = keptReceiptContext() || { store: { name: local.store || '', currency: local.currency || 'EGP' }, branch: null, receipt: {}, footer: '' };
  const d = {
    store: ctx.store, branch: ctx.branch, footer: ctx.footer, qr: null, payments: local.payments || [],
    sale: {
      kind: 'sale', code: local.code, completed_at: local.at || new Date().toISOString(), sold_by_name: local.cashier || null, customer_label: null, note: local.note || null,
      subtotal: local.subtotal ?? local.total, discount_total: local.discount_total ?? 0, tax_total: local.tax_total ?? 0, total: local.total, change_given: local.change ?? 0, credit_total: 0,
    },
    lines: (local.lines || []).map((l: any) => ({ name: l.name, qty: l.qty, unit_price: l.unit_price ?? (Number(l.qty) ? Number(l.total) / Number(l.qty) : l.total), total: l.total, discount_amount: 0 })),
  };
  // its number comes later from the server: no barcode for a number it does not have yet
  const rs = { ...(ctx.receipt || {}), show_barcode: false, copies: 1 };
  try {
    // a roll through its driver: the receipt drawn here, as a picture (desktop/shell/src/printing.rs print_bitmap)
    if (driverRoll()) {
      await printPicture(await drawReceipt(d, rs, paperPx(devices.receipt_paper === 'r58' ? 58 : 80, false)), { widthMm: rollMm(devices.receipt_paper), title: t('إيصال') });
      if (opts.cash && devices.open_on_cash && drawerReady()) kickDrawer().catch(() => undefined);
      return true;
    }
    // A4 through its driver: the receipt page, from what this PC kept (the page reads it here, no server needed)
    if (devices.printer === 'windows' && devices.receipt_via === 'driver' && devices.windows && ipc()) {
      try { localStorage.setItem(KEPT_RECEIPT, JSON.stringify({ ...d, receipt: rs })); } catch { return false; }
      await printPath('/receipt/kept?silent=1', devices.windows, PAPER[devices.receipt_paper], 1);
      if (opts.cash && devices.open_on_cash && drawerReady()) kickDrawer().catch(() => undefined);
      return true;
    }
    await printCanvas(await drawReceipt(d, rs, paperPx(devices.width)), 1, !!opts.cash && devices.open_on_cash);
    return true;
  } catch (e) { toast.error(t('الطابعة ماطبعتش: {0}', [errText(e)])); return false; }
}
/** the receipt of a sale kept on the PC, for the receipt page to print with no server (Receipt.vue, /receipt/kept) */
export const KEPT_RECEIPT = 'ros.kept-receipt';

/** Print a finished sale on this computer's printer; cash opens the drawer when the till is set to. */
export async function printSale(id: string, opts: { cash?: boolean } = {}) {
  // a roll through its driver: the receipt drawn here, as a picture — the road Windows' own test page takes
  if (driverRoll()) {
    try {
      const d = await api.get(`/api/v1/pos/sales/${id}/receipt`);
      rememberReceipt(d);
      await printPicture(await drawReceipt(d, d.receipt, paperPx(devices.receipt_paper === 'r58' ? 58 : 80, false)), { widthMm: rollMm(devices.receipt_paper), copies: Math.max(1, Math.min(3, Number(d.receipt?.copies) || 1)), title: d.sale?.code || t('إيصال') });
      if (opts.cash && devices.open_on_cash && drawerReady()) kickDrawer().catch(() => undefined);
      return;
    } catch (e) { toast.error(t('الطابعة ماطبعتش: {0}', [errText(e)])); return; }
  }
  // A4 through its driver: the receipt page, printed by the program with no dialog
  if (devices.printer === 'windows' && devices.receipt_via === 'driver' && devices.windows && ipc()) {
    try {
      const d = await api.get(`/api/v1/pos/sales/${id}/receipt`);
      rememberReceipt(d);
      await printPath(`/receipt/${id}?silent=1`, devices.windows, PAPER[devices.receipt_paper], Math.max(1, Math.min(3, Number(d.receipt?.copies) || 1)));
      if (opts.cash && devices.open_on_cash && drawerReady()) kickDrawer().catch(() => undefined);
      return;
    } catch (e) { toast.error(errText(e)); }
  } else if (direct()) {
    try {
      const d = await api.get(`/api/v1/pos/sales/${id}/receipt`);
      rememberReceipt(d);
      await printCanvas(await drawReceipt(d, d.receipt, paperPx(devices.width)), d.receipt.copies || 1, !!opts.cash && devices.open_on_cash);
      return;
    } catch (e) { toast.error(t('الطابعة ماطبعتش: {0}', [errText(e)])); }
  }
  // a window of its own per sale: the next quick sale never lands in the window of the one before while it prints and closes itself
  window.open(`/receipt/${id}?print=1`, `ros-receipt-${id}`, 'width=420,height=720');
}
/** After a sale: print if the till prints by itself; otherwise still open the drawer for cash. */
export async function afterSale(id: string, cash: boolean, autoPrint: boolean) {
  if (autoPrint) return printSale(id, { cash });
  if (cash && devices.open_on_cash && drawerReady()) { try { await kickDrawer(); } catch (e) { toast.error(errText(e)); } }
}
/** The drawer opened with nothing sold: kicked here, written down there. */
export async function openDrawer(registerId: string | null, reason: string | null) {
  await kickDrawer();
  try { await api.post('/api/v1/pos/drawer/open', { register_id: registerId, reason }); } catch { /* opened; the log is best effort */ }
}
