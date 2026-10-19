/**
 * A stand-in for UPLINK WA, for QA only.
 *
 * It answers the calls Trendora Cloud makes on UPLINK WA's own /v1 paths — who does this key belong to, take this message, where did it
 * get to — so a throwaway instance can be driven from linking a number all the way to "delivered" without a
 * real WhatsApp account and without sending anything to a real phone.
 *
 *   node deploy/qa/wa-stub.js [port]
 *
 * The paths below are UPLINK WA's own (`app.register(v1Routes, { prefix: '/v1' })`). Keep them in step with it:
 * a stub that agrees with our client instead of with the real service proves nothing.
 *
 * Rules it follows on purpose: a key that does not start with sk_test_ is refused; a key containing
 * "notready" belongs to an account with no sending service and no subscription (the "linked but not allowed
 * to send" path a real account starts in); a number containing 999999 is rejected as invalid (the permanent
 * failure path); and every accepted message reports back as delivered the next time it is asked about.
 */
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const port = Number(process.argv[2] || 3000);
const sent = new Map();
const otps = new Map();

const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

http.createServer((req, res) => {
  const key = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1] || '';
  const url = new URL(req.url, 'http://stub');
  if (!key.startsWith('sk_test_')) return json(res, 401, { error: 'unauthorized', message: 'Invalid or missing API key' });

  if (req.method === 'GET' && url.pathname === '/v1/account') {
    const ready = !key.includes('notready');
    return json(res, 200, {
      client: { id: 'qa-client', name: 'QA WhatsApp', status: 'active', billing_mode: 'subscription' },
      sandbox: true,
      services: ready ? [{ code: 'whatsapp_notify', name_en: 'WhatsApp Notification', credit_cost: 1 }] : [],
      subscription: ready ? { plan: 'QA', monthly_limit: 1000, messages_used: sent.size, remaining: 1000 - sent.size } : null,
      wallet: null,
      sent_today: sent.size,
    });
  }
  if (req.method === 'GET' && url.pathname.startsWith('/v1/messages/')) {
    const id = url.pathname.split('/').pop();
    const m = sent.get(id);
    return m ? json(res, 200, { id, phone: m.phone, status: 'delivered', created_at: m.at }) : json(res, 404, { error: 'not_found' });
  }
  // customer sign-in: the carrier makes the code and checks it, so QA fixes it at 123456
  if (req.method === 'POST' && url.pathname === '/v1/otp/send') {
    let raw = '';
    req.on('data', (d) => (raw += d));
    return req.on('end', () => {
      let b = {};
      try { b = JSON.parse(raw || '{}'); } catch { return json(res, 400, { error: 'validation_error', message: 'bad json' }); }
      if (!b.phone || String(b.phone).includes('999999')) return json(res, 400, { error: 'invalid_phone', message: 'Phone number is not valid' });
      const id = randomUUID();
      otps.set(id, b.phone);
      json(res, 200, { request_id: id, phone: b.phone, expires_in: 300, message_id: randomUUID(), channel: 'whatsapp' });
    });
  }
  if (req.method === 'POST' && url.pathname === '/v1/otp/verify') {
    let raw = '';
    req.on('data', (d) => (raw += d));
    return req.on('end', () => {
      let b = {};
      try { b = JSON.parse(raw || '{}'); } catch { return json(res, 400, { error: 'validation_error', message: 'bad json' }); }
      if (!otps.has(b.request_id)) return json(res, 404, { error: 'otp_not_found', message: 'No pending code for this request' });
      if (String(b.code) !== '123456') return json(res, 200, { verified: false, attempts_left: 2, reason: 'wrong_code' });
      otps.delete(b.request_id);
      json(res, 200, { verified: true });
    });
  }
  if (req.method === 'POST' && url.pathname === '/v1/messages/send') {
    let raw = '';
    req.on('data', (d) => (raw += d));
    return req.on('end', () => {
      let b = {};
      try { b = JSON.parse(raw || '{}'); } catch { return json(res, 400, { error: 'validation_error', message: 'bad json' }); }
      if (key.includes('notready')) return json(res, 403, { error: 'service_not_enabled', message: 'This service is not enabled for this account' });
      if (!b.phone || String(b.phone).includes('999999')) return json(res, 400, { error: 'invalid_phone', message: 'Phone number is not valid' });
      const id = randomUUID();
      sent.set(id, { phone: b.phone, text: b.text, at: new Date().toISOString() });
      json(res, 200, { message_id: id, status: 'sent', phone: b.phone });
    });
  }
  json(res, 404, { error: 'not_found' });
}).listen(port, () => console.log(`wa-stub listening on ${port}`));
