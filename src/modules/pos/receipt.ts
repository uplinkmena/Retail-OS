import { z } from 'zod';
import QRCode from 'qrcode';
import { optText } from '../../platform/http';

/**
 * How the store's receipt looks — one design for every till in the store. Which printer a till prints on, and
 * whether its drawer opens, belongs to that computer and is kept there (web/src/app/devices.ts).
 */
export type ReceiptSettings = {
  paper: '80' | '58' | 'a4';
  show_logo: boolean; show_address: boolean; show_phone: boolean; show_tax_no: boolean; show_cr: boolean;
  show_cashier: boolean; show_customer: boolean; show_barcode: boolean;
  qr: 'none' | 'shop' | 'custom'; qr_url: string | null; qr_label: string | null;
  header: string | null; footer: string | null; policy: string | null; thanks: string;
  font: 'normal' | 'large'; copies: number;
};
export const RECEIPT_DEFAULTS: ReceiptSettings = {
  paper: '80', show_logo: true, show_address: true, show_phone: true, show_tax_no: true, show_cr: false, show_cashier: true, show_customer: true, show_barcode: true,
  qr: 'shop', qr_url: null, qr_label: 'اطلب من موبايلك', header: null, footer: null, policy: null, thanks: 'شكرًا لزيارتك', font: 'normal', copies: 1,
};

/** The store's receipt design; an older store's header and footer (branding / till settings) carry over until it saves one. */
export function receiptSettings(settings: any, branding: any): ReceiptSettings {
  const saved = settings?.receipt || {};
  return { ...RECEIPT_DEFAULTS,
    header: branding?.receipt_header ?? null,
    footer: settings?.pos?.receipt_footer || branding?.receipt_footer || null,
    ...saved };
}

export const receiptIn = z.object({
  paper: z.enum(['80', '58', 'a4']),
  show_logo: z.boolean(), show_address: z.boolean(), show_phone: z.boolean(), show_tax_no: z.boolean(), show_cr: z.boolean(),
  show_cashier: z.boolean(), show_customer: z.boolean(), show_barcode: z.boolean(),
  qr: z.enum(['none', 'shop', 'custom']), qr_url: z.string().trim().url().max(300).nullish().or(z.literal('')).transform((v) => v || null), qr_label: optText(60),
  header: optText(300), footer: optText(300), policy: optText(400), thanks: z.string().trim().max(80).default(''),
  font: z.enum(['normal', 'large']), copies: z.coerce.number().int().min(1).max(3),
}).refine((r) => r.qr !== 'custom' || !!r.qr_url, { message: 'qr_url required', path: ['qr_url'] });

/** A QR code as rows of 0/1 — drawn as SVG on the page and as dots on a thermal printer, from the same matrix. */
export function qrRows(text: string): string[] {
  const q = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = q.modules.size; const out: string[] = [];
  for (let y = 0; y < n; y++) { let r = ''; for (let x = 0; x < n; x++) r += q.modules.get(y, x) ? '1' : '0'; out.push(r); }
  return out;
}
