import { FastifyInstance } from 'fastify';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { pone } from '../../platform/db';
import { sameSecret } from '../../platform/crypto';
import { applyReceipt } from './outbox';
import { recordInbound } from '../chat/service';

/**
 * What UPLINK WA tells us after the fact. It is the open door of this service, so it trusts nothing:
 * the store is named in the path but proves itself with an HMAC over the exact bytes we received, an old
 * signature is refused, and a receipt can only ever touch a message that store already sent.
 *
 * UPLINK WA reports sending and failing here. Delivered and read are asked for instead (see pollReceiptsTick),
 * because a client webhook does not carry them today.
 */

const MAX_SKEW_SECONDS = 300;

const STATE: Record<string, 'sent' | 'delivered' | 'read' | 'failed'> = {
  'message.sent': 'sent',
  'message.delivered': 'delivered',
  'message.read': 'read',
  'message.failed': 'failed',
};

export async function waWebhookRoutes(app: FastifyInstance) {
  // the signature covers the raw bytes, so this scope keeps the body as text and parses it itself
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));

  app.post('/webhook/:tenant', async (req, reply) => {
    const { tenant } = z.object({ tenant: z.string().uuid() }).parse(req.params);
    const raw = typeof req.body === 'string' ? req.body : '';
    const sig = String(req.headers['x-uplink-signature'] || '').replace(/^sha256=/, '');
    const ts = String(req.headers['x-uplink-timestamp'] || '');

    const conn = await pone<any>(`SELECT webhook_secret FROM wa_connections WHERE tenant_id=$1 AND status<>'disabled'`, [tenant]);
    if (!conn) return reply.code(404).send({ error: 'not_found' });
    if (!sig || !ts) return reply.code(401).send({ error: 'unsigned' });
    if (Math.abs(Date.now() / 1000 - Number(ts)) > MAX_SKEW_SECONDS) return reply.code(401).send({ error: 'stale' });
    if (!sameSecret(createHmac('sha256', conn.webhook_secret).update(`${ts}.${raw}`).digest('hex'), sig)) return reply.code(401).send({ error: 'bad_signature' });

    let payload: any = null;
    try { payload = JSON.parse(raw); } catch { return reply.code(400).send({ error: 'bad_json' }); }
    // a customer wrote to the shop: written down now, read by the dispatcher a moment later (chat ordering)
    if (payload?.event === 'message.received') {
      const d = payload?.data || {};
      if (!d.message_id || !d.phone) return { ok: true, ignored: true };
      const inbound = await recordInbound(tenant, { message_id: String(d.message_id), phone: String(d.phone), type: d.type, text: d.text ?? null });
      return { ok: true, inbound };
    }
    const state = STATE[String(payload?.event || '')];
    const messageId = payload?.data?.message_id;
    if (!state || !messageId) return { ok: true, ignored: true };   // an event we do not act on is still a good delivery

    const changed = await applyReceipt(tenant, { providerMessageId: String(messageId), state, error: payload?.data?.error ?? null, code: payload?.data?.error ? String(payload.data.error) : null });
    return { ok: true, changed };
  });
}
