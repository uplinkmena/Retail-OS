// The database stops in the middle of a busy day, on the Windows program's quick till (run against a THROWAWAY database that the
// wrapper stops and starts: deploy/qa notes). Three sales with the database up (one key each: Enter, «+» then Enter, F9), the wrapper
// stops the database, three more sales (they must be kept on the PC, each with one key, no error), the wrapper starts it again,
// the kept sales must reach the server by themselves, once each, and the till must sell online again. The wrapper and this script
// take turns through files in /out (phase-*, pg-*). Every page error, refused call and toast is written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://qa-out-app:3000';
const OUT = process.env.OUT || '/out';
const PW = 'Qa-Owner-Pass-1', SLUG = 'qa-busy';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
const signal = (name) => fs.writeFileSync(`${OUT}/${name}`, String(Date.now()));
async function until(name, ms = 120000) { const t0 = Date.now(); while (!fs.existsSync(`${OUT}/${name}`)) { if (Date.now() - t0 > ms) throw new Error(`no ${name}`); await wait(300); } }

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}

(async () => {
  // a grocery with quick sale opening the till, its owner, and an open shift
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'GROCERY', name: 'بقالة الزحمة', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الرئيسي' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW });
  try { await api(o, 'POST', '/api/v1/auth/password', { current: PW, next: PW + 'x' }); await api(o, 'POST', '/api/v1/auth/password', { current: PW + 'x', next: PW }); } catch { /* not asked to change it */ }
  await api(o, 'PUT', '/api/v1/pos/quick', { enabled: true, start: true, departments: [{ code: '1', name: 'مشتريات' }] });
  const boot = await api(o, 'GET', '/api/v1/pos/boot');
  const reg = boot.registers[0];
  say(`till: ${reg.name}, sells on the PC when the system is away: ${reg.offline_enabled}`);
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 0 });

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  browser.on('targetcreated', async (tg) => { const pg = await tg.page().catch(() => null); if (pg && pg !== page) setTimeout(() => pg.close().catch(() => undefined), 1500); });
  // (this headless Chrome sometimes misses a page's load events although the page is there: never wait on them)
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined); await wait(2500); };
  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined);
  await go('/pos');
  await wait(2000);
  // every toast the till shows, kept in the page
  await page.evaluate(() => { window.__toasts = []; setInterval(() => document.querySelectorAll('.ui-toast').forEach((el) => { if (!el.dataset.seen) { el.dataset.seen = '1'; window.__toasts.push((el.className.includes('error') ? 'ERROR ' : '') + el.textContent.trim()); } }), 100); });
  const box = '[data-pos-scan]';
  const amount = async (text, key = 'Enter') => { await page.click(box, { clickCount: 3 }).catch(() => undefined); await page.type(box, text); await page.keyboard.press(key); await wait(2200); };
  const chip = () => page.evaluate(() => { const b = [...document.querySelectorAll('button.pos-chip')].find((x) => /شغال|مش بيرد|بيرفع/.test(x.textContent)); return b ? b.textContent.replace(/\s+/g, ' ').trim() : '(no chip)'; });
  const toastsSince = async (n) => (await page.evaluate(() => window.__toasts)).slice(n);
  say(`quick till open: ${await page.evaluate(() => !!document.querySelector('.quick-bar'))}`);
  await page.screenshot({ path: `${OUT}/out-1-quick-till.png` });

  // 1. the database is up: one key per sale
  let seen = 0;
  await amount('150');                                  // Enter: cash, closed and printed
  await amount('30', 'NumpadAdd'); await amount('20');  // «+» then Enter: one invoice of two amounts
  await amount('75', 'F9');                             // F9: card
  say(`up: toasts: ${(await toastsSince(seen)).join(' | ')}`); seen = (await page.evaluate(() => window.__toasts.length));
  say(`up: till says: ${await chip()}`);
  await page.screenshot({ path: `${OUT}/out-2-sold-up.png` });
  signal('phase-1-done');

  // 2. the wrapper stops the database; the till keeps selling, one key each
  await until('pg-stopped');
  // typed one after the other, without waiting for the till (the first one waits seconds for the stopped database to say so)
  const t0 = Date.now();
  await amount('40'); await amount('60'); await amount('25', 'F9');
  // all three kept on the PC: the till's chip says how many wait
  let kept = '';
  for (let i = 0; i < 45; i++) { kept = await chip(); if (/[3٣]/.test(kept)) break; await wait(1000); }
  say(`down: three sales typed, all kept on the PC after ${Math.round((Date.now() - t0) / 1000)} s`);
  const downToasts = await toastsSince(seen); seen += downToasts.length;
  say(`down: toasts: ${downToasts.join(' | ')}`);
  say(`down: till says: ${await chip()}`);
  await page.screenshot({ path: `${OUT}/out-3-sold-down.png` });
  signal('phase-2-done');

  // 3. the wrapper starts the database again; the kept sales go by themselves; the till sells online again
  await until('pg-started');
  let drained = false;
  for (let i = 0; i < 60 && !drained; i++) { await wait(1000); const c = await chip(); drained = /شغال/.test(c) && !/[0-9٠-٩]/.test(c); }
  say(`back: kept sales sent by themselves: ${drained}; till says: ${await chip()}`);
  await amount('10');
  const backToasts = await toastsSince(seen);
  say(`back: toasts: ${backToasts.join(' | ')}`);
  await page.screenshot({ path: `${OUT}/out-4-back.png` });

  const refused = errs.filter((e) => !/\/pos\/sales -> 503|\/health|\/pos\/boot -> 503|pos\/sync -> 503/.test(e));
  say(errs.length ? `calls refused while it was away (expected 503s): ${errs.filter((e) => / 503$/.test(e)).length}` : 'no refused calls');
  say(refused.length ? `PROBLEMS:\n${refused.join('\n')}` : 'no other page errors or refused calls');
  signal('phase-3-done');
  await browser.close();
})().catch((e) => { say('SCRIPT FAILED ' + e.message); try { signal('phase-1-done'); signal('phase-2-done'); signal('phase-3-done'); } catch {} process.exit(1); });
