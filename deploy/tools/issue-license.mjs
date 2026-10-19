#!/usr/bin/env node
/**
 * Issues a licence for a copy of Trendora Cloud, and makes the key pair to issue them with.
 *
 * This exists so the product can be tested — and sold — before the licensing server is finished, and so
 * there is always a way to cut a licence by hand when something is on fire on a Friday. The licence it
 * produces is exactly what the server must produce: a JWS compact token (`header.payload.signature`)
 * signed with Ed25519, which this product verifies with the public half alone.
 *
 *   node issue-license.mjs --keygen                      → writes licensor-private.pem + prints the public key
 *   node issue-license.mjs --key licensor-private.pem \
 *        --customer "سوبر ماركت الياسمين" --days 365 \
 *        --limits stores=1,branches=3,registers=5,users=20
 *
 * The private key never belongs anywhere near a customer's machine, or this repository.
 */
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args.set(a.slice(2), process.argv[i + 1]?.startsWith('--') || i + 1 >= process.argv.length ? true : process.argv[++i]);
}
const die = (m) => { console.error(`\n[x] ${m}\n`); process.exit(1); };
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

if (args.has('keygen')) {
  const out = typeof args.get('keygen') === 'string' ? args.get('keygen') : 'licensor-private.pem';
  if (existsSync(out)) die(`${out} exists already. Issuing keys are not something to overwrite by accident.`);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  writeFileSync(out, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  chmodSync(out, 0o600);
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  writeFileSync(`${out}.pub`, pub);
  console.log(`\nprivate key → ${out}   (600; this never leaves your machine)`);
  console.log(`public key  → ${out}.pub\n`);
  console.log('Put the public key into BUILT_IN_KEYS in src/platform/license.ts before building what you sell,');
  console.log('or hand it to a running copy as LICENSE_PUBLIC_KEY for testing:\n');
  console.log(pub);
  process.exit(0);
}

const keyPath = args.get('key') || 'licensor-private.pem';
if (!existsSync(keyPath)) die(`No issuing key at ${keyPath}. Make one with --keygen.`);
const key = createPrivateKey(readFileSync(keyPath));

const days = args.get('days') === undefined ? 365 : Number(args.get('days'));
if (Number.isNaN(days)) die('--days takes a number, or 0 for a licence that never ends.');

const limits = {};
for (const pair of String(args.get('limits') || '').split(',').filter(Boolean)) {
  const [k, v] = pair.split('=');
  if (!['stores', 'branches', 'registers', 'users'].includes(k)) die(`Unknown limit "${k}"`);
  limits[k] = Number(v) || 0;
}

const now = Math.floor(Date.now() / 1000);
const claims = {
  iss: args.get('issuer') || 'uplink-licensor',
  sub: args.get('id') || `LIC-${randomUUID().slice(0, 8).toUpperCase()}`,
  aud: args.get('product') || 'trendora-cloud',
  iat: now,
  ...(days > 0 ? { exp: now + Math.round(days * 86400) } : {}),
  customer: { name: args.get('customer') || 'UPLINK', ...(args.get('phone') ? { phone: args.get('phone') } : {}) },
  plan: args.get('plan') || 'standard',
  grace_days: args.get('grace') === undefined ? 14 : Number(args.get('grace')),
  ...(Object.keys(limits).length ? { limits } : {}),
  ...(args.get('features') ? { features: String(args.get('features')).split(',').filter(Boolean) } : {}),
  ...(args.get('install') ? { install_id: String(args.get('install')) } : {}),
};

const header = { alg: 'EdDSA', typ: 'JWT', ...(args.get('kid') ? { kid: String(args.get('kid')) } : {}) };
const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
const token = `${body}.${b64url(sign(null, Buffer.from(body), key))}`;

if (args.has('quiet')) { console.log(token); process.exit(0); }
console.log('');
console.log(`licence   : ${claims.sub}`);
console.log(`customer  : ${claims.customer.name}`);
console.log(`product   : ${claims.aud}`);
console.log(`ends      : ${claims.exp ? new Date(claims.exp * 1000).toISOString().slice(0, 10) : 'never'}${claims.exp ? ` (+${claims.grace_days} days of grace)` : ''}`);
if (Object.keys(limits).length) console.log(`limits    : ${Object.entries(limits).map(([k, v]) => `${k}=${v}`).join(' ')}`);
if (claims.install_id) console.log(`tied to   : ${claims.install_id}`);
console.log('');
console.log(token);
console.log('');
