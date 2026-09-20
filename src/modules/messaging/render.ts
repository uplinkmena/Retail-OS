import { EventDef } from './events';

/**
 * Filling a template and writing a phone number the way WhatsApp wants it.
 *
 * One rule beyond plain substitution: a line holding a variable that came out empty disappears completely.
 * That is what lets a single receipt template serve a sale with a discount and a sale without one, without
 * printing "الخصم:  ج.م" to a customer who did not get a discount.
 */

const VAR = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

export function varsUsed(body: string): string[] {
  return [...new Set([...String(body || '').matchAll(VAR)].map((m) => m[1]))];
}

export type Vars = Record<string, string | number | null | undefined>;

export function render(body: string, vars: Vars): string {
  const val = (k: string) => {
    const v = vars[k];
    return v === null || v === undefined ? '' : String(v).trim();
  };
  const out: string[] = [];
  for (const line of String(body || '').split('\n')) {
    const used = [...line.matchAll(VAR)].map((m) => m[1]);
    const filled = line.replace(VAR, (_, k) => val(k));
    if (used.some((k) => val(k) === '')) continue;   // an empty variable takes its whole line with it
    out.push(filled.replace(/[ \t]+$/, ''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** What the store sees while editing: the template filled with the event's sample values. */
export function preview(def: EventDef, body?: string): string {
  const samples: Vars = {};
  for (const v of def.vars) samples[v.key] = v.sample;
  return render(body ?? def.body, samples);
}

const DIAL: Record<string, string> = { EG: '20', SA: '966', AE: '971', KW: '965', QA: '974', BH: '973', OM: '968', JO: '962', LY: '218', SD: '249', IQ: '964', LB: '961', MA: '212', DZ: '213', TN: '216', PS: '970', YE: '967', SY: '963' };

/**
 * A phone as WhatsApp addresses it: +<country><number>. Stores type 010…, some type +2010…, some paste 0020….
 * Returns null when there is nothing usable, and the caller then simply does not send.
 */
export function waPhone(raw: string | null | undefined, country = 'EG'): string | null {
  let s = String(raw || '').replace(/[^\d+]/g, '');
  if (!s) return null;
  const dial = DIAL[String(country || 'EG').toUpperCase()] || '20';
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+')) {
    if (s.startsWith('0')) s = `+${dial}${s.replace(/^0+/, '')}`;
    else if (s.startsWith(dial)) s = `+${s}`;
    else s = `+${dial}${s}`;
  }
  const digits = s.slice(1);
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

/** Same number written two ways must not become two customers or two messages. */
export const samePhone = (a?: string | null, b?: string | null, country = 'EG') => !!a && !!b && waPhone(a, country) === waPhone(b, country);

/**
 * Every way one number may already be sitting in the database: +201012345678, 201012345678, 01012345678.
 * A shop typed it one way years ago and the customer proves it another way today — they are one person.
 */
export function phoneCandidates(raw: string | null | undefined, country = 'EG'): string[] {
  const e164 = waPhone(raw, country);
  if (!e164) return [];
  const dial = DIAL[String(country || 'EG').toUpperCase()] || '20';
  const digits = e164.slice(1);
  const out = new Set<string>([e164, digits]);
  if (digits.startsWith(dial)) out.add(`0${digits.slice(dial.length)}`);
  return [...out];
}
