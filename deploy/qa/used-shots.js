// The used-goods business on a THROWAWAY instance: switch it on, open the box, buy two devices (one IMEI typed wrong first), send one
// to repair with a cost, inspect it, price it, sell it, see the profit, transfer with the shop drawer, close the day, then switch it
// off and back on. Writes report-used.txt (ok/FAIL lines) and screenshots. Never point this at a live server.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://ros-imei:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = []; let failed = 0;
const ok = (c, label) => { lines.push(`${c ? 'ok  ' : 'FAIL'} ${label}`); if (!c) failed++; };
async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
function imei(body14) { let s = 0; for (let i = 0; i < 14; i++) { let d = Number(body14[i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } s += d; } return body14 + ((10 - (s % 10)) % 10); }
const IM1 = imei('35693803100001'), IM2 = imei('35693803100002');

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ELECTRONICS', name: 'موبايلات السعد', slug: 'used-qa', phone: '01000000000', branch: { name: 'الرئيسي', city: 'القاهرة' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: 'used-qa', username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  const on = await api(o, 'PUT', '/api/v1/modules/used_goods', { enabled: true });
  ok(on.changed.includes('used_goods'), 'the owner switches «المستعمل» on');
  const me = await api(o, 'GET', '/api/v1/me').catch(() => null);
  const inv = await api(o, 'GET', '/api/v1/inventory/meta');
  const branches = await api(o, 'GET', '/api/v1/branches');
  const boot = await api(o, 'GET', '/api/v1/pos/boot').catch(() => ({ registers: [] }));
  let reg = boot.registers?.[0];
  if (!reg) reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branches.branches[0].id, warehouse_id: inv.warehouses[0].id, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  const shift = await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 2000 });
  ok(!!me && me.user && [...(me.permissions || me.user.permissions || [])].includes('used.view'), 'the owner has the new permissions');

  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'], defaultViewport: { width: 1366, height: 900 } });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/v1/used') && r.status() >= 500) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const toasts = [];
  const grab = async (ms) => { for (let i = 0; i < ms / 200; i++) { (await page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent.trim()))).forEach((x) => { if (!toasts.includes(x)) toasts.push(x); }); await wait(200); } };
  await page.goto(`${BASE}/login?store=used-qa`, { waitUntil: 'domcontentloaded' }); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);
  const unlock = async () => { const box = await page.$('.ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(1500); } };
  const go = async (u, ms = 3000) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded' }).catch(() => undefined); await wait(ms); await unlock(); };
  const body = () => page.evaluate(() => document.body.innerText);
  const click = (re, scope = 'body') => page.evaluate((r, s) => { const b = [...document.querySelectorAll(`${s} button, ${s} a`)].find((x) => new RegExp(r).test(x.textContent.trim()) && !x.disabled); b?.click(); return !!b; }, re, scope);
  /** a field by its label text, inside a scope */
  const fill = async (label, value, scope = 'body', nth = 0) => {
    const id = await page.evaluate((l, s, n) => { const labs = [...document.querySelectorAll(`${s} label`)].filter((x) => x.textContent.trim().replace(/\s*\*$/, '').trim() === l); const lab = labs[n]; if (!lab) return null; const f = lab.getAttribute('for'); return f || null; }, label, scope, nth);
    if (!id) return false;
    await page.evaluate((i) => { const el = document.getElementById(i); if (el) { el.focus(); el.select?.(); } }, id);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
    await page.keyboard.type(String(value), { delay: 5 });
    return true;
  };

  // ---- the menu
  await go('/used', 3500);
  let t = await body();
  ok(/لوحة المستعمل/.test(t) && /خزنة المستعمل/.test(t), 'the side menu has the «المستعمل» group');
  ok(!/^شراء المستعمل$/m.test(await page.evaluate(() => [...document.querySelectorAll('nav a, aside a')].map((a) => a.textContent.trim()).join('\n'))), 'the old «شراء المستعمل» page steps aside');
  await page.screenshot({ path: `${OUT}/used-1-home-empty.png` });

  // ---- the box: opening balance
  await go('/used/cash');
  ok(/ابدأ الخزنة/.test(await body()), 'an empty box asks to be started');
  await click('^رصيد أول المدة$'); await wait(600);
  await fill('المبلغ', 20000, '.ui-modal');
  await click('^سجّل$', '.ui-modal'); await grab(1500);
  t = await body();
  ok(/20,000/.test(t), 'the opening balance is in the box: 20,000');
  await page.screenshot({ path: `${OUT}/used-2-cash.png` });

  // ---- buying two devices from one seller
  await go('/used/buy');
  await fill('موبايل البائع', '01022223333'); await fill('اسم البائع', 'محمود البائع'); await fill('رقم البطاقة', '29001011234567');
  await fill('الماركة', 'Apple'); await fill('الموديل', 'iPhone 12'); await fill('تفاصيل', '128 جيجا');
  await fill('IMEI 1', IM1);
  await fill('اشتريته بكام', 5000);
  await click('ضيف جهاز تاني'); await wait(500);
  await fill('الماركة', 'Samsung', 'body', 1); await fill('الموديل', 'A54', 'body', 1);
  await fill('IMEI 1', IM2.slice(0, 14) + String((Number(IM2[14]) + 1) % 10), 'body', 1);
  await fill('اشتريته بكام', 3000, 'body', 1);
  await wait(400);
  t = await body();
  ok(/مش IMEI صحيح/.test(t), 'a mistyped IMEI is caught on the form');
  ok(await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /سجّل فاتورة الشراء/.test(b.textContent))?.disabled === true), 'and the invoice cannot be saved until it is fixed');
  await fill('IMEI 1', IM2, 'body', 1);
  await wait(300);
  t = await body();
  ok(/8,000/.test(t), 'the total is 8,000 and paid follows it');
  await page.screenshot({ path: `${OUT}/used-3-buy.png`, fullPage: true });
  await click('سجّل فاتورة الشراء'); await wait(3500);
  t = await body();
  ok(/\/used\/print\/purchase\//.test(page.url()) && /UGP-000001/.test(t) && /محمود البائع/.test(t) && t.includes(IM1), 'the purchase invoice opens on A4 with the seller and IMEIs');
  await page.screenshot({ path: `${OUT}/used-4-purchase-a4.png`, fullPage: true });

  const shopCustomers = await api(o, 'GET', '/api/v1/customers?q=' + encodeURIComponent('محمود'));
  ok((shopCustomers.items || []).length === 0, 'the seller is in the used-goods list only, not in the shop customers');
  // ---- the device: repair, cost, inspection, price, ready
  const dev = (await api(o, 'GET', `/api/v1/used/devices?q=${IM1}`)).items[0];
  ok(dev && dev.code === 'UG-000001' && dev.status === 'purchased', 'the device has its own code and starts «اتشترى»');
  await go(`/used/devices/${dev.id}`);
  await click('ابعته للصيانة'); await wait(1500);
  await click('ضيف تكلفة'); await wait(600);
  await fill('المبلغ', 300, '.ui-modal'); await fill('تفاصيل', 'شاشة أصلي', '.ui-modal');
  await click('^ضيف التكلفة$', '.ui-modal'); await grab(1500);
  await click('سجّل الفحص'); await wait(600);
  await page.evaluate(() => { for (const lbl of ['الشاشة', 'البطارية', 'الكاميرا']) [...document.querySelectorAll('.ui-modal .ug-check')].find((b) => b.textContent.includes(lbl))?.click(); });
  await page.evaluate(() => { const b = [...document.querySelectorAll('.ui-modal .ug-check')].find((x) => x.textContent.includes('الكاميرا')); b?.click(); });
  await fill('صحة البطارية %', 86, '.ui-modal');
  await click('^احفظ الفحص$', '.ui-modal'); await grab(1500);
  await click('^جاهز للبيع$'); await wait(1500);
  // the asking price through its prompt
  await page.evaluate(() => document.querySelector('button[aria-label="غيّر سعر البيع"]')?.click()); await wait(600);
  await page.type('.ui-modal input', '6500'); await click('^احفظ$', '.ui-modal'); await wait(1500);
  t = await body();
  ok(/جاهز للبيع/.test(t) && /5,300/.test(t) && /6,500/.test(t) && /1,200/.test(t), 'the device page: cost 5,000 + 300 = 5,300, asking 6,500, profit 1,200');
  ok(/الكاميرا/.test(t) && /86%/.test(t), 'the inspection is shown: camera has a problem, battery 86%');
  await page.screenshot({ path: `${OUT}/used-5-device.png`, fullPage: true });

  // ---- selling it
  await go(`/used/sell?device=${dev.id}`);
  t = await body();
  ok(t.includes('iPhone 12') && /الربح 1,200/.test(t), 'the device came onto the sale with its price and profit');
  await page.screenshot({ path: `${OUT}/used-6-sell.png`, fullPage: true });
  await fill('اسم المشتري', 'كريم'); await fill('موبايل المشتري', '01033334444');
  await click('سجّل فاتورة البيع'); await wait(3500);
  t = await body();
  ok(/\/used\/print\/sale\//.test(page.url()) && /UGS-000001/.test(t) && /كريم/.test(t), 'the sale invoice opens on A4, numbered UGS-000001');
  await page.screenshot({ path: `${OUT}/used-7-sale-a4.png`, fullPage: true });

  // ---- the dashboard, the shop untouched
  await go('/used', 3500);
  t = await body();
  ok(/1,200/.test(t), 'the dashboard shows the profit 1,200');
  await page.screenshot({ path: `${OUT}/used-8-home.png`, fullPage: true });
  const sh = await api(o, 'GET', `/api/v1/pos/shifts/${shift.id}`).catch((e) => ({ err: String(e) }));
  const expected = sh?.totals?.expected_cash ?? sh?.shift?.expected_cash ?? sh?.expected_cash;
  ok(expected === 2000, `the shop drawer still expects only its own 2,000 (${expected})`);

  // ---- transfer and closing
  await go('/used/cash');
  await click('من الخزنة لدرج المحل'); await wait(1200);
  await fill('المبلغ', 1000, '.ui-modal');
  await click('^حوّل$', '.ui-modal'); await grab(2000);
  const sh2 = await api(o, 'GET', `/api/v1/pos/shifts/${shift.id}`).catch(() => null);
  const expected2 = sh2?.totals?.expected_cash ?? sh2?.shift?.expected_cash ?? sh2?.expected_cash;
  ok(expected2 === 3000, `a transfer to the drawer shows in the shift too (${expected2})`);
  const box = (await api(o, 'GET', `/api/v1/used/cash?branch_id=${branches.branches[0].id}`)).cash;
  ok(box === 20000 - 8000 - 300 + 6500 - 1000, `the box: 20,000 − 8,000 − 300 + 6,500 − 1,000 = ${box}`);
  await click('تقفيل اليوم'); await wait(600);
  await fill('عدّيت كام؟', box - 50, '.ui-modal'); await wait(300);
  ok(/عجز/.test(await page.evaluate(() => document.querySelector('.ui-modal')?.innerText || '')), 'closing with 50 short says «عجز»');
  await click('^قفّل$', '.ui-modal'); await grab(2000);
  t = await body();
  ok(/التقفيلات/.test(t) && /فرق تقفيل/.test(t), 'the closing and its difference are on the page');
  await page.screenshot({ path: `${OUT}/used-9-cash.png`, fullPage: true });

  // ---- the seller's account after a partial purchase
  await api(o, 'POST', '/api/v1/used/purchases', { branch_id: branches.branches[0].id, seller: { name: 'سامي', phone: '01077778888' }, devices: [{ brand: 'Xiaomi', model: 'Note 12', imei1: imei('35693803100003'), cost: 2000 }], paid: 1500 });
  await go('/used/people?owing=we_owe');
  t = await body();
  ok(/سامي/.test(t) && /ليه 500/.test(t), 'a seller the shop still owes shows «ليه 500»');
  await page.screenshot({ path: `${OUT}/used-10-people.png` });

  // ---- phase 2: a sale with a warranty, a return, a stocktake, the reports
  const brId = branches.branches[0].id;
  const w = await api(o, 'POST', '/api/v1/used/purchases', { branch_id: brId, seller: { name: 'بائع الضمان', phone: '01055550000' }, devices: [{ brand: 'Realme', model: 'C55', imei1: imei('35693803100004'), cost: 1500, asking: 2000 }, { brand: 'Infinix', model: 'Hot 30', imei1: imei('35693803100005'), cost: 1200 }], paid: 2700 });
  for (const dv of w.devices) await api(o, 'POST', `/api/v1/used/devices/${dv.id}/status`, { to: 'ready' });
  await go(`/used/sell?device=${w.devices[0].id}`);
  await page.evaluate(() => { const lab = [...document.querySelectorAll('label')].find((x) => x.textContent.trim() === 'الضمان'); const sel = lab && document.getElementById(lab.getAttribute('for')); if (sel) { sel.value = '14'; sel.dispatchEvent(new Event('change', { bubbles: true })); } });
  await wait(300);
  await click('سجّل فاتورة البيع'); await wait(3500);
  t = await body();
  ok(/ضمان لحد/.test(t) && /الضمان 14 يوم من تاريخ الفاتورة/.test(t), 'the sale invoice prints the warranty and its terms');
  await page.screenshot({ path: `${OUT}/used-12-warranty-a4.png`, fullPage: true });
  // the buyer brings it back: one press, the device and the refund
  await click('^مرتجع$'); await wait(800);
  await page.evaluate(() => { document.querySelector('.ui-modal input[type=checkbox]')?.click(); });
  await wait(200);
  await fill('سبب المرتجع', 'الشاشة فيها مشكلة', '.ui-modal');
  await page.screenshot({ path: `${OUT}/used-13-return.png` });
  await click('^سجّل المرتجع$', '.ui-modal'); await grab(2500);
  t = await body();
  ok(/رجع \(UGR-\d{6}\)/.test(t), 'the invoice marks the device as returned with its return number');
  const backDev = await api(o, 'GET', `/api/v1/used/devices/find?code=${imei('35693803100004')}`);
  ok(backDev.status === 'inspection', 'the returned device is back for inspection');
  // a device back to its seller
  await go(`/used/devices/${w.devices[1].id}`);
  await click('رجّعه للبائع'); await wait(700);
  await fill('البائع رجّع كام', 1100, '.ui-modal'); await fill('السبب', 'الجهاز طلع عليه حساب', '.ui-modal');
  ok(/الخسارة[\s\S]*100/.test(await page.evaluate(() => document.querySelector('.ui-modal')?.innerText || '')), 'the loss shows before it is saved: 100');
  await click('^رجّعه$', '.ui-modal'); await grab(2000);
  ok((await api(o, 'GET', `/api/v1/used/devices/${w.devices[1].id}`)).device.status === 'returned', 'it left the shop as «رجع لصاحبه»');
  // the stocktake: scan one, finish, approve
  await go('/used/counts');
  await click('ابدأ جرد'); await wait(3000);
  ok(/\/used\/counts\//.test(page.url()), 'a stocktake opens on its own page');
  const inShop = (await api(o, 'GET', '/api/v1/used/devices?status=in_shop')).items;
  await page.focus('.ug-scan input'); await page.keyboard.type(inShop[0].code, { delay: 8 }); await page.keyboard.press('Enter'); await wait(1500);
  await page.focus('.ug-scan input'); await page.keyboard.type('999999999999999', { delay: 8 }); await page.keyboard.press('Enter'); await wait(1500);
  t = await body();
  ok(/لقيناه/.test(t) && /رقم مش متسجل/.test(t), 'scans say found and unknown');
  await page.screenshot({ path: `${OUT}/used-14-count.png`, fullPage: true });
  await click('^خلصت العد$'); await wait(600); await click('^خلصت$', '.ui-modal'); await wait(1500);
  t = await body();
  ok(/اللي هيحصل لما الجرد يتعمد/.test(t), 'before approval it says what approving will do');
  await click('^اعتمد الجرد$'); await wait(600); await click('^اعتمد$', '.ui-modal'); await grab(2000);
  t = await body();
  ok(/اتعمد/.test(t) && /اتشطب \d+ جهاز/.test(t), 'approved: what was written off is on the page');
  await page.screenshot({ path: `${OUT}/used-15-count-approved.png`, fullPage: true });
  // the reports, on screen and as a CSV for Excel
  await go('/used/reports?kind=sales');
  t = await body();
  ok(/تقارير المستعمل/.test(t) && /UGS-\d{6}/.test(t), 'the sales report lists the sales');
  await page.screenshot({ path: `${OUT}/used-16-reports.png`, fullPage: true });
  const csv = await fetch(`${BASE}/api/v1/used/reports/sales?format=csv`, { headers: { Cookie: o.c, Origin: BASE } });
  const raw = new Uint8Array(await csv.arrayBuffer());
  const csvText = new TextDecoder('utf-8').decode(raw);
  ok(csv.status === 200 && raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF && /الفاتورة/.test(csvText), 'the Excel file starts with the UTF-8 mark and has its Arabic headers');
  await go('/used/reports/print?kind=sales', 2500);
  ok(/مبيعات المستعمل/.test(await body()), 'the report prints on A4');
  const sum = await api(o, 'GET', '/api/v1/used/summary');
  ok(sum.sold.returned >= 1 && sum.profit.losses >= 100, `the dashboard counts the return and the loss (${sum.sold.returned}, ${sum.profit.losses})`);
  // the features page: none of the finished parts is «قيد البناء»
  const mods = await api(o, 'GET', '/api/v1/modules');
  const all = mods.groups.flatMap((g) => g.modules);
  ok(['used_goods', 'pharmacy', 'wallets'].every((k) => all.find((m) => m.key === k)?.available === true), 'used goods, the pharmacy and wallets are no longer «قيد البناء»');

  // ---- the phone width
  await page.setViewport({ width: 390, height: 844 });
  await go('/used/buy'); await page.screenshot({ path: `${OUT}/used-11-buy-phone.png`, fullPage: true });
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'the buy form fits a phone screen');
  await page.setViewport({ width: 1366, height: 900 });

  // ---- switched off, then on
  await api(o, 'PUT', '/api/v1/modules/used_goods', { enabled: false });
  const offR = await fetch(`${BASE}/api/v1/used/devices`, { headers: { Cookie: o.c, Origin: BASE } });
  ok(offR.status === 403, 'switched off, the server shuts the door');
  await go('/', 3000);
  t = await page.evaluate(() => [...document.querySelectorAll('nav a, aside a')].map((a) => a.textContent.trim()).join('\n'));
  ok(!/لوحة المستعمل/.test(t) && /شراء المستعمل/.test(t), 'the menu hides «المستعمل» and the old page comes back');
  await api(o, 'PUT', '/api/v1/modules/used_goods', { enabled: true });
  const back = await api(o, 'GET', '/api/v1/used/devices?status=sold');
  ok(back.total === 1, 'switched back on, the sold device and its invoice are all there');

  ok(!errs.length, 'no page errors: ' + errs.join(' | '));
  ok(true, 'toasts seen: ' + toasts.slice(-8).join(' / '));
  await browser.close();
  fs.writeFileSync(`${OUT}/report-used.txt`, lines.join('\n') + `\n${failed ? failed + ' FAILED' : 'all passed'}\n`);
  console.log(lines.join('\n')); console.log(failed ? `${failed} FAILED` : 'all passed');
})().catch((e) => { console.log(lines.join('\n')); console.log('CRASH', e.stack || e); process.exit(1); });
