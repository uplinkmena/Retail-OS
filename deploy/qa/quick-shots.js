// «البيع السريع» at the till, driven as a cashier would: the owner turns it on with two departments, the till opens on the amount box,
// 300 Enter, ↓ to the second department, 3*25 Enter, Enter on the empty box closes the sale (cash) and the box is back; then a
// sale paid by card (F9), Esc back to the usual till and «1» Enter into quick sale again. What the sale wrote is read back from the
// receipt door. Runs on the throwaway store seeded by dash-seed.js. Every claim is checked; page errors and refused calls are written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'yasmin-market';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
const check = (ok, what) => { if (!ok) failed++; say(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errs.push('CONSOLE ' + m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$|pos\/scan|pos\/search/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2600); };
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); } };
  const api = (method, path, body) => page.evaluate(async (m, p, b) => { const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; }, method, path, body);
  const body = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  const lines = () => page.evaluate(() => [...document.querySelectorAll('.scan-row:not(.head)')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
  const inQuick = () => page.evaluate(() => !!document.querySelector('.quick-bar') && document.activeElement === document.querySelector('#pos-scan'));
  const typeEnter = async (s) => { if (s) await page.keyboard.type(s, { delay: 60 }); await page.keyboard.press('Enter'); await wait(1200); };
  const lastSale = async () => { const l = (await api('GET', '/api/v1/sales?limit=1')).body; const id = l?.items?.[0]?.id; return id ? (await api('GET', `/api/v1/pos/sales/${id}/receipt`)).body : null; };

  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);

  // the owner's settings
  const on = await api('PUT', '/api/v1/pos/quick', { enabled: true, start: true, departments: [{ code: '1', name: 'مشتريات' }, { code: '2', name: 'خضار' }] });
  check(on.status === 200 && on.body.departments.length === 2 && on.body.departments[0].variant_id, `quick sale on with two departments (${on.status})`);
  await go('/settings/pos'); await unlock(); await wait(800);
  await page.evaluate(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent.includes('البيع السريع')); h?.closest('.panel')?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); });
  await wait(500); await page.screenshot({ path: `${OUT}/01-settings-quick.png` });
  // the department names sit in input boxes, which are not page text
  const names = await page.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value));
  check((await body()).includes('تشغيل البيع السريع') && names.includes('مشتريات') && names.includes('خضار'), 'the settings show the switch and the departments');

  // the till opens on the amount box
  await go('/pos'); await wait(600);
  const pick = await page.$('.pos-picks .pick'); if (pick) { await pick.click(); await wait(1800); }
  check(await inQuick(), 'the till opens on the amount box, focused');
  await page.screenshot({ path: `${OUT}/02-till-quick-empty.png` });
  await typeEnter('300');
  let l = await lines();
  check(l.length === 1 && l[0].includes('مشتريات') && l[0].includes('300.00'), `300 Enter: one line «مشتريات» 300 (${l.join(' | ')})`);
  await page.keyboard.press('ArrowDown'); await wait(300);
  check(await page.evaluate(() => document.querySelector('.quick-dept.on')?.textContent.includes('خضار')), '↓ moves to «خضار»');
  await typeEnter('3*25');
  l = await lines();
  check(l.length === 2 && l[1].includes('خضار') && l[1].includes('75.00'), `3*25 Enter: «خضار» 75 (${l[1] || ''})`);
  await page.screenshot({ path: `${OUT}/03-till-two-lines.png` });
  check((await body()).includes('375.00'), 'the total reads 375');
  await typeEnter(''); await wait(1500);
  let s = await lastSale();
  check(!!s && Number(s.sale.total) === 375 && s.payments[0].method === 'cash' && s.lines.map((x) => x.name).join('|') === 'مشتريات|خضار', `Enter on the empty box: sold 375 in cash, lines ${s && s.lines.map((x) => `${x.name} ${x.total}`).join(', ')}`);
  check((await body()).includes('اتطبعت'), 'said «اتطبعت»');
  check((await lines()).length === 0 && (await inQuick()), 'the basket is empty and the amount box is back, focused');
  await page.screenshot({ path: `${OUT}/04-till-after-sale.png` });

  // paid by card: the amount, F9, Enter
  await typeEnter('120');
  await page.keyboard.press('F9'); await wait(400);
  await typeEnter(''); await wait(1500);
  s = await lastSale();
  check(!!s && Number(s.sale.total) === 120 && s.payments[0].method === 'card', `F9 then Enter: 120 by card (${s && s.payments[0].method})`);

  // Esc steps back to the usual till; «1» Enter opens quick sale again
  await page.keyboard.press('Escape'); await wait(500);
  check(await page.evaluate(() => !document.querySelector('.quick-bar') && !!document.querySelector('.scan-bar')), 'Esc on an empty quick sale: the usual till');
  await page.focus('#pos-scan'); await typeEnter('1');
  check(await inQuick(), '«1» Enter in the barcode box: quick sale again');
  // a barcode scanned into the amount box is a product, not an amount
  const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };
  await page.keyboard.type(gtin('62213' + String(1).padStart(7, '0')), { delay: 6 }); await page.keyboard.press('Enter'); await wait(1500);
  l = await lines();
  check(l.length === 1 && !l[0].includes('مشتريات'), `a scanned barcode adds the product itself (${l[0] || 'nothing'})`);
  await page.keyboard.press('Escape'); await wait(600);
  const yes = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إلغاء الفاتورة') && x.closest('.ui-modal')); b?.click(); return !!b; });
  await wait(600);

  // off: the till is the usual one, and the department items are gone from everywhere
  const off = await api('PUT', '/api/v1/pos/quick', { enabled: false, start: true, departments: [{ code: '1', name: 'مشتريات' }] });
  check(off.status === 200 && off.body.enabled === false, 'turned off again');
  const search = (await api('GET', '/api/v1/pos/search?q=' + encodeURIComponent('مشتريات'))).body;
  check(Array.isArray(search?.items) && search.items.length === 0, 'the hidden items are not in the till search');
  await go('/pos'); await wait(800);
  check(await page.evaluate(() => !document.querySelector('.quick-bar')), 'off: the till opens as usual');
  void yes;
  say(errs.length ? errs.join('\n') : 'no page errors, no refused calls');
  say(`failed=${failed}`);
  await browser.close();
})().catch((e) => { say('SCRIPT ERROR ' + (e.stack || e)); process.exit(1); });
