import { reactive } from 'vue';
import { api } from '../api';
import { me } from './session';
import { REQUESTS, parseScale, type ScaleUnit } from '../lib/scale-parse';

/**
 * Reading the scale for the till. The Windows program reads it on the PC through its server (src/platform/scale.ts); a browser on
 * the web edition reads it itself with Chrome's serial port, once the shop has picked the port in Settings › الميزان (kept in
 * this browser only).
 */
export type WebScaleCfg = { on: boolean; baud: number; data_bits: 7 | 8; parity: 'none' | 'even' | 'odd'; stop_bits: 1 | 2; request: keyof typeof REQUESTS; unit: ScaleUnit; auto: boolean };
const KEY = 'ros-scale';
function loadCfg(): WebScaleCfg { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v) return v; } catch { /* a private window */ } return { on: false, baud: 9600, data_bits: 8, parity: 'none', stop_bits: 1, request: 'none', unit: 'kg', auto: true }; }
export const webScale = reactive<WebScaleCfg>(loadCfg());
export function saveWebScale() { try { localStorage.setItem(KEY, JSON.stringify(webScale)); } catch { /* a private window */ } }
export const hasSerial = () => typeof navigator !== 'undefined' && 'serial' in navigator;
const desk = () => me.value?.edition === 'desktop';
/** Is there a scale this till can read? */
export function scaleReady(): boolean { return desk() ? !!me.value?.tenant.pc_scale?.on : webScale.on && hasSerial(); }
export function scaleAuto(): boolean { return desk() ? !!me.value?.tenant.pc_scale?.auto : webScale.auto; }

export type Reading = { kg: number; stable: boolean } | { error: string };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function webRead(cfg: WebScaleCfg): Promise<Reading> {
  const serial = (navigator as any).serial; if (!serial) return { error: 'no_serial' };
  const [port] = await serial.getPorts(); if (!port) return { error: 'no_port' };
  try { await port.open({ baudRate: cfg.baud, dataBits: cfg.data_bits, parity: cfg.parity, stopBits: cfg.stop_bits }); } catch { return { error: 'port_busy' }; }
  try {
    const req = REQUESTS[cfg.request] || '';
    if (req && port.writable) { const w = port.writable.getWriter(); await w.write(new TextEncoder().encode(req)); w.releaseLock(); }
    const reader = port.readable.getReader(); const dec = new TextDecoder(); let buf = ''; const until = Date.now() + 700;
    while (Date.now() < until) {
      const r: any = await Promise.race([reader.read(), sleep(Math.max(0, until - Date.now())).then(() => ({ timeout: true }))]);
      if (r.timeout || r.done) break;
      buf += dec.decode(r.value, { stream: true });
    }
    await reader.cancel().catch(() => undefined); reader.releaseLock();
    return parseScale(buf, cfg.unit) || { error: 'no_weight' };
  } catch { return { error: 'read_failed' }; } finally { await port.close().catch(() => undefined); }
}
/** One reading, from wherever this till reads its scale. */
export async function readScaleNow(): Promise<Reading> {
  if (desk()) { try { const r = await api.get('/api/v1/scale/read'); return r.ok ? { kg: r.kg, stable: r.stable } : { error: r.error || 'read_failed' }; } catch { return { error: 'read_failed' }; } }
  return webRead(webScale);
}
export const SCALE_ERR: Record<string, string> = {
  no_port: 'الميزان مش متوصل، أو المنفذ اتغيّر. شوف «الإعدادات › الميزان».', port_busy: 'برنامج تاني ماسك منفذ الميزان. اقفله وجرّب تاني.',
  no_weight: 'الميزان مبعتش وزن. اتأكد إنه شغال والكابل متركب، وإن السرعة صح.', bad_settings: 'إعدادات الميزان ناقصة.', read_failed: 'مقدرناش نقرا الميزان.', no_serial: 'المتصفح ده مش بيقرا الميزان. استخدم Chrome أو Edge على الكمبيوتر.',
};
