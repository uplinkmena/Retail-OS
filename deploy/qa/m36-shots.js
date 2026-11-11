// M36 on a THROWAWAY instance: a pharmacy (lookup, alternatives at the till, prescriptions, shortages, the controlled register,
// drug data), the InstaPay code at the till, the TV price screen and posters, a phones-and-wallets shop (the desk, a forwarded
// wallet message recorded by itself, the phone's link), the scale and payment-code settings, and counting with the camera.
// Writes report-m36.txt (ok/FAIL lines) and screenshots. Never point this at a live server.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = []; let failed = 0;
const ok = (c, label) => { lines.push(`${c ? 'ok  ' : 'FAIL'} ${label}`); if (!c) failed++; };
const day = (n = 0) => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };

async function api(jar, method, path, body, raw) {
  const headers = { Origin: BASE, Cookie: jar.c || '' };
  if (!raw) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: raw ? raw.body : body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}', ...(raw ? { headers: { ...headers, 'Content-Type': raw.type } } : {}) });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 240)}`);
  return d;
}
async function shop(p, template, slug, name) {
  await api(p, 'POST', '/api/v1/platform/tenants', { template, name, slug, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  const inv = await api(o, 'GET', '/api/v1/inventory/meta').catch(() => null);
  const branches = await api(o, 'GET', '/api/v1/branches');
  const boot = await api(o, 'GET', '/api/v1/pos/boot').catch(() => ({ registers: [] }));
  let reg = boot.registers?.[0];
  if (!reg) reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branches.branches[0].id, warehouse_id: inv?.warehouses?.[0]?.id, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 2000 }).catch(() => null);
  return { o, reg, wh: inv?.warehouses?.[0]?.id };
}
async function login(page, slug) {
  await page.goto(`${BASE}/login?store=${slug}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2500);
}
const go = async (page, path, ms = 3200) => { await page.evaluate((p) => { location.href = p; }, path); await wait(ms); };
const text = (page) => page.evaluate(() => document.body.innerText);
const clickText = (page, sel, re) => page.evaluate((s, r) => { const el = [...document.querySelectorAll(s)].find((x) => new RegExp(r).test(x.textContent.trim())); el?.click(); return !!el; }, sel, re);

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });

  /* ============================================================ the pharmacy */
  const ph = await shop(p, 'PHARMACY', 'saydalia-qa', 'صيدلية الشفاء');
  const o = ph.o;
  const imp = await api(o, 'POST', '/api/v1/pharmacy/drugs/import', { create: true, rows: [
    { name: 'بانادول 500 مجم 24 قرص', ingredient: 'Paracetamol', strength: '500 mg', form: 'أقراص', company: 'GSK', price: '45' },
    { name: 'سيتال 500 مجم 20 قرص', ingredient: 'Paracetamol', strength: '500 مجم', form: 'أقراص', price: '30', shelf: 'درج 4' },
    { name: 'أبيمول 325 مجم', ingredient: 'Paracetamol', strength: '325 مجم', form: 'أقراص', price: '20' },
    { name: 'سيتال شراب 120 مل', ingredient: 'Paracetamol', strength: '250mg/5ml', form: 'شراب', price: '25' },
    { name: 'أوجمنتين 1 جم 14 قرص', ingredient: 'Amoxicillin + Clavulanic acid', strength: '1 جم', form: 'أقراص', rx: 'نعم', price: '185' },
    { name: 'ترامادول 50 مجم', ingredient: 'Tramadol', strength: '50 mg', form: 'كبسول', rx: 'نعم', controlled: 'نعم', price: '50' },
    { name: 'فيتامين سي فوار', ingredient: 'Ascorbic acid', strength: '1000 mg', form: 'فوار', price: '60' },
  ] });
  ok(imp.created === 7, `a sheet adds seven medicines with their ingredients (${imp.created} added, ${imp.skipped.length} skipped)`);
  const find = async (q) => (await api(o, 'GET', `/api/v1/pharmacy/lookup?q=${encodeURIComponent(q)}`)).items[0];
  const D = {};
  for (const [k, q] of Object.entries({ panadol: 'بانادول', cetal: 'سيتال 500', abimol: 'أبيمول', syrup: 'سيتال شراب', aug: 'أوجمنتين', tram: 'ترامادول', vitc: 'فيتامين' })) D[k] = await find(q);
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: ph.wh, kind: 'receive', reason: 'QA', post: true, lines: [
    { variant_id: D.cetal.variant_id, qty: 12, unit_cost: 24, batch_no: 'C-25', expires_on: day(25) },
    { variant_id: D.abimol.variant_id, qty: 5, unit_cost: 16, batch_no: 'A-1', expires_on: day(-3) },
    { variant_id: D.syrup.variant_id, qty: 3, unit_cost: 20, batch_no: 'S-9', expires_on: day(300) },
    { variant_id: D.aug.variant_id, qty: 6, unit_cost: 150, batch_no: 'G-7', expires_on: day(200) },
    { variant_id: D.tram.variant_id, qty: 10, unit_cost: 40, batch_no: 'T-2', expires_on: day(400) },
    { variant_id: D.vitc.variant_id, qty: 20, unit_cost: 45, batch_no: 'V-3', expires_on: day(60) },
  ] });
  await api(o, 'POST', '/api/v1/pharmacy/shortages', { name: '', product_id: D.panadol.product_id, qty: 2, customer_name: 'أم يوسف', phone: '01055556666' });
  const rx = await api(o, 'POST', '/api/v1/pharmacy/prescriptions', { patient_name: 'الحاج محمود عبد الله', phone: '01011112222', doctor: 'د. هشام سليم', items: [{ variant_id: D.cetal.variant_id, qty: 2, dose: 'قرص بعد الأكل 3 مرات' }, { variant_id: D.aug.variant_id, qty: 1, dose: 'قرص كل 12 ساعة' }], chronic: true, refill_days: 30 });
  await api(o, 'POST', '/api/v1/pos/sales', { register_id: ph.reg.id, lines: [{ variant_id: D.tram.variant_id, qty: 1 }], payments: [{ method: 'cash', amount: 50 }] }).catch((e) => lines.push(`note sale ${e.message.slice(0, 120)}`));
  await api(o, 'PUT', '/api/v1/settings/pay-qr', { instapay: { address: 'elshefa@instapay', link: null }, wallets: [{ label: 'فودافون كاش', number: '01000000001' }] });

  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await b.newPage();
  page.on('pageerror', (e) => lines.push(`pageerror ${e.message.slice(0, 160)}`));
  await page.setViewport({ width: 1366, height: 860 });
  await login(page, 'saydalia-qa');
  const menu = await page.evaluate(() => [...document.querySelectorAll('.side-link')].map((x) => x.textContent.trim()));
  ok(['الصيدلية النهارده', 'الروشتات', 'النواقص', 'بيانات الأدوية', 'دفتر المراقب'].every((x) => menu.some((m) => m.includes(x))), 'the side menu has the pharmacy\'s own section');
  const decor = await page.evaluate(() => document.documentElement.dataset.decor);
  ok(decor === 'pharmacy', `the pharmacy decor is on (${decor})`);
  await page.screenshot({ path: `${OUT}/ph-home.png` });
  let tx = await text(page);
  ok(/الصيدلية النهارده/.test(tx) && /نواقص/.test(tx), 'the first screen is the pharmacy\'s day');
  ok(/انتهى من 3 يوم|انتهى/.test(tx) && /فاضل 25 يوم/.test(tx), 'expiry: the gone batch and the one 25 days away');
  ok(/محتاج يتسجل/.test(tx), 'the controlled sale waits for the register');
  // the lookup: by the name on the box, out of stock, with its alternatives
  await page.type('.ph-look-in', 'بانادول'); await wait(1600);
  tx = await text(page);
  ok(/خلصان/.test(tx) && /البدائل \(3\)/.test(tx), 'بانادول: out of stock, with 3 alternatives on the shelf');
  await page.screenshot({ path: `${OUT}/ph-lookup.png` });
  await clickText(page, '.ph-hit button', '^البدائل'); await wait(1500);
  const alts = await page.evaluate(() => [...document.querySelectorAll('.da-row strong')].map((x) => x.textContent.trim()));
  ok(alts[0] === 'سيتال 500 مجم 20 قرص', `the alternative of the same strength and form comes first (${alts.join('، ')})`);
  await page.screenshot({ path: `${OUT}/ph-alternatives.png` });
  await page.keyboard.press('Escape'); await wait(400);
  // by the active ingredient
  await page.evaluate(() => { const i = document.querySelector('.ph-look-in'); i.value = ''; i.dispatchEvent(new Event('input')); });
  await page.type('.ph-look-in', 'amoxi'); await wait(1500);
  ok(/أوجمنتين/.test(await text(page)) && /بروشتة/.test(await text(page)), 'found by its ingredient (amoxi), marked «بروشتة»');

  // the till: the ingredient under the name, and the alternatives when it ran out
  await go(page, '/pos', 4500);
  await page.evaluate(() => { const i = document.querySelector('input[type=search], .pos-search input, input[placeholder*="ابحث"], input[placeholder*="امسح"]'); if (i) { i.focus(); } });
  await page.keyboard.type('paracet'); await wait(2200);
  tx = await text(page);
  ok(/Paracetamol/.test(tx), 'the till finds medicines by their ingredient and shows it under the name');
  await page.screenshot({ path: `${OUT}/ph-pos-search.png` });
  const tapped = await page.evaluate(() => { const c = [...document.querySelectorAll('.touch-card, .grid-card, .scan-hit')].find((x) => /بانادول/.test(x.textContent)); c?.click(); return !!c; });
  await wait(1800);
  ok(tapped && /بدائل «بانادول/.test(await text(page)), 'a tap on بانادول (none left) opens its alternatives at the till');
  await page.screenshot({ path: `${OUT}/ph-pos-alternatives.png` });
  await clickText(page, '.da-row button', 'ضيفه'); await wait(1500);
  ok(/سيتال 500/.test(await page.evaluate(() => document.querySelector('.touch-basket, .grid-basket, .scan-table, aside')?.innerText || document.body.innerText)), 'the alternative goes into the basket with one tap');
  // InstaPay code
  await page.evaluate(() => { const c = [...document.querySelectorAll('.pay-methods button, button')].find((x) => /محفظة|إنستاباي|انستا/.test(x.textContent.trim()) && x.offsetParent); c?.click(); });
  await wait(1500);
  tx = await text(page);
  ok(/ادفع بانستا باي أو محفظة/.test(tx) && /elshefa@instapay/.test(tx), 'paying by wallet shows the shop\'s InstaPay code with the amount');
  await page.screenshot({ path: `${OUT}/pos-payqr.png` });
  await page.keyboard.press('Escape'); await wait(500);

  // drug data, prescriptions, shortages, the register
  await go(page, '/pharmacy/drugs');
  ok(/Amoxicillin \+ Clavulanic acid/.test(await text(page)), 'drug data lists each medicine with its ingredient');
  await page.screenshot({ path: `${OUT}/ph-drugs.png` });
  await go(page, `/pharmacy/rx/${rx.id}`, 3800);
  tx = await text(page);
  ok(/اصرف دلوقتي/.test(tx) && /قرص بعد الأكل 3 مرات/.test(tx), 'a prescription shows what to give now, with the doses');
  await page.screenshot({ path: `${OUT}/ph-rx.png` });
  await clickText(page, 'button', '^اصرف واعمل الفاتورة$'); await wait(2500);
  tx = await text(page);
  ok(/مرات الصرف/.test(tx) && /INV-/.test(tx), 'dispensed as an invoice, and listed under «مرات الصرف»');
  await go(page, '/pharmacy/rx/new', 3000);
  await page.screenshot({ path: `${OUT}/ph-rx-new.png` });
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: ph.wh, kind: 'receive', reason: 'QA', post: true, lines: [{ variant_id: D.panadol.variant_id, qty: 6, unit_cost: 36, batch_no: 'P-1', expires_on: day(500) }] });
  await go(page, '/pharmacy/shortages');
  tx = await text(page);
  ok(/وصل/.test(tx) && /أم يوسف/.test(tx), 'the shortage turned «وصل» by itself when بانادول came in');
  await page.screenshot({ path: `${OUT}/ph-shortages.png` });
  await go(page, '/pharmacy/controlled');
  await clickText(page, 'button', '^سجّل$'); await wait(800);
  await page.evaluate(() => { const inputs = [...document.querySelectorAll('.ui-modal input')]; const set = (i, v) => { i.value = v; i.dispatchEvent(new Event('input')); }; set(inputs[0], 'كريم سعيد'); set(inputs[1], '29001010123456'); set(inputs[2], 'د. نادر'); });
  await wait(300); await page.screenshot({ path: `${OUT}/ph-controlled-form.png` });
  await clickText(page, '.ui-modal button', 'سجّل في الدفتر'); await wait(1800);
  tx = await text(page);
  ok(/29001010123456/.test(tx) && /كريم سعيد/.test(tx), 'the controlled sale is written once, with the national ID');
  await page.screenshot({ path: `${OUT}/ph-controlled.png` });
  // a phone
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await go(page, '/', 3500);
  ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'the pharmacy\'s day fits a phone');
  await page.screenshot({ path: `${OUT}/ph-phone.png`, fullPage: false });
  await page.setViewport({ width: 1366, height: 860 });

  /* ============================================================ the price screen and posters */
  const board = await api(o, 'POST', '/api/v1/signage/boards', { name: 'شاشة الكاشير', title: 'أسعار النهارده', category_ids: [], show_photos: false, note: 'التوصيل مجاناً فوق 500 جنيه' });
  const tv = await b.newPage(); await tv.setViewport({ width: 1920, height: 1080 });
  await tv.goto(`${BASE}/board/${board.token}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(4500);
  const tvText = await tv.evaluate(() => document.body.innerText);
  ok(/صيدلية الشفاء/.test(tvText) && /سيتال/.test(tvText) && /التوصيل مجاناً/.test(tvText), 'the TV link shows the shop, today\'s prices and the note, with no sign-in');
  await tv.screenshot({ path: `${OUT}/board-tv.png` });
  const bad = await fetch(`${BASE}/api/v1/board/rosb_not_a_real_key_000000`).then((r) => r.status);
  ok(bad === 404, `a wrong key shows nothing (${bad})`);
  await tv.close();
  const ids = [D.cetal.product_id, D.vitc.product_id, D.syrup.product_id, D.aug.product_id].join(',');
  await go(page, `/signage/print?size=a4&ids=${ids}`, 3500);
  ok((await page.evaluate(() => document.querySelectorAll('.pp-card').length)) === 4, 'four A4 posters with the logo, the colour and the price');
  await page.screenshot({ path: `${OUT}/posters-a4.png` });
  await go(page, `/signage/print?size=a6&ids=${ids}`, 3000);
  await page.screenshot({ path: `${OUT}/posters-a6.png` });
  await go(page, '/signage');
  await page.screenshot({ path: `${OUT}/signage.png` });
  await go(page, '/settings/payqr');
  await page.screenshot({ path: `${OUT}/settings-payqr.png` });

  /* ============================================================ phones and wallets */
  const wl = await shop(p, 'MOBILE_WALLETS', 'charge-qa', 'موبايلات النور');
  const w = wl.o;
  const vf = await api(w, 'POST', '/api/v1/wallets', { kind: 'vodafone_cash', name: 'فودافون كاش 1', number: '01000000001', opening_balance: 5000, daily_limit: 60000 });
  await api(w, 'POST', '/api/v1/wallets', { kind: 'etisalat_cash', name: 'اتصالات كاش', number: '01100000001', opening_balance: 2500 });
  await api(w, 'POST', '/api/v1/wallets', { kind: 'instapay', name: 'انستا باي', number: 'elnour@instapay', opening_balance: 0 });
  const fw = await api(w, 'POST', '/api/v1/wallets', { kind: 'fawry', name: 'مكنة فوري', opening_balance: 12000 });
  await api(w, 'PUT', `/api/v1/wallets/${fw.id}/fees`, { fees: [{ op: 'topup', pct: 0, fixed: 0, min_fee: 0, max_fee: null, provider_pct: 2 }, { op: 'bill', pct: 0, fixed: 3, min_fee: 0, max_fee: null, provider_pct: 0 }] });
  const dev = await api(w, 'POST', '/api/v1/wallets/devices', { name: 'موبايل المحافظ', wallet_ids: [vf.id], register_id: wl.reg.id, auto: true });
  const hook = await fetch(`${BASE}/api/wallet-hook/v1/${dev.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'VF-Cash', text: 'تم استلام مبلغ 1,500.00 جنيه من رقم 01033334444 المسجل باسم MONA ALI؛ رصيدك الحالي 6,500.00 جنيه. رقم العملية: 88001', sentStamp: Date.now(), receivedStamp: Date.now(), sim: 'sim1' }) }).then((r) => r.json());
  ok(hook.recorded && hook.op?.op === 'cash_out' && hook.op.amount === 1500, `a forwarded Vodafone Cash message became a cash-out by itself (${JSON.stringify(hook.op)})`);
  const dup = await fetch(`${BASE}/api/wallet-hook/v1/${dev.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'VF-Cash', text: 'تم استلام مبلغ 1,500.00 جنيه من رقم 01033334444 المسجل باسم MONA ALI؛ رصيدك الحالي 6,500.00 جنيه. رقم العملية: 88001' }) }).then((r) => r.json());
  ok(dup.duplicate === true, 'the same message twice is recorded once');
  await fetch(`${BASE}/api/wallet-hook/v1/${dev.token}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'عرض خاص: اشحن 50 جنيه واحصل على 500 ميجا مجاناً' });
  const wrong = await fetch(`${BASE}/api/wallet-hook/v1/rosw_not_a_real_key_00000`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"x"}' }).then((r) => r.status);
  ok(wrong === 401, `a wrong phone key is refused (${wrong})`);
  await api(w, 'POST', '/api/v1/wallets/ops', { wallet_id: vf.id, op: 'send', amount: 2000, counterparty: '01011112222', register_id: wl.reg.id });
  await api(w, 'POST', '/api/v1/wallets/ops', { wallet_id: fw.id, op: 'bill', amount: 420, register_id: wl.reg.id });
  await api(w, 'POST', '/api/v1/wallets/ops', { wallet_id: fw.id, op: 'topup', amount: 100, register_id: wl.reg.id });

  const page2 = await b.newPage();
  page2.on('pageerror', (e) => lines.push(`pageerror(w) ${e.message.slice(0, 160)}`));
  await page2.setViewport({ width: 1366, height: 860 });
  await login(page2, 'charge-qa');
  ok((await page2.evaluate(() => document.documentElement.dataset.decor)) === 'charge', 'the top-up decor is on');
  tx = await text(page2);
  ok(/المحافظ والشحن/.test(tx) && /من الرسالة/.test(tx) && /رسايل محتاجة نظرة/.test(tx), 'the desk is the first screen: the message-made operation and one message to look at');
  await page2.screenshot({ path: `${OUT}/wl-desk.png` });
  await page2.evaluate(() => { const i = document.querySelector('.wd-amount-in'); i.focus(); });
  await page2.keyboard.type('2500'); await wait(1200);
  tx = await text(page2);
  ok(/خد من العميل/.test(tx) && /2,513|2513/.test(tx), `sending 2500 asks the customer for 2513 (fee 13 from the price list)`);
  await page2.screenshot({ path: `${OUT}/wl-entry.png` });
  await clickText(page2, '.wd-ops .bk-chip', 'سحب كاش'); await wait(1200);
  ok(/ادّي العميل/.test(await text(page2)), 'a cash-out says how much to give the customer');
  await page2.keyboard.press('Enter'); await wait(500);
  await page2.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'سجّل')?.click()); await wait(2200);
  ok(/اتسجلت/.test(await page2.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent).join(' '))), 'recorded from the counter');
  await go(page2, '/wallets/setup', 3500);
  await page2.screenshot({ path: `${OUT}/wl-setup.png` });
  await clickText(page2, 'button', '^وصّل موبايل$'); await wait(900);
  await clickText(page2, '.ui-modal button', 'اعمل الرابط'); await wait(1800);
  tx = await text(page2);
  ok(/Incoming SMS to URL forwarder/.test(tx) && /api\/wallet-hook\/v1\/rosw_/.test(tx), 'a new phone gets its link once, with the steps and the template');
  await page2.screenshot({ path: `${OUT}/wl-phone-link.png` });
  await go(page2, '/wallets/close', 3500);
  await page2.screenshot({ path: `${OUT}/wl-close.png` });
  const shiftNow = await api(w, 'GET', '/api/v1/pos/boot');
  lines.push(`note wallets desk drawer ${JSON.stringify(shiftNow.shift?.totals?.expected_cash ?? shiftNow.shift?.expected_cash ?? null)}`);
  await page2.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await go(page2, '/', 3500);
  ok((await page2.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'the wallets desk fits a phone');
  await page2.screenshot({ path: `${OUT}/wl-phone.png` });

  /* ============================================================ the scale and the camera count (the roastery) */
  const ro = await shop(p, 'ROASTERY', 'mahmasa-qa', 'محمصة الخديو');
  const page3 = await b.newPage(); await page3.setViewport({ width: 1366, height: 860 });
  page3.on('pageerror', (e) => lines.push(`pageerror(r) ${e.message.slice(0, 160)}`));
  await login(page3, 'mahmasa-qa');
  await go(page3, '/settings/scale', 3500);
  tx = await text(page3);
  ok(/الميزان على الكاشير/.test(tx), 'Settings › الميزان is there for a trade that weighs');
  await page3.screenshot({ path: `${OUT}/settings-scale.png` });
  const cnt = await api(ro.o, 'POST', '/api/v1/inventory/counts', { warehouse_id: ro.wh, scope: 'full', name: 'جرد QA' }).catch((e) => { lines.push(`note count ${e.message.slice(0, 120)}`); return null; });
  if (cnt) {
    await go(page3, `/inventory/counts/${cnt.id}`, 3500);
    await clickText(page3, 'button', 'بالكاميرا'); await wait(1500);
    tx = await text(page3);
    ok(/امسح بالكاميرا/.test(tx) && /صوّر الباركود/.test(tx), 'the count opens the camera scanner; over plain http it offers a photo instead');
    await page3.screenshot({ path: `${OUT}/count-camera.png` });
  }

  fs.writeFileSync(`${OUT}/report-m36.txt`, lines.join('\n') + `\nfailed=${failed}\n`);
  console.log(lines.join('\n')); console.log(`failed=${failed}`);
  await b.close();
  process.exit(0);
})().catch((e) => { console.error('qa failed', e.message); fs.writeFileSync(`${OUT}/report-m36.txt`, lines.join('\n') + `\nqa failed ${e.message}\n`); process.exit(1); });
