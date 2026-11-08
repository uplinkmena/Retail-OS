import { z } from 'zod';
import { FastifyRequest } from 'fastify';
import type { Actor } from './audit';

/** limit/offset are clamped (1..200, >=0) rather than rejected so a sloppy client still gets a sane page. */
export const pageSchema = z.object({ limit: z.coerce.number().int().catch(50).transform((n) => Math.max(1, Math.min(200, n))).default(50), offset: z.coerce.number().int().catch(0).transform((n) => Math.max(0, n)).default(0) });
export function page(query: any) { return pageSchema.parse(query || {}); }
/** Build an ORDER BY from a whitelist so callers can sort without SQL injection. */
export function orderBy(sort: string | undefined, allowed: Record<string, string>, fallback: string): string {
  if (!sort) return fallback;
  const desc = sort.startsWith('-');
  const key = desc ? sort.slice(1) : sort;
  const col = allowed[key];
  return col ? `${col} ${desc ? 'DESC' : 'ASC'} NULLS LAST` : fallback;
}
export function like(s?: string | null) { return s ? `%${s.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null; }
export const uuid = z.string().uuid();
export const idParam = z.object({ id: uuid });

/** Optional text: trims, turns '' into null. */
export const optText = (max = 200) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
export const phone = z.string().trim().max(30).regex(/^[+0-9 ()-]*$/, 'digits only').nullish().transform((v) => (v ? v.replace(/[\s()-]/g, '') : null));
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const slugSchema = z.string().trim().toLowerCase().min(3).max(40).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'lowercase letters, digits and dashes');
export const usernameSchema = z.string().trim().toLowerCase().min(3).max(40).regex(/^[a-z0-9._-]+$/, 'letters, digits, dot, dash, underscore');
/**
 * The shortest password allowed. The Windows program takes any password the shop likes (digits, letters or both; Ibrahim:
 * «ميبقاش في شرط»): it sits on the shop's own PC behind its door, with no line to the world. A server on the internet keeps
 * eight characters, because anyone may try to sign in to it. Read from the environment itself, as config.edition does, so these
 * helpers load without the database settings that config insists on.
 */
export const PASSWORD_MIN = process.env.EDITION === 'desktop' ? 1 : 8;
export const passwordSchema = z.string().min(PASSWORD_MIN, PASSWORD_MIN > 1 ? `at least ${PASSWORD_MIN} characters` : 'required').max(128);

/** Actor for audit rows built from the authenticated request. */
export function actorOf(req: FastifyRequest): Actor {
  const r = req as any;
  const base = { ip: req.ip, ua: req.headers['user-agent'] as string, requestId: req.id as string };
  // first, because a key's guard sets req.staff too: the work is written under a person's name, but the
  // log has to say a machine did it and which key it was
  if (r.apiKey) return { type: 'api', id: r.apiKey.id, label: `api:${r.apiKey.name}`, ...base };
  if (r.staff) return { type: 'user', id: r.staff.id, label: r.staff.username, ...base };
  if (r.platformAdmin) return { type: 'platform', id: r.platformAdmin.id, label: `uplink:${r.platformAdmin.email}`, ...base };
  return { type: 'system', label: 'anonymous', ...base };
}
