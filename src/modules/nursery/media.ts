import { FastifyReply } from 'fastify';
import fs from 'node:fs';
import { PoolClient } from 'pg';
import { row } from '../../platform/db';
import { errors } from '../../platform/errors';
import { storeImage, variantPath } from '../../platform/media';

/**
 * Photos of children. Stored like every image (decoded and re-encoded, EXIF and GPS gone) but never public:
 * the media row is `is_public = false` and kind `nursery`, so the open /media door refuses it, and the only
 * ways in are the two below — staff of the same nursery, or a family asking for a photo of their own child.
 */

export async function saveNurseryPhoto(c: PoolClient, tenantId: string, userId: string | null, buf: Buffer, mime: string, name: string | null): Promise<{ id: string }> {
  const img = await storeImage(buf, mime, 'nursery');
  const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name)
    VALUES ($1,'nursery',$2,$3,$4,$5,$6,$7,$8,false,$9,$10) RETURNING id`, [tenantId, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), userId, name]);
  return { id: m!.id };
}

export async function sendPhoto(reply: FastifyReply, storageKey: string, variant: string) {
  const file = variantPath(storageKey, variant);
  if (!file) return reply.code(404).send({ error: 'not_found' });
  reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=86400').header('X-Content-Type-Options', 'nosniff');
  return reply.send(fs.createReadStream(file));
}

/** Staff: any nursery photo of their own nursery. */
export async function staffPhoto(c: PoolClient, tenantId: string, id: string): Promise<string> {
  const m = await row<any>(c, `SELECT storage_key FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind IN ('nursery','avatar') AND status='active'`, [tenantId, id]);
  if (!m) throw errors.notFound('Photo');
  return m.storage_key;
}

/**
 * A family: the photo must be of a child they are on the list of — the child's own picture, or a photo on an
 * entry of that child that is meant for parents and not taken back — or the photo of a person on that list.
 */
export async function familyPhoto(c: PoolClient, tenantId: string, customerId: string, id: string): Promise<string> {
  const m = await row<any>(c, `
    WITH mine AS (SELECT l.child_id FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND p.customer_id=$2 AND p.status='active')
    SELECT ma.storage_key FROM media_assets ma WHERE ma.tenant_id=$1 AND ma.id=$3 AND ma.status='active' AND (
      EXISTS (SELECT 1 FROM nursery_children k WHERE k.tenant_id=$1 AND k.photo_media_id=ma.id AND k.id IN (SELECT child_id FROM mine))
      OR EXISTS (SELECT 1 FROM nursery_entries e WHERE e.tenant_id=$1 AND e.media_ids @> ARRAY[ma.id] AND e.for_parents AND e.deleted_at IS NULL AND e.child_id IN (SELECT child_id FROM mine))
      OR EXISTS (SELECT 1 FROM nursery_people p JOIN nursery_child_people l ON l.person_id=p.id AND l.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.photo_media_id=ma.id AND l.child_id IN (SELECT child_id FROM mine)))`,
    [tenantId, customerId, id]);
  if (!m) throw errors.notFound('Photo');
  return m.storage_key;
}
