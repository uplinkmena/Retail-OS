// Visual QA for the bookshop (M28) against a THROWAWAY instance (never live): seeds one bookshop through the real
// API — school supplies on the shelf, lists for two schools (one line short, one not yet linked), a list discount,
// list orders from the app and the counter, outside books with a queue (one just arrived), copy jobs — then
// captures the staff screens (light, dark, English, phone) and the parent's app.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'maktabet-elnour';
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
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'BOOKSHOP', name: 'مكتبة النور', slug: SLUG, phone: '01000000000', branch: { name: 'فرع مدينة نصر', city: 'القاهرة', address: 'مكرم عبيد', phone: '0222220000' }, owner: { name: 'أ. سامي حلمي', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const me = await api(o, 'GET', '/api/v1/me');
  const setup = await api(o, 'GET', '/api/v1/book/setup');
  const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0].id;
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = meta.units.find((u) => u.code === 'piece').id;
  const cat = (n) => (meta.categories.find((c) => c.name === n) || meta.categories[0]).id;
  const P = {}; const lines = [];
  for (const [name, price, c, stock] of [['كشكول 80 ورقة مسطر', 25, 'كشاكيل وكراريس', 120], ['كشكول 40 ورقة مربعات', 15, 'كشاكيل وكراريس', 60], ['كراسة رسم A4', 18, 'كشاكيل وكراريس', 10],
    ['قلم جاف أزرق روتو', 5, 'أقلام وألوان', 300], ['قلم رصاص HB', 3, 'أقلام وألوان', 200], ['أستيكة', 2, 'أقلام وألوان', 150], ['براية بعلبة', 4, 'أقلام وألوان', 80], ['ألوان خشب 12 لون', 60, 'أقلام وألوان', 6],
    ['مسطرة 30 سم', 8, 'أدوات هندسية', 40], ['علبة هندسة', 45, 'أدوات هندسية', 3], ['جلاد كشكول أزرق', 3, 'كشاكيل وكراريس', 0], ['شنطة مدرسية', 450, 'شنط ومقالم', 5]]) {
    const x = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: cat(c), variants: [{ price, cost: Math.round(price * 0.65 * 100) / 100 }] });
    P[name] = (x.variants || x.product?.variants || [])[0]?.id || (await api(o, 'GET', `/api/v1/products/${x.id || x.product.id}`)).variants[0].id;
    if (stock) lines.push({ variant_id: P[name], qty: stock, unit_cost: Math.round(price * 0.65 * 100) / 100 });
  }
  lines.push({ variant_id: setup.settings.paper_variant_id, qty: 2500, unit_cost: 0.35 });
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'بضاعة الموسم', lines });
  await api(o, 'PUT', '/api/v1/book/settings', { ...setup.settings, list_discount_pct: 10, print: setup.settings.print });
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'K1', name: 'خزنة المكتبة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
  // the lists
  const mk = async (school, grade, items, notes) => { const l = await api(o, 'POST', '/api/v1/book/lists', { school, grade, year: '2026/2027', notes: notes || null, online: true }); await api(o, 'PUT', `/api/v1/book/lists/${l.id}/items`, { items }); return l; };
  const it = (label, name, qty, optional = false) => ({ label, variant_id: name ? P[name] : null, qty, optional });
  const p3 = await mk('مدرسة النصر الخاصة', 'تالتة ابتدائي', [it('كشكول 80 ورقة مسطر', 'كشكول 80 ورقة مسطر', 8), it('كشكول 40 ورقة مربعات (للحساب)', 'كشكول 40 ورقة مربعات', 2), it('كراسة رسم', 'كراسة رسم A4', 2),
    it('قلم جاف أزرق', 'قلم جاف أزرق روتو', 6), it('قلم رصاص', 'قلم رصاص HB', 6), it('أستيكة', 'أستيكة', 2), it('براية', 'براية بعلبة', 1), it('مسطرة 30 سم', 'مسطرة 30 سم', 1),
    it('جلاد بلاستيك أزرق للكشاكيل', 'جلاد كشكول أزرق', 10), it('شنطة سوست للمقلمة', null, 1), it('ألوان خشب 12 لون', 'ألوان خشب 12 لون', 1, true)], 'كل الكشاكيل بجلاد أزرق واسم الطالب على الغلاف');
  const p4 = await api(o, 'POST', `/api/v1/book/lists/${p3.id}/copy`, { school: 'مدرسة النصر الخاصة', grade: 'رابعة ابتدائي' });
  await mk('مدرسة النصر الخاصة', 'خامسة ابتدائي', [it('كشكول 80 ورقة', 'كشكول 80 ورقة مسطر', 10), it('قلم جاف', 'قلم جاف أزرق روتو', 6), it('علبة هندسة', 'علبة هندسة', 1)]);
  await mk('مدرسة أحمد زويل الرسمية', 'أولى إعدادي', [it('كشكول 80 ورقة', 'كشكول 80 ورقة مسطر', 12), it('قلم جاف', 'قلم جاف أزرق روتو', 4), it('مسطرة', 'مسطرة 30 سم', 1), it('علبة هندسة', 'علبة هندسة', 1)]);
  // a parent asks from the app; another at the counter, already prepared
  const parent = (await api(o, 'POST', '/api/v1/customers', { name: 'منى عادل', phone: '01011112222' })).id;
  const fam = { c: `ros_shop=${shopperCookie(parent, me.tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${SLUG}/lists/${p3.id}/order`, { notes: 'اسم الطالب: يوسف أحمد' });
  const q2 = await api(o, 'POST', '/api/v1/book/list-orders', { list_id: p4.id, customer_label: 'هاني فاروق', phone: '01022223333', notes: 'هيعدّي بكرة الضهر' });
  const q2v = await api(o, 'GET', `/api/v1/book/list-orders/${q2.id}`);
  await api(o, 'POST', `/api/v1/book/list-orders/${q2.id}/ready`, { lines: q2v.lines.filter((l) => l.free >= l.qty).map((l) => ({ variant_id: l.variant_id, qty: l.qty, item_id: l.item_id })) });
  await api(o, 'POST', `/api/v1/book/lists/${p4.id}/sell`, { register_id: reg.id, lines: [{ variant_id: P['كشكول 80 ورقة مسطر'], qty: 8 }, { variant_id: P['قلم جاف أزرق روتو'], qty: 6 }], payments: [{ method: 'cash', amount: 207 }] });
  // outside books
  const title = (name, price, grade, subject, term, publisher, expected) => api(o, 'POST', '/api/v1/book/titles', { name, price, grade, subject, term, publisher, expected_on: expected || null });
  const adwaa = await title('الأضواء رياضيات تالتة إعدادي ترم أول', 120, 'تالتة إعدادي', 'رياضيات', '1', 'الأضواء', cairo(5));
  const moasser = await title('المعاصر إنجليزي أولى إعدادي ترم أول', 135, 'أولى إعدادي', 'إنجليزي', '1', 'المعاصر');
  await title('سلاح التلميذ عربي تالتة ابتدائي', 95, 'تالتة ابتدائي', 'عربي', '1', 'سلاح التلميذ');
  for (const [n, ph] of [['كريم سامي', '01033334444'], ['ريهام فتحي', '01044445555'], ['أحمد مجدي', '01055556666']]) await api(o, 'POST', '/api/v1/book/holds', { title_id: adwaa.id, customer_label: n, phone: ph });
  await api(fam, 'POST', `/api/v1/shop/${SLUG}/books/${adwaa.id}/hold`, {});
  for (const [n, ph] of [['سارة نبيل', '01066667777'], ['محمود رضا', '01077778888'], ['نهى سليم', '01088889999']]) await api(o, 'POST', '/api/v1/book/holds', { title_id: moasser.id, customer_label: n, phone: ph });
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'شحنة المعاصر', lines: [{ variant_id: moasser.variant_id, qty: 2, unit_cost: 95 }] });
  await api(o, 'POST', `/api/v1/book/titles/${moasser.id}/arrived`, {});
  // copies
  const spec = (pages, copies, extra = {}) => ({ pages, copies, color: false, sides: 1, size: 'A4', binding: 'none', lamination: false, ...extra });
  await api(o, 'POST', '/api/v1/book/print', { spec: spec(48, 2, { sides: 2, binding: 'spiral', title: 'ملزمة فيزيا' }), now: false, customer_label: 'عمر طارق', phone: '01099990000', due_at: new Date(Date.now() + 3600000).toISOString() });
  const j2 = await api(o, 'POST', '/api/v1/book/print', { spec: spec(6, 30, { title: 'ورق امتحان' }), now: false, customer_label: 'أ. هدى (مدرّسة)', phone: '01012121212', due_at: new Date(Date.now() - 1800000).toISOString() });
  await api(o, 'POST', '/api/v1/book/print', { spec: spec(3, 1, { color: true }), now: true, register_id: reg.id, payments: [{ method: 'cash', amount: 15 }] });
  return { o, p3, adwaa, moasser, parent, tenant: me.tenant, j2 };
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
  const printJob = async (p) => {
    await p.click('#pc-pages', { clickCount: 3 }); await p.type('#pc-pages', '24');
    await p.click('#pc-copies', { clickCount: 3 }); await p.type('#pc-copies', '3');
    await clickText(p, '.pc-seg button', 'وشين'); await clickText(p, '.bk-chip', 'سلك');
  };
  const st = await staff();
  await shot(st, '/', 1440, 'b01_home', null, true);
  await shot(st, '/lists', 1440, 'b02_lists', null, true);
  await shot(st, `/lists/${s.p3.id}`, 1440, 'b03_list', null, true);
  await shot(st, `/lists/${s.p3.id}`, 1440, 'b04_list_sell', async (p) => { await clickText(p, 'button', 'بيع القايمة'); }, true);
  await shot(st, `/lists/${s.p3.id}`, 1440, 'b05_list_edit', async (p) => { await clickText(p, 'button', 'عدّل البنود'); }, true);
  await shot(st, '/list-orders', 1440, 'b06_list_orders');
  await shot(st, '/list-orders', 1440, 'b07_order_drawer', async (p) => { await clickText(p, '.lo-row', 'منى'); });
  await shot(st, '/print', 1440, 'b08_print', printJob, true);
  await shot(st, '/holds', 1440, 'b09_holds');
  await shot(st, '/holds', 1440, 'b10_hold_queue', async (p) => { await clickText(p, '.bh-row', 'المعاصر'); });
  await shot(st, '/book-setup', 1440, 'b11_setup', null, true);
  await shot(st, `/lists/${s.p3.id}`, 390, 'b12_list_phone', null, true);
  await shot(st, '/print', 390, 'b13_print_phone', printJob, true);
  await shot(st, '/', 390, 'b14_home_phone', null, true);
  await shot(st, `/lists/${s.p3.id}`, 1440, 'b15_list_dark', async (p) => {
    for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); }
  });
  await st.close();
  const en = await staff(true);
  await shot(en, `/lists/${s.p3.id}`, 1440, 'b16_en_list');
  await shot(en, '/print', 1440, 'b17_en_print');
  await en.close();
  const pub = await browser.createBrowserContext();
  await shot(pub, `/s/${SLUG}`, 390, 'b18_app_front');
  await shot(pub, `/s/${SLUG}/lists?list=${s.p3.id}`, 390, 'b19_app_list', null, true);
  await pub.close();
  const fam = await browser.createBrowserContext(); fam.__cookie = shopperCookie(s.parent, s.tenant.id);
  await shot(fam, `/s/${SLUG}/lists?tab=books`, 390, 'b20_app_books', null, true);
  await shot(fam, `/s/${SLUG}/lists?tab=mine`, 390, 'b21_app_mine');
  await fam.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
