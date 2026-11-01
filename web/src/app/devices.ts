import { reactive, watch } from 'vue';
import { t } from '../i18n';
import { INIT, FEED_CUT, KICK, raster, concat } from './escpos';

/**
 * The devices on THIS computer: the receipt printer and the cash drawer behind it. They belong to the till's
 * computer, not to the store, so they live in this browser. Three ways to print:
 *  - browser: the system print dialog (any printer Windows knows; the drawer then opens from the printer driver)
 *  - usb / serial: straight to a thermal printer in ESC/POS — silent, cuts the paper, and opens the drawer
 * The desktop edition will add its own native way behind the same calls.
 */
export type DeviceCfg = {
  printer: 'browser' | 'usb' | 'serial';
  width: 58 | 80;
  auto_print: boolean;
  cut: boolean;
  baud: number;
  usb: { vendorId: number; productId: number; name: string } | null;
  serial: { usbVendorId?: number; usbProductId?: number } | null;
  drawer: 'none' | 'printer';
  drawer_pin: 2 | 5;
  open_on_cash: boolean;
};
const KEY = 'ros.devices';
const DEFAULTS: DeviceCfg = { printer: 'browser', width: 80, auto_print: false, cut: true, baud: 9600, usb: null, serial: null, drawer: 'none', drawer_pin: 2, open_on_cash: true };
function read(): DeviceCfg {
  let saved: any = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* private mode */ }
  let auto = false; try { auto = localStorage.getItem('ros.pos.autoprint') === '1'; } catch { /* nothing */ }
  return { ...DEFAULTS, auto_print: auto, ...saved };
}
export const devices = reactive<DeviceCfg>(read());
watch(devices, (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); localStorage.setItem('ros.pos.autoprint', v.auto_print ? '1' : '0'); } catch { /* private mode */ } }, { deep: true });

const nav: any = typeof navigator !== 'undefined' ? navigator : {};
export const support = { usb: !!nav.usb, serial: !!nav.serial };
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
export function send(bytes: Uint8Array): Promise<void> {
  const run = () => { if (devices.printer === 'usb') return usbSend(bytes); if (devices.printer === 'serial') return serialSend(bytes); throw new Error('browser'); };
  const job = line.then(run, run); line = job.catch(() => undefined); return job as Promise<void>;
}

/* ---------------------------------------------------------------- the receipt as bytes (see escpos.ts) */

export async function printCanvas(canvas: HTMLCanvasElement, copies = 1, kick = false) {
  const body = raster(canvas);
  const parts: ArrayLike<number>[] = [INIT, kick && devices.drawer === 'printer' ? KICK(devices.drawer_pin) : []];
  for (let i = 0; i < copies; i++) parts.push(body, FEED_CUT(devices.cut));
  await send(concat(...parts));
}
export async function kickDrawer() {
  if (!drawerReady()) throw new Error(t('الدرج مش متوصل بطابعة مباشرة'));
  await send(concat(INIT, KICK(devices.drawer_pin)));
}
export const paperPx = (w: 58 | 80) => (w === 58 ? 384 : 576);
