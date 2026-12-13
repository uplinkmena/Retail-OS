import { reactive, watch } from 'vue';
import { t } from '../i18n';
import { INIT, FEED_CUT, KICK, raster, rasterColumns, concat, packBits } from './escpos';

/**
 * The devices on THIS computer: the receipt printer and the cash drawer behind it. They belong to the till's
 * computer, not to the store, so they live in this browser. Four ways to print:
 *  - browser: the system print dialog (any printer Windows knows; the drawer then opens from the printer driver)
 *  - windows: the program's own window on the shop's PC (desktop/shell) sends the receipt to a Windows printer by its name —
 *    silent, cuts the paper, and opens the drawer; set up with the printer wizard
 *  - usb / serial: straight to a thermal printer from Chrome or Edge in ESC/POS, the same way
 */
export type DeviceCfg = {
  printer: 'browser' | 'usb' | 'serial' | 'windows';
  width: 58 | 80;
  auto_print: boolean;
  cut: boolean;
  baud: number;
  usb: { vendorId: number; productId: number; name: string } | null;
  serial: { usbVendorId?: number; usbProductId?: number } | null;
  /** the Windows printer's name, for the program's own window */
  windows: string | null;
  /** a printer whose head is narrower than its paper (512 dots on 80 mm, 360 on 58): the receipt is drawn that much narrower */
  narrow: boolean;
  /** how the picture travels: `GS v 0` (most printers) or `ESC *` columns (older ones that print the first as strange letters) */
  raster: 'block' | 'columns';
  /** darker print, for a faint head or thin paper */
  dark: boolean;
  drawer: 'none' | 'printer';
  /** 0 = both pins, when nobody knows how the drawer is wired */
  drawer_pin: 0 | 2 | 5;
  /** a longer push, for a drawer whose latch is stiff */
  drawer_long: boolean;
  open_on_cash: boolean;
  /** a scanner that sends no Enter: its burst is finished by itself (web/src/app/pos/scanner.ts) */
  scan_auto_enter: boolean;
  /**
   * In the program's own window, how a receipt reaches the printer above: as dots (a thermal printer: the fastest, cuts the paper,
   * opens the drawer) or through the printer's own Windows driver, like any page (any printer: a laser, an A4, a thermal one whose
   * driver will not take dots). Both print with no dialog (Settings › الطابعة).
   */
  receipt_via: 'escpos' | 'driver';
  /** the paper a receipt goes on through the driver */
  receipt_paper: 'r80' | 'r58' | 'a4';
  /** the Windows printer for full pages — invoices on A4, contracts, quotes, prescriptions, sheets of labels — printed with no dialog */
  doc_printer: string | null;
};
const KEY = 'ros.devices';
const DEFAULTS: DeviceCfg = { printer: 'browser', width: 80, auto_print: false, cut: true, baud: 9600, usb: null, serial: null, windows: null, narrow: false, raster: 'block', dark: false, drawer: 'none', drawer_pin: 2, drawer_long: false, open_on_cash: true, scan_auto_enter: true, receipt_via: 'escpos', receipt_paper: 'r80', doc_printer: null };
function read(): DeviceCfg {
  let saved: any = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* private mode */ }
  let auto = false; try { auto = localStorage.getItem('ros.pos.autoprint') === '1'; } catch { /* nothing */ }
  return { ...DEFAULTS, auto_print: auto, ...saved };
}
export const devices = reactive<DeviceCfg>(read());
watch(devices, (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); localStorage.setItem('ros.pos.autoprint', v.auto_print ? '1' : '0'); } catch { /* private mode */ } }, { deep: true });

const nav: any = typeof navigator !== 'undefined' ? navigator : {};
/** The program's own window on the shop's PC answers here (desktop/shell); a browser has no such thing. */
const shell = (): any => (typeof window !== 'undefined' ? (window as any).__TAURI_INTERNALS__ || null : null);
/**
 * The program's door from this page: its own, or — for a page the program opened as a window of its own (a receipt, a contract)
 * — the one of the window that opened it (the same address, so it may reach it).
 */
export function ipc(): any {
  if (shell()) return shell();
  try { return (window.opener as any)?.__TAURI_INTERNALS__ || null; } catch { return null; }
}
export const support = { usb: !!nav.usb, serial: !!nav.serial, get windows() { return !!ipc(); } };
export const direct = () => devices.printer !== 'browser';
export const drawerReady = () => devices.drawer === 'printer' && direct();

/* ---------------------------------------------------------------- the connection */

