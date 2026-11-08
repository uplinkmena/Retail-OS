// The quick till starts the next invoice by itself (Ibrahim, 0.42.1): on a till with no printer fixed in Settings, each sale opens the
// receipt window to print; that window must close by itself once printed, and the amount box must be ready again with no click.
// Esc: drops amounts already put in (a new invoice), empties a typed amount, and on an empty box leaves the quick sale when the till
// does not open on it. Run against a THROWAWAY database (scratchpad qa-quicknew.sh).
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://qa-qn-app:3000';
const OUT = process.env.OUT || '/out';
const PW = 'Qa-Owner-Pass-1', SLUG = 'qa-quick';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'GROCERY', name: 'بقالة سريعة', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الرئيسي' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW });
  try { await api(o, 'POST', '/api/v1/auth/password', { current: PW, next: PW + 'x' }); await api(o, 'POST', '/api/v1/auth/password', { current: PW + 'x', next: PW }); } catch { /* not asked to change it */ }
  // the till does NOT open on the quick sale: «1» and Enter opens it, the way the bug showed (it used to drop back after each sale)
  await api(o, 'PUT', '/api/v1/pos/quick', { enabled: true, start: false, departments: [{ code: '1', name: 'مشتريات' }] });
  const boot = await api(o, 'GET', '/api/v1/pos/boot');
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: boot.registers[0].id, opening_float: 0 });

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  // the receipt windows: when each opened and when it went away (nothing here closes them)
  const wins = [];
  browser.on('targetcreated', (tg) => { if (tg.type() === 'page') wins.push({ t: tg, open: Date.now(), gone: 0 }); });
  browser.on('targetdestroyed', (tg) => { const w = wins.find((x) => x.t === tg); if (w) w.gone = Date.now(); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined); await wait(2500); };
  await go(`/login?store=${SLUG}`);
  wins.length = 0;
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined);
  await go('/pos');
  await page.evaluate(() => { window.__toasts = []; setInterval(() => document.querySelectorAll('.ui-toast').forEach((el) => { if (!el.dataset.seen) { el.dataset.seen = '1'; window.__toasts.push((el.className.includes('error') ? 'ERROR ' : '') + el.textContent.trim()); } }), 100); });
  const box = '[data-pos-scan]';
  const state = () => page.evaluate(() => ({ quick: !!document.querySelector('.quick-bar'), focused: !!document.activeElement?.matches?.('[data-pos-scan]'), typed: document.querySelector('[data-pos-scan]')?.value ?? null, lines: document.querySelectorAll('.scan-lines tr, .pos-lines li, [data-line]').length }));
  const keys = async (text) => { for (const ch of text) await page.keyboard.type(ch); };

  // open the quick sale: «1» and Enter in the barcode box
  await page.click(box).catch(() => undefined); await keys('1'); await page.keyboard.press('Enter'); await wait(800);
  say(`opened: ${JSON.stringify(await state())}`);

  // three sales, one key each, typed straight away: no click anywhere in between
  let open0 = wins.length;
  for (const amt of ['150', '40', '75']) {
    await keys(amt); await page.keyboard.press('Enter');
    await wait(4000);
    say(`after ${amt}: ${JSON.stringify(await state())}`);
  }
  await wait(12000);
  const rec = wins.slice(open0).map((w) => (w.gone ? `closed after ${Math.round((w.gone - w.open) / 100) / 10}s` : 'still open'));
  say(`receipt windows: ${rec.length} opened: ${rec.join(', ')}`);
  // headless Chrome has no print dialog to close, so it never says «afterprint» by itself: say it the way the real dialog does when the
  // cashier prints, and the window must go; and Esc must close one too
  const left = wins.slice(open0).filter((w) => !w.gone);
  for (const [i, w] of left.entries()) {
    const pg = await w.t.page().catch(() => null);
    if (!pg) continue;
    say(`  window ${i + 1}: ${(await pg.evaluate(() => location.pathname + location.search + ' «' + document.title + '»').catch((e) => e.message))}`);
    if (i === 0) { await pg.keyboard.press('Escape').catch(() => undefined); }
    else await pg.evaluate(() => window.dispatchEvent(new Event('afterprint'))).catch(() => undefined);
    await wait(1200);
    say(`  window ${i + 1} after ${i === 0 ? 'Esc' : 'the print dialog closed'}: ${w.gone ? 'closed' : 'STILL OPEN'}`);
  }
  await page.bringToFront();

  // Esc with an amount typed: the box empties, the quick sale stays
  await keys('99'); await page.keyboard.press('Escape'); await wait(500);
  say(`esc on a typed amount: ${JSON.stringify(await state())}`);
  // Esc with an amount put in by «+»: a new invoice at once, still the quick sale
  await keys('30'); await page.keyboard.press('NumpadAdd'); await wait(800);
  say(`after +: ${JSON.stringify(await state())}`);
  await page.keyboard.press('Escape'); await wait(800);
  say(`esc with a line: ${JSON.stringify(await state())}`);
  await page.screenshot({ path: `${OUT}/qn-1-new-invoice.png` });
  // Esc on an empty box: this till does not open on the quick sale, so it leaves it
  await page.keyboard.press('Escape'); await wait(800);
  say(`esc on empty: ${JSON.stringify(await state())}`);
  say(`toasts: ${(await page.evaluate(() => window.__toasts)).join(' | ')}`);
  say(errs.length ? `errors: ${errs.join(' | ')}` : 'errors: none');
  await browser.close();
})().catch((e) => { say('FAILED ' + e.message); process.exit(1); });
