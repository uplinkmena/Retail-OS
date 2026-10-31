import { reactive, watch } from 'vue';
import { t } from '../i18n';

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
  drawer: 'none' | 'printer';
  drawer_pin: 2 | 5;
  open_on_cash: boolean;
};
const KEY = 'ros.devices';
const DEFAULTS: DeviceCfg = { printer: 'browser', width: 80, auto_print: false, cut: true, baud: 9600, usb: null, drawer: 'none', drawer_pin: 2, open_on_cash: true };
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
export async function pairSerial(): Promise<void> { await nav.serial.requestPort(); devices.printer = 'serial'; }

async function usbSend(bytes: Uint8Array) {
  const all = await nav.usb.getDevices();
  const d = all.find((x: any) => devices.usb && x.vendorId === devices.usb.vendorId && x.productId === devices.usb.productId) || all[0];
  if (!d) throw new Error(t('الطابعة مش متوصلة — وصّلها من «الطابعة والإيصال»'));
  if (!d.opened) await d.open();
  if (d.configuration === null) await d.selectConfiguration(1);
  for (const itf of d.configuration.interfaces) {
    for (const alt of itf.alternates) {
      const ep = alt.endpoints.find((e: any) => e.direction === 'out' && e.type === 'bulk');
      if (!ep) continue;
      if (!itf.claimed) await d.claimInterface(itf.interfaceNumber);
      for (let i = 0; i < bytes.length; i += 4096) await d.transferOut(ep.endpointNumber, bytes.slice(i, i + 4096));
      return;
    }
  }
  throw new Error(t('الجهاز ده مش طابعة إيصالات'));
}
async function serialSend(bytes: Uint8Array) {
  const p = (await nav.serial.getPorts())[0];
  if (!p) throw new Error(t('الطابعة مش متوصلة — وصّلها من «الطابعة والإيصال»'));
  if (!p.writable) await p.open({ baudRate: devices.baud || 9600 });
  const w = p.writable.getWriter();
  try { await w.write(bytes); } finally { w.releaseLock(); }
}
export async function send(bytes: Uint8Array) { if (devices.printer === 'usb') return usbSend(bytes); if (devices.printer === 'serial') return serialSend(bytes); throw new Error('browser'); }

/* ---------------------------------------------------------------- ESC/POS */

const INIT = [0x1b, 0x40];
const FEED_CUT = (cut: boolean) => [0x1b, 0x64, 4, ...(cut ? [0x1d, 0x56, 0x42, 0x00] : [])];
const KICK = (pin: 2 | 5) => [0x1b, 0x70, pin === 5 ? 1 : 0, 25, 250];

/** A drawn receipt as printer dots: Arabic is drawn by the browser, so any thermal printer prints it right. */
export function raster(canvas: HTMLCanvasElement): number[] {
  const w = canvas.width, h = canvas.height; const px = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const bw = Math.ceil(w / 8); const out: number[] = [];
  for (let y0 = 0; y0 < h; y0 += 255) {
    const rows = Math.min(255, h - y0);
    out.push(0x1d, 0x76, 0x30, 0x00, bw & 255, bw >> 8, rows & 255, rows >> 8);
    for (let y = y0; y < y0 + rows; y++) {
      for (let bx = 0; bx < bw; bx++) {
        let b = 0;
        for (let k = 0; k < 8; k++) {
          const x = bx * 8 + k; if (x >= w) continue;
          const i = (y * w + x) * 4; const a = px[i + 3];
          const lum = a < 128 ? 255 : 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          if (lum < 150) b |= 0x80 >> k;
        }
        out.push(b);
      }
    }
  }
  return out;
}

export async function printCanvas(canvas: HTMLCanvasElement, copies = 1, kick = false) {
  const body = raster(canvas);
  const bytes: number[] = [...INIT, ...(kick && devices.drawer === 'printer' ? KICK(devices.drawer_pin) : [])];
  for (let i = 0; i < copies; i++) bytes.push(...body, ...FEED_CUT(devices.cut));
  await send(new Uint8Array(bytes));
}
export async function kickDrawer() {
  if (!drawerReady()) throw new Error(t('الدرج مش متوصل بطابعة مباشرة'));
  await send(new Uint8Array([...INIT, ...KICK(devices.drawer_pin)]));
}
export const paperPx = (w: 58 | 80) => (w === 58 ? 384 : 576);
