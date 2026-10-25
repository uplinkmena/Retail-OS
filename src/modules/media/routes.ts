import { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { pone } from '../../platform/db';
import { variantPath } from '../../platform/media';
import { config } from '../../config';
import { loadPlatformAdmin, twoStepRequired } from '../../platform/auth';

/**
 * GET /media/:id/:variant.webp — public images only (logos now, product photos in M2).
 * Files are immutable (content-addressed), so they are cached for a year.
 */
export async function mediaServeRoutes(app: FastifyInstance, opts: { jwtVerify: (t: string) => any }) {
  /** A signed-in UPLINK reviewer may see catalogue photos that are still waiting for approval. */
  async function reviewer(req: any): Promise<boolean> {
    try { const p = opts.jwtVerify(req.cookies?.[config.platformCookie]); if (p?.k !== 'p') return false; const a = await loadPlatformAdmin(p.sub, Number(p.sv)); return !!a && !twoStepRequired(req, a); } catch { return false; }
  }
  app.get('/media/:id/:file', async (req, reply) => {
    const p = z.object({ id: z.string().uuid(), file: z.string().regex(/^[a-z]{2,3}\.webp$/) }).safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'not_found' });
    const m = await pone<any>(`SELECT tenant_id, storage_key, is_public, status FROM media_assets WHERE id=$1`, [p.data.id]);
    const ok = m && m.is_public && (m.status === 'active' || (m.tenant_id === null && m.status === 'pending' && (await reviewer(req))));
    if (!ok) return reply.code(404).send({ error: 'not_found' });
    const file = variantPath(m.storage_key, p.data.file.replace('.webp', ''));
    if (!file) return reply.code(404).send({ error: 'not_found' });
    reply.header('Content-Type', 'image/webp').header('Cache-Control', m.status === 'active' ? 'public, max-age=31536000, immutable' : 'private, no-store').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });
}
