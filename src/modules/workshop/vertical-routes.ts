import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage } from '../../platform/media';
import { publicUrl } from '../../platform/public-url';
import { MEASURES, createProfile, listProfiles, profileHistory, saveSizes, sizesOut, updateProfile, type TlCtx } from './tailor';
import { addProof, decide, listProofs, markSent, recordApproval, type PrCtx } from './press';
import { afterProof, tellCustomer, wsSettings, type WsCtx } from './core';

/** The tailor's and the print shop's own doors on the job engine: a customer's people and their sizes, and the proofs. */

const uuid = z.string().uuid();
const wctx = (req: FastifyRequest): WsCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, country: (t as any).country || 'EG', settings: wsSettings(t.settings) };
};
const tctx = (req: FastifyRequest): TlCtx => wctx(req);
const pctx = (req: FastifyRequest): PrCtx => wctx(req);

export async function tailorRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('tailoring'));

  app.get('/tailor/measures', { preHandler: need('job.view') }, async () => ({ measures: MEASURES }));

  /** Who has been measured: search by the customer's name or phone, or the person's name; the latest first. */
  app.get('/tailor/people', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default('') }).parse(req.query || {});
    const digits = q.q.replace(/\D/g, ''); const like = `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT p.id, p.person, p.gender, p.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
          (SELECT max(m.at) FROM tl_measures m WHERE m.tenant_id=p.tenant_id AND m.profile_id=p.id) AS last_at, (SELECT count(*)::int FROM tl_measures m WHERE m.tenant_id=p.tenant_id AND m.profile_id=p.id) AS times
        FROM tl_profiles p JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id
       WHERE p.tenant_id=$1 AND p.status='active' AND ($2 = '' OR cu.name ILIKE $3 OR p.person ILIKE $3 OR ($4 <> '' AND length($4) >= 4 AND regexp_replace(coalesce(cu.phone,''),'\\D','','g') LIKE '%' || $4 || '%'))
       ORDER BY last_at DESC NULLS LAST, p.created_at DESC LIMIT 40`, [t.id, q.q, like, digits])) }));
  });

  /** One customer's people, each with the newest sizes, the set before it, and what changed. */
  app.get('/tailor/profiles', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ customer_id: uuid }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await listProfiles(c, t.id, q.customer_id) }));
  });
  app.get('/tailor/profiles/:id', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT p.*, cu.name AS customer_name, cu.phone AS customer_phone FROM tl_profiles p JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.id=$2`, [t.id, id]);
      if (!p) throw errors.notFound('Person');
      const mine = (await listProfiles(c, t.id, p.customer_id)).find((x) => x.id === id);
      return { profile: { ...p, latest: mine?.latest ?? null, previous: mine?.previous ?? null, diff: mine?.diff ?? {} }, history: (await profileHistory(c, t.id, id)).map((h) => ({ ...h, sizes: sizesOut(h.sizes) })) };
    });
  });
  const personIn = z.object({ person: z.string().trim().min(2).max(80), gender: z.enum(['male', 'female', 'child']).default('male'), notes: optText(300) });
  app.post('/tailor/profiles', { preHandler: need('job.manage') }, async (req, reply) => {
    const t = tenant(req); const b = personIn.extend({ customer_id: uuid, sizes: z.record(z.any()).optional() }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => { const p = await createProfile(c, tctx(req), b); if (b.sizes) await saveSizes(c, tctx(req), p.id, b.sizes); return { id: p.id }; });
  });
  app.put('/tailor/profiles/:id', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = personIn.partial().extend({ status: z.enum(['active', 'archived']).optional() }).parse(req.body);
    return withTenant(t.id, async (c) => ({ id: (await updateProfile(c, tctx(req), id, b)).id }));
  });
  app.post('/tailor/profiles/:id/sizes', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ sizes: z.record(z.any()) }).parse(req.body);
    return withTenant(t.id, async (c) => ({ saved: await saveSizes(c, tctx(req), id, b.sizes) }));
  });
}

export async function pressRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('print_shop'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  /** A new version of the artwork. The body is the picture itself; the note rides in the query. */
  app.post('/press/jobs/:id/proofs', { preHandler: need('job.work'), bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const q = z.object({ note: optText(300) }).parse(req.query || {}); const s = staff(req);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const img = await storeImage(req.body as Buffer, mime, 'order_photo');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by) VALUES ($1,'job',$2,$3,$4,$5,$6,$7,$8,false,$9) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id]);
      const proof = await addProof(c, pctx(req), id, { media_id: m!.id, note: q.note ?? null });
      await afterProof(c, wctx(req), id, 'added', q.note ?? null, s.name, proof.version);
      return { proof, proofs: await listProofs(c, t.id, id) };
    });
  });

  /** «ابعتها للعميل»: the proof is marked sent, and the customer is told on WhatsApp with the link to look at it and decide. */
  app.post('/press/proofs/:id/send', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const ctx = wctx(req);
      const { proof, job } = await markSent(c, ctx, id);
      await afterProof(c, ctx, job.id, 'sent', null, ctx.userLabel, proof.version);
      const link = `${await publicUrl()}/s/${t.slug}/jobs?tab=mine`;
      const sent = await tellCustomer(c, ctx, job, 'press_proof', { link, ver: String(proof.version) });
      return { sent, proof, proofs: await listProofs(c, t.id, job.id) };
    });
  });

  /** A decision recorded by hand — the customer agreed on the phone or on WhatsApp — with the words that say how. */
  app.post('/press/proofs/:id/decide', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ decision: z.enum(['approved', 'changes']), note: z.string().trim().min(2).max(400) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = wctx(req);
      const r = await decide(c, ctx, t.id, id, { decision: b.decision, note: b.note, by: 'staff' });
      await afterProof(c, ctx, r.job.id, b.decision, b.note, ctx.userLabel, r.proof.version);
      return { proof: r.proof, proofs: await listProofs(c, t.id, r.job.id) };
    });
  });

  /** An approval with no picture to attach: the customer brought print-ready files, or agreed by voice. */
  app.post('/press/jobs/:id/approval', { preHandler: need('job.manage') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ note: z.string().trim().min(2).max(400) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx = wctx(req);
      const proof = await recordApproval(c, ctx, id, b.note);
      await afterProof(c, ctx, id, 'approved', b.note, ctx.userLabel, proof.version);
      return { proof, proofs: await listProofs(c, t.id, id) };
    });
  });
}