export async function pairUsb(): Promise<void> {
  const d = await nav.usb.requestDevice({ filters: [] });
  devices.usb = { vendorId: d.vendorId, productId: d.productId, name: d.productName || d.manufacturerName || 'USB' };
  devices.printer = 'usb';
}
export async function pairSerial(): Promise<void> {
  const port = await nav.serial.requestPort();
  // remembered, so a barcode scanner on another COM port is never mistaken for the printer
  const info = port.getInfo?.() || {}; devices.serial = info.usbVendorId ? { usbVendorId: info.usbVendorId, usbProductId: info.usbProductId } : null;
  devices.printer = 'serial';
}

/** A printer as Windows knows it (desktop/shell/src/printing.rs). */
export type WinPrinter = { name: string; port: string; driver: string; default: boolean; offline: boolean; paper: boolean; problem: boolean; paused: boolean; jobs: number };
/** This PC's printers, from the program's own window. */
export async function windowsPrinters(): Promise<WinPrinter[]> {
  const door = ipc();
  if (!door) return [];
  try { return await door.invoke('printers'); } catch (e) { throw new Error(winError(String(e))); }
}
/** Windows' own reason (`step:code` from the window), in the owner's words. */
export function winError(raw: string): string {
  const [step, code] = raw.split(':');
  if (step === 'open' && code === '1801') return t('الطابعة «{0}» مش موجودة على الجهاز ده دلوقتي. اختارها تاني من معالج الطابعة.', [devices.windows || '']);
  if (code === '5') return t('ويندوز رافض يبعت للطابعة دي. افتح البرنامج تاني وجرّب، ولو فضل كده كلّم الدعم.');
  if (step === 'doc' && code === '1804') return t('درايفر الطابعة دي مش بيقبل الطباعة المباشرة (ESC/POS)، بس بيطبع عادي عن طريق ويندوز. اختار «عن طريق درايفر ويندوز» كطريقة للطباعة.');
  if (step === 'write') return t('الطابعة وقفت في نص الطباعة. اتأكد إنها شغالة وفيها ورق والكابل داخل كويس.');
  if (/^(draw|page|endpage|end)$/.test(step)) return t('درايفر الطابعة رفض الورقة (رقم ويندوز {0}). اتأكد إن الطابعة شغالة، أو سطّب الدرايفر بتاعها من الشركة.', [code || '0']);
  if (/^(open|doc|page|list)$/.test(step) && /^\d+$/.test(code || '')) return t('الطابعة ماطبعتش (رقم ويندوز {0}). اتأكد إنها شغالة ومتوصلة.', [code]);
  return t('الطابعة ماطبعتش: {0}', [raw]);
}
async function windowsSend(bytes: Uint8Array, printer = devices.windows) {
  // a receipt the program opened as a window of its own prints through the window that opened it
  const door = ipc();
  if (!door) throw new Error(t('الطباعة المباشرة دي من شباك برنامج UPLINKO على الجهاز بس.'));
  if (!printer) throw new Error(t('اختار الطابعة الأول من «الطابعة والدرج».'));
  // a plain list of numbers: it crosses into the window as it is, whatever way the window's door works
  try { await door.invoke('escpos', { printer, data: Array.from(bytes), title: 'UPLINKO' }); } catch (e) { throw new Error(winError(String(e))); }
}

/** Why Windows says no: it holds a USB printer with its own driver, which the browser may not take over. */
const usbBusy = () => new Error(t('ويندوز ماسك الطابعة بالدرايفر بتاعها. وصّلها كمنفذ COM أو حوّل درايفرها بـ Zadig (الشرح تحت)، أو استخدم الطباعة من شاشة الطباعة.'));

