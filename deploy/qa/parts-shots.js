// Visual QA for the auto parts shop (M29) against a THROWAWAY instance (never live): seeds one parts shop through the
// real API — brake pads in three origins sharing one number, filters, oil that fits anything, shocks, a part with no
// fitment yet; a mechanic with two cars and his account, a walk-in with one; invoices on the cars; requests in every
// state (one from the app) — then captures the staff screens (light, dark, English, phone) and the driver's app.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'qetaa-elsaad';
const errors = [], notes = [];

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
const b64u = (s) => Buffer.from(s).toString('base64url');
function jwt(payload) { const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })); const p = b64u(JSON.stringify(payload)); return `${h}.${p}.${crypto.createHmac('sha256', process.env.QA_JWT).update(`${h}.${p}`).digest('base64url')}`; }
const shopperCookie = (cid, tid) => ({ name: 'ros_shop', value: jwt({ k: 'c', sub: cid, tid, sv: 1, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }), url: BASE, httpOnly: true });
const cairo = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };

async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`);
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'AUTO_PARTS', name: 'قطع غيار السعد', slug: SLUG, phone: '01000000000', branch: { name: 'شارع الهرم', city: 'الجيزة', address: 'الهرم، أمام التعاون', phone: '0233330000' }, owner: { name: 'أ. سعد عبد الله', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const me = await api(o, 'GET', '/api/v1/me');
  const setup = await api(o, 'GET', '/api/v1/parts/setup');
  const V = (model, from) => setup.vehicles.find((v) => v.model === model && (!from || v.year_from === from)).id;
  const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0].id;
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = meta.units.find((u) => u.code === 'piece').id;
  const cat = (n) => (meta.categories.find((c) => c.name === n) || meta.categories[0]).id;
  const P = {}; const lines = [];
  const parts = [
    ['تيل فرامل قدام فيرنا — أصلي موبيس', 1250, 'فرامل', 4, { brand: 'Hyundai Mobis', origin: 'original', position: 'قدام', numbers: [{ number: '58101-1RA00', kind: 'oem' }], cars: [V('فيرنا'), V('أكسنت RB')] }],
    ['تيل فرامل قدام فيرنا — كوري', 780, 'فرامل', 6, { brand: 'Sangsin', origin: 'korea', position: 'قدام', numbers: [{ number: '58101 1RA00', kind: 'oem' }, { number: 'SP1401', kind: 'brand' }], cars: [V('فيرنا'), V('أكسنت RB')] }],
    ['تيل فرامل قدام فيرنا — تايواني', 520, 'فرامل', 12, { brand: 'Hi-Q', origin: 'taiwan', position: 'قدام', numbers: [{ number: '581011RA00', kind: 'oem' }], cars: [V('فيرنا')] }],
    ['تيل فرامل ورا فيرنا', 450, 'فرامل', 0, { brand: 'Hi-Q', origin: 'taiwan', position: 'ورا', numbers: [{ number: '58302-1RA00', kind: 'oem' }], cars: [V('فيرنا')] }],
    ['طنبورة فرامل قدام فيرنا', 1600, 'فرامل', 2, { brand: 'Brembo', origin: 'europe', position: 'قدام', numbers: [{ number: '51712-1R000', kind: 'oem' }], cars: [V('فيرنا')] }],
    ['تيل فرامل قدام كورولا', 950, 'فرامل', 3, { brand: 'Toyota', origin: 'original', position: 'قدام', numbers: [{ number: '04465-0D010', kind: 'oem' }], cars: [V('كورولا', 2014)] }],
    ['فلتر زيت فيرنا / إلنترا', 140, 'فلاتر', 30, { brand: 'Hyundai Mobis', origin: 'original', numbers: [{ number: '26300-35505', kind: 'oem' }], cars: [V('فيرنا'), V('إلنترا HD'), V('أكسنت RB')] }],
    ['فلتر زيت فيرنا — صيني', 70, 'فلاتر', 40, { brand: 'Sakura', origin: 'china', numbers: [{ number: '2630035505', kind: 'oem' }], cars: [V('فيرنا'), V('إلنترا HD')] }],
    ['فلتر هوا فيرنا', 210, 'فلاتر', 9, { brand: 'Mann', origin: 'europe', numbers: [{ number: '28113-1R100', kind: 'oem' }], cars: [V('فيرنا')] }],
    ['مساعد قدام يمين فيرنا', 1850, 'عفشة ومساعدين', 2, { brand: 'Kayaba', origin: 'japan', position: 'قدام يمين', numbers: [{ number: '54661-1R000', kind: 'oem' }], cars: [V('فيرنا')] }],
    ['زيت موتور 5W-30 — 4 لتر', 1150, 'زيوت وسوايل', 14, { brand: 'Mobil 1', origin: 'europe', universal: true, numbers: [], cars: [] }],
    ['بطارية 70 أمبير', 3900, 'كهربا وبطاريات', 3, { brand: 'Varta', origin: 'europe', universal: true, numbers: [], cars: [] }],
    ['سير كاتينة سيراتو', 650, 'موتور وسيور', 5, null],
  ];
  for (const [name, price, c, stock] of parts) {
    const x = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: cat(c), variants: [{ price, cost: Math.round(price * 0.7 * 100) / 100 }] });
    P[name] = (x.variants || x.product?.variants || [])[0]?.id || (await api(o, 'GET', `/api/v1/products/${x.id || x.product.id}`)).variants[0].id;
    if (stock) lines.push({ variant_id: P[name], qty: stock, unit_cost: Math.round(price * 0.7 * 100) / 100 });
  }
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'بضاعة أول الشهر', lines });
  for (const [name, , , , m] of parts) if (m) await api(o, 'PUT', `/api/v1/parts/item/${P[name]}`, { brand: m.brand, origin: m.origin, position: m.position || null, universal: !!m.universal, notes: null, numbers: m.numbers, vehicle_ids: m.cars });
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'K1', name: 'خزنة المحل' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 1000 });
  // a mechanic with two cars, a walk-in with one
  const reda = (await api(o, 'POST', '/api/v1/parts/customers', { name: 'الأسطى رضا', phone: '01011112222' })).id;
  await api(o, 'POST', `/api/v1/parts/customers/${reda}/mechanic`, { on: true, credit_limit: 20000 });
  const car1 = await api(o, 'POST', '/api/v1/parts/cars', { customer_id: reda, vehicle_id: V('فيرنا'), year: 2015, plate_letters: 'ر ق ب', plate_numbers: '4567', chassis: 'KMHCT41DAFU123456', color: 'فضي' });
  await api(o, 'POST', '/api/v1/parts/cars', { customer_id: reda, vehicle_id: V('سيراتو', 2014), year: 2017, plate_letters: 'م ع ص', plate_numbers: '1923', color: 'أبيض' });
  const mona = (await api(o, 'POST', '/api/v1/parts/customers', { name: 'منى عادل', phone: '01022223333' })).id;
  const car3 = await api(o, 'POST', '/api/v1/parts/cars', { customer_id: mona, vehicle_id: V('كورولا', 2014), year: 2018, plate_letters: 'س ط ن', plate_numbers: '782', color: 'أسود' });
  // invoices on the cars
  const sale1 = await api(o, 'POST', '/api/v1/parts/sell', { register_id: reg.id, customer_id: reda, car_id: car1.id, lines: [{ variant_id: P['فلتر زيت فيرنا / إلنترا'], qty: 1 }, { variant_id: P['زيت موتور 5W-30 — 4 لتر'], qty: 1 }], payments: [{ method: 'credit', amount: 126 + 1035 }] });
  await api(o, 'POST', '/api/v1/parts/sell', { register_id: reg.id, customer_id: reda, car_id: car1.id, lines: [{ variant_id: P['تيل فرامل قدام فيرنا — كوري'], qty: 1 }], payments: [{ method: 'credit', amount: 702 }] });
  await api(o, 'POST', '/api/v1/parts/sell', { register_id: reg.id, customer_id: mona, car_id: car3.id, lines: [{ variant_id: P['تيل فرامل قدام كورولا'], qty: 1 }], payments: [{ method: 'cash', amount: 950 }] });
  // parts asked for
  const r1 = await api(o, 'POST', '/api/v1/parts/requests', { customer_id: reda, customer_label: 'الأسطى رضا', car_id: car1.id, part_text: 'طقم دبرياج', number: '41100-23010', qty: 1 });
  const r2 = await api(o, 'POST', '/api/v1/parts/requests', { customer_label: 'كريم سامي', phone: '01033334444', vehicle_label: 'هيونداي فيرنا 2012', part_text: 'تيل فرامل ورا', qty: 1 });
  await api(o, 'POST', '/api/v1/parts/requests', { customer_label: 'محمود فتحي', phone: '01044445555', vehicle_label: 'كيا سيراتو 2016', part_text: 'كمبروسر تكييف', notes: 'عايزه أصلي بس' });
  await api(o, 'POST', '/api/v1/parts/requests', { customer_label: 'هاني نبيل', phone: '01055556666', vehicle_label: 'هيونداي فيرنا 2015', part_text: 'مساعد ورا شمال' });
  await api(o, 'POST', `/api/v1/parts/requests/${r1.id}/ordered`, {});
  await api(o, 'POST', `/api/v1/parts/requests/${r2.id}/arrived`, { variant_id: P['تيل فرامل ورا فيرنا'] });
  const driver = (await api(o, 'POST', '/api/v1/customers', { name: 'يوسف أحمد', phone: '01066667777' })).id;
  const fam = { c: `ros_shop=${shopperCookie(driver, me.tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${SLUG}/parts/request`, { vehicle_id: V('فيرنا'), year: 2016, part_text: 'مرايا جانبية يمين', notes: 'بإشارة' });
  await api(o, 'PUT', '/api/v1/settings/profile', { name: 'قطع غيار السعد', legal_name: 'شركة السعد لتجارة قطع الغيار', tax_number: '512-334-908', commercial_register: '88213', phone: '01000000000', email: null, website: null, city: 'الجيزة', address: 'شارع الهرم، أمام التعاون' });
  await api(o, 'PUT', '/api/v1/settings/receipt', { paper: '80', show_logo: true, show_address: true, show_phone: true, show_tax_no: true, show_cr: true, show_cashier: true, show_customer: true, show_barcode: true,
    qr: 'shop', qr_url: null, qr_label: 'اطلب قطعتك من موبايلك', header: 'مفتوحين يوميًا من 10 الصبح لـ 11 بالليل', footer: 'كل القطع عليها ضمان التركيب', policy: 'الاستبدال خلال 14 يوم بالإيصال والقطعة في كرتونتها', thanks: 'شكرًا لزيارتك — طريقك سالم', font: 'normal', copies: 1 });
  return { o, P, car1, reda, driver, tenant: me.tenant, sale1: sale1.sale };
}

(async () => {
  const s = await seed();
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 300)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900 });
    if (ctx.__en) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('ros.locale', 'en'); } catch {} });
    if (ctx.__cookie) await page.setCookie(ctx.__cookie);
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2800));
    return page;
  }
  async function shot(ctx, path, w, name, act, full = false) {
    const page = await open(ctx, path, w);
    if (act) { try { await act(page); } catch (e) { errors.push(`action ${name}: ${e.message}`); } await new Promise((r) => setTimeout(r, 1300)); }
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, textarea')].filter((e) => {
      if (e.closest('[aria-hidden="true"]') || e.type === 'hidden' || e.offsetParent === null) return false;
      const lbl = e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent.trim() || (e.id && document.querySelector(`label[for="${e.id}"]`)) || e.closest('label') || e.getAttribute('placeholder');
      return !lbl;
    }).map((e) => e.outerHTML.slice(0, 80)));
    if (unnamed.length) notes.push(`unnamed controls ${name}: ${unnamed.length} ${unnamed.slice(0, 2).join(' | ')}`);
    const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 4);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full && tall });
    await page.close();
  }
  const clickText = async (page, sel, text) => {
    const ok = await page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text) && !e.disabled); if (el) { el.click(); return true; } return false; }, sel, text);
    if (!ok) throw new Error(`no ${sel} with «${text}»`);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function staff(en = false) {
    const ctx = await browser.createBrowserContext(); ctx.__en = en;
    const lp = await open(ctx, `/login?store=${SLUG}`, 1440);
    await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
    await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);
    notes.push('menu: ' + (await lp.evaluate(() => [...document.querySelectorAll('.side a, nav a')].map((a) => a.textContent.trim()).filter(Boolean).join(' | '))));
    await lp.close();
    return ctx;
  }
  const st = await staff();
  await shot(st, '/', 1440, 'p01_home', null, true);
  await shot(st, '/parts', 1440, 'p02_finder_empty');
  await shot(st, `/parts?car=${s.car1.id}`, 1440, 'p03_finder_car', async (p) => {
    await clickText(p, 'button', 'ضيف'); await wait(200);
    const btns = await p.$$('.pf-act button'); if (btns[3]) await btns[3].click();
  }, true);
  await shot(st, `/parts?car=${s.car1.id}`, 1440, 'p04_alternatives', async (p) => { await clickText(p, '.pf-act button', 'بديل'); });
  await shot(st, '/parts?q=044650d010', 1440, 'p05_by_number');
  await shot(st, '/parts?q=كمبروسر', 1440, 'p06_not_found');
  await shot(st, '/parts/requests', 1440, 'p07_requests', null, true);
  await shot(st, '/parts/cars', 1440, 'p08_cars');
  await shot(st, `/parts/cars/${s.car1.id}`, 1440, 'p09_car', null, true);
  await shot(st, '/parts/cars', 1440, 'p10_car_form', async (p) => { await clickText(p, 'button', 'عربية جديدة'); await wait(300); const ins = await p.$$('.ui-modal input'); if (ins[2]) { await ins[2].type('ط ر ح'); await ins[3].type('5810'); } });
  await shot(st, '/parts/catalog', 1440, 'p11_catalog', null, true);
  await shot(st, `/parts/catalog?item=${s.P['تيل فرامل قدام فيرنا — كوري']}`, 1440, 'p12_part_editor');
  await shot(st, '/parts/setup', 1440, 'p13_setup');
  await shot(st, `/parts?car=${s.car1.id}`, 390, 'p14_finder_phone', async (p) => { await clickText(p, 'button', 'ضيف'); await p.evaluate(() => window.scrollTo(0, 900)); });
  await shot(st, `/parts/catalog?item=${s.P['تيل فرامل قدام فيرنا — كوري']}`, 390, 'p23_editor_phone');
  await shot(st, `/parts/cars/${s.car1.id}`, 390, 'p15_car_phone', null, true);
  await shot(st, '/', 390, 'p16_home_phone', null, true);
  await shot(st, `/parts?car=${s.car1.id}`, 1440, 'p17_finder_dark', async (p) => {
    for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); }
  });
  await shot(st, '/devices', 1440, 'd01_devices', null, true);
  await shot(st, '/devices', 390, 'd02_devices_phone', null, true);
  await shot(st, `/receipt/${s.sale1.id}`, 1440, 'd03_receipt', null, true);
  await shot(st, '/settings', 1440, 'd04_settings');
  await shot(st, '/pos', 1440, 'd05_pos');
  await shot(st, '/parts/today', 1440, 'd06_home_dark', async (p) => {
    for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); }
  });
  await shot(st, '/parts/today', 1440, 'd07_home_light', async (p) => {
    for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'light') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); }
  });
  await st.close();
  const en = await staff(true);
  await shot(en, `/parts?car=${s.car1.id}`, 1440, 'p18_en_finder');
  await shot(en, `/parts/cars/${s.car1.id}`, 1440, 'p19_en_car');
  await en.close();
  const pub = await browser.createBrowserContext();
  await shot(pub, `/s/${SLUG}`, 390, 'p20_app_front');
  await pub.close();
  const fam = await browser.createBrowserContext(); fam.__cookie = shopperCookie(s.driver, s.tenant.id);
  await shot(fam, `/s/${SLUG}/parts`, 390, 'p21_app_pick', async (p) => {
    const sels = await p.$$('.cpk select');
    await sels[0].select('هيونداي'); await wait(300); await (await p.$$('.cpk select'))[1].select('فيرنا'); await wait(300);
    const y = await p.evaluate(() => [...document.querySelectorAll('.cpk select')[2].options].find((o) => o.textContent.trim() === '2016')?.value);
    await (await p.$$('.cpk select'))[2].select(y); await wait(1200);
  }, true);
  await shot(fam, `/s/${SLUG}/parts?tab=mine`, 390, 'p22_app_mine');
  await fam.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
