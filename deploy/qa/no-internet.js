// The Windows program with the internet gone: the candidate (EDITION=desktop) and this browser share a docker network with no way
// out, the way a shop's PC still reaches its own system while the line to the world is down. The browser is also told the PC lost
// its network (navigator.onLine false + the «offline» event), the way Windows says so when the cable or the Wi-Fi goes.
// Then the owner works as usual: the home page, a sale at the till, settings. Everything that appears on the screen is written
// down — a bar at the top, a toast, an alert — and anything that talks about the internet or a lost connection is a failure.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://ni-cand:3000';
const OUT = '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2', SLUG = 'qa-noline';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
const WORDS = /إنترنت|انترنت|الإنترنت|الانترنت|اتصال|الاتصال|من غير نت|النت|الشبكة|offline|internet|connection/i;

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
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'SUPERMARKET', name: 'ماركت الياسمين', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'محمد', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  // one product to sell, and an open drawer, set up the way the owner would have before the line went down
  let barcode = '6221234567890', reg = null;
  try {
    const meta = await api(o, 'GET', '/api/v1/catalog/meta');
    const piece = meta.units.find((u) => u.code === 'piece')?.id;
    const prod = await api(o, 'POST', '/api/v1/products', { name: 'مياه معدنية', base_unit_id: piece, variants: [{ price: 10, barcodes: [barcode] }] });
    // a till that may keep selling from its own copy: the setting most likely to say «من غير نت» when the line drops
    const br = (await api(o, 'GET', '/api/v1/branches')).branches[0].id;
    const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0].id;
    await api(o, 'POST', '/api/v1/registers', { branch_id: br, warehouse_id: wh, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active', offline_enabled: true }).catch(() => undefined);
    await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'بضاعة أول المدة', lines: [{ variant_id: prod.variants[0].id, qty: 50, unit_cost: 7 }] });
    const boot = await api(o, 'GET', '/api/v1/pos/boot');
    reg = boot.registers?.[0]?.id;
    if (reg) await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg, opening_float: 200 }).catch(() => undefined);
  } catch (e) { say(`setting up the till: ${e.message.slice(0, 200)}`); }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 860 });
  const seen = [];
  page.on('pageerror', (e) => seen.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) seen.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500); };
  // everything shown to a person that is not the page itself: the bar at the top, toasts, alerts, dialogs
  const shown = () => page.evaluate(() => [...document.querySelectorAll('.ui-netbar, .ui-toast, [role=alert], [role=status], .ui-alert, [role=alertdialog]')]
    .filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed')
    .map((e) => `${e.className || e.getAttribute('role')}: ${e.textContent.replace(/\s+/g, ' ').trim().slice(0, 200)}`).filter((s) => !s.endsWith(': ')));
  const check = async (where) => {
    const items = await shown();
    const bad = items.filter((s) => WORDS.test(s));
    const bar = await page.evaluate(() => !!document.querySelector('.ui-netbar'));
    say(`${bad.length || bar ? 'FAIL' : 'ok  '} ${where}${bar ? ' · the top bar is showing' : ''}`);
    for (const s of items) say(`       shown: ${s}`);
    return !bad.length && !bar;
  };

  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2500);
  let all = true;
  all = (await check('home page, internet gone, the PC still on its network')) && all;
  await page.screenshot({ path: `${OUT}/1-home.png` });

  // Windows says the network is gone (cable out, Wi-Fi off): the browser flips navigator.onLine and fires «offline»
  await page.evaluate(() => { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); window.dispatchEvent(new Event('offline')); });
  await wait(7000);
  all = (await check('home page after Windows says the network is gone')) && all;
  await page.screenshot({ path: `${OUT}/2-home-offline-event.png` });

  // the till: open it, sell one item for cash
  const link = await page.evaluateHandle(() => [...document.querySelectorAll('a[href="/pos"]')][0]);
  if (link && link.asElement()) { await link.asElement().click(); await wait(3000); } else await go('/pos');
  await page.evaluate(() => { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); window.dispatchEvent(new Event('offline')); });
  await wait(4000);
  all = (await check('the till')) && all;
  const chip = await page.evaluate(() => [...document.querySelectorAll('.pos-chip')].map((c) => c.textContent.trim()).join(' | ') || '(no chip)');
  say(`       the till says: ${chip}`);
  const box = await page.$('[data-pos-scan], .pos-search input, input[type=search], input[inputmode=search]');
  if (box) { await box.type(barcode); await page.keyboard.press('Enter'); await wait(2500); }
  say(`       in the basket: ${(await page.evaluate(() => document.body.innerText.includes('مياه معدنية'))) ? 'مياه معدنية' : '(nothing)'}`);
  all = (await check('the till with an item in the basket')) && all;
  // the server is on this PC: a sale goes through with the line down
  if (reg) {
    const scan = await api(o, 'GET', `/api/v1/pos/scan?code=${barcode}&register_id=${reg}`).catch((e) => ({ error: e.message }));
    const vid = scan?.variant_id || scan?.variant?.id || scan?.item?.variant_id || scan?.items?.[0]?.variant_id;
    const sale = vid ? await api(o, 'POST', '/api/v1/pos/sales', { register_id: reg, lines: [{ variant_id: vid, qty: 1 }], payments: [{ method: 'cash', amount: 10 }] }).catch((e) => ({ error: e.message })) : { error: `scan said ${JSON.stringify(scan).slice(0, 120)}` };
    say(`${sale?.error ? 'FAIL' : 'ok  '} a cash sale with the internet down${sale?.error ? `: ${sale.error.slice(0, 160)}` : ` (${sale.code || sale.id})`}`);
    if (sale?.error) all = false;
  }
  await page.screenshot({ path: `${OUT}/3-till.png` });

  // settings: updates (the line to UPLINKO is down too)
  await go('/settings/updates');
  const pw = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]');
  if (pw) { await pw.type(PW2); await page.keyboard.press('Enter'); await wait(2500); }
  const look = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('دوّر على تحديث')));
  if (look && look.asElement()) { await look.asElement().click(); await wait(5000); }
  say(`       the updates screen says: ${(await page.evaluate(() => document.querySelector('.upd-now-text')?.textContent || '')).replace(/\s+/g, ' ').trim()}`);
  await page.screenshot({ path: `${OUT}/4-updates.png` });
  // the owner asked for this one himself: a short note is right here, but not a top bar and not «the internet»
  const items = await shown();
  say(`       shown after looking for an update: ${items.join(' | ') || '(nothing)'}`);
  const bar = await page.evaluate(() => !!document.querySelector('.ui-netbar'));
  if (bar) { all = false; say('FAIL the top bar showed on the updates screen'); }

  await go('/');
  await wait(3000);
  all = (await check('home page at the end')) && all;
  await page.screenshot({ path: `${OUT}/5-home-end.png` });
  say(seen.length ? `requests that failed:\n  ${seen.join('\n  ')}` : 'no request failed');
  say(all ? 'NO-INTERNET PASSED' : 'NO-INTERNET FAILED');
  await browser.close();
  process.exit(0);
})().catch((e) => { console.error(e); say('FAILED ' + e.message); process.exit(1); });