async function usbSend(bytes: Uint8Array) {
  const all = await nav.usb.getDevices();
  const d = all.find((x: any) => devices.usb && x.vendorId === devices.usb.vendorId && x.productId === devices.usb.productId) || all[0];
  if (!d) throw new Error(t('الطابعة مش متوصلة — وصّلها من «الطابعة والإيصال»'));
  try {
    if (!d.opened) await d.open();
    if (d.configuration === null) await d.selectConfiguration(1);
  } catch (e: any) { if (e?.name === 'SecurityError' || e?.name === 'NetworkError' || e?.name === 'InvalidStateError') throw usbBusy(); throw e; }
  for (const itf of d.configuration.interfaces) {
    for (const alt of itf.alternates) {
      const ep = alt.endpoints.find((e: any) => e.direction === 'out' && e.type === 'bulk');
      if (!ep) continue;
      try { if (!itf.claimed) await d.claimInterface(itf.interfaceNumber); } catch (e: any) { if (e?.name === 'SecurityError' || e?.name === 'NetworkError') throw usbBusy(); throw e; }
      for (let i = 0; i < bytes.length; i += 4096) await d.transferOut(ep.endpointNumber, bytes.slice(i, i + 4096));
      return;
    }
  }
  throw new Error(t('الجهاز ده مش طابعة إيصالات'));
}
async function serialSend(bytes: Uint8Array) {
  const ports: any[] = await nav.serial.getPorts(); const want = devices.serial;
  const p = (want?.usbVendorId ? ports.find((x) => { const i = x.getInfo?.() || {}; return i.usbVendorId === want.usbVendorId && i.usbProductId === want.usbProductId; }) : null) || ports[0];
  if (!p) throw new Error(t('الطابعة مش متوصلة — وصّلها من «الطابعة والإيصال»'));
  if (!p.writable) await p.open({ baudRate: devices.baud || 9600 });
  const w = p.writable.getWriter();
  try { await w.write(bytes); } finally { w.releaseLock(); }
}
/** One job at a time: an auto-print and a click, or two tills sharing a printer, must not write into each other's receipt. */
let line: Promise<unknown> = Promise.resolve();
export function send(bytes: Uint8Array, opts: { printer?: string } = {}): Promise<void> {
  const run = () => {
    if (devices.printer === 'windows' || opts.printer) return windowsSend(bytes, opts.printer || devices.windows);
    if (devices.printer === 'usb') return usbSend(bytes);
    if (devices.printer === 'serial') return serialSend(bytes);
    throw new Error('browser');
  };
  const job = line.then(run, run); line = job.catch(() => undefined); return job as Promise<void>;
}

/* ---------------------------------------------------------------- the receipt as bytes (see escpos.ts) */

export const inkThreshold = () => (devices.dark ? 190 : 150);
/** The drawer's pulse as this till is set: which pin, how long. */
export const kickBytes = () => KICK(devices.drawer_pin, devices.drawer_long);

/** A drawn page as the bytes the printer is set for. */
export function pictureBytes(canvas: HTMLCanvasElement): Uint8Array {
  return devices.raster === 'columns' ? rasterColumns(canvas, inkThreshold()) : raster(canvas, inkThreshold());
}
export async function printCanvas(canvas: HTMLCanvasElement, copies = 1, kick = false) {
  const body = pictureBytes(canvas);
  const parts: ArrayLike<number>[] = [INIT, kick && devices.drawer === 'printer' ? kickBytes() : []];
  for (let i = 0; i < copies; i++) parts.push(body, FEED_CUT(devices.cut));
  await send(concat(...parts));
}
export async function kickDrawer() {
  if (!drawerReady()) throw new Error(t('الدرج مش متوصل بطابعة مباشرة'));
  await send(concat(INIT, kickBytes()));
}
/** The printable width of a roll through its driver: 72 mm of an 80 mm roll, 48 mm of a 58 mm one. */
export const rollMm = (paper: 'r80' | 'r58' | 'a4') => (paper === 'r58' ? 48 : 72);
/**
 * A drawn page (a receipt, a test page) through the printer's own Windows driver, as a picture — the road Windows' own test page takes:
 * any printer Windows prints on prints it, with no ESC/POS and no print window. Resolves with Windows' number for the job once
 * Windows has it (which is not yet the paper).
 */
export async function printPicture(canvas: HTMLCanvasElement, o: { printer?: string | null; widthMm: number; copies?: number; title?: string }): Promise<number> {
  const door = ipc();
  if (!door) throw new Error(t('الطباعة المباشرة دي من شباك برنامج UPLINKO على الجهاز بس.'));
  const printer = o.printer || devices.windows;
  if (!printer) throw new Error(t('اختار الطابعة الأول من «الطابعة والدرج».'));
  const p = packBits(canvas, inkThreshold());
  try { return await door.invoke('print_picture', { printer, width: p.width, height: p.height, bits: Array.from(p.bits), widthMm: o.widthMm, copies: o.copies || 1, title: o.title || 'UPLINKO' }); }
  catch (e) { throw new Error(winError(String(e))); }
}
/** This PC prints its receipts through the printer's driver on a roll (A4 receipts stay a page of the system). */
export const driverRoll = () => devices.printer === 'windows' && devices.receipt_via === 'driver' && !!devices.windows && !!ipc() && devices.receipt_paper !== 'a4';
/** The width of the picture in printer dots: 576 for 80 mm (512 on a narrower head), 384 for 58 mm (360). */
export const paperPx = (w: 58 | 80, narrow = devices.narrow) => (w === 58 ? (narrow ? 360 : 384) : (narrow ? 512 : 576));
