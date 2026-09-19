import { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { pone } from '../../platform/db';
import { variantPath } from '../../platform/media';

/**
 * GET /media/:id/:variant.webp — public images only (logos now, product photos in M2).
 * Files are immutable (content-addressed), so they are cached for a year.
 */
export async function mediaServeRoutes(app: FastifyInstance) {
  app.get('/media/:id/:file', async (req, reply) => {
    const p = z.object({ id: z.string().uuid(), file: z.string().regex(/^[a-z]{2,3}\.webp$/) }).safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'not_found' });
    const m = await pone<any>(`SELECT storage_key, is_public, status FROM media_assets WHERE id=$1`, [p.data.id]);
    if (!m || !m.is_public || m.status !== 'active') return reply.code(404).send({ error: 'not_found' });
    const file = variantPath(m.storage_key, p.data.file.replace('.webp', ''));
    if (!file) return reply.code(404).send({ error: 'not_found' });
    reply.header('Content-Type', 'image/webp').header('Cache-Control', 'public, max-age=31536000, immutable').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });
}
