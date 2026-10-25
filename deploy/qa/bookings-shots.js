// Visual QA for the events hall (M22) and the rental shop (M23) against a THROWAWAY instance (never live): seeds one
// hall and one dress-rental shop through the real API — halls, packages, extras, bookings in every state with their
// money; models, pieces by size, rentals out, late, returned and requested — then captures every staff screen and
// the customer's app.
// docker run --rm --network retail-qa -e BASE=http://retail-cand:3000 -e QA_EMAIL=… -e QA_PASSWORD=… -e QA_JWT=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/bookings-shots.js
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const HALL = 'qasr-elamira', SHOP = 'fostan-layla';
const errors = [], notes = [];

/** A soft garment silhouette on a pastel background (placeholder art, no real product photo). */
function garment(bg, fg, w = 300, h = 400) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = [0];
    for (let x = 0; x < w; x++) {
      const dx = Math.abs(x - w / 2), t = y / h;
      const top = t > 0.12 && t < 0.42 && dx < w * (0.12 + (t - 0.12) * 0.15);
      const skirt = t >= 0.42 && t < 0.92 && dx < w * (0.16 + (t - 0.42) * 0.55);
      const straps = t > 0.06 && t <= 0.12 && Math.abs(dx - w * 0.08) < 4;
      const c = top || skirt || straps ? fg : bg; row.push(c[0], c[1], c[2]);
    }
    rows.push(Buffer.from(row));
  }
  const raw = Buffer.concat(rows);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function api(jar, method, path, body, raw) {
  const headers = { Origin: BASE, Cookie: jar.c || '' };
  headers['Content-Type'] = raw ? raw.type : 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: raw ? raw.data : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
const b64u = (s) => Buffer.from(s).toString('base64url');
function jwt(payload) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })); const p = b64u(JSON.stringify(payload));
  return `${h}.${p}.${crypto.createHmac('sha256', process.env.QA_JWT).update(`${h}.${p}`).digest('base64url')}`;
}
const cairo = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
const shopperCookie = (customerId, tenantId) => ({ name: 'ros_shop', value: jwt({ k: 'c', sub: customerId, tid: tenantId, sv: 1, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }), url: BASE, httpOnly: true });

async function tenantFor(p, template, name, slug, owner) {
  const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${slug}`);
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template, name, slug, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التسعين، التجمع', phone: '0225550000' }, owner: { name: owner, username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); }
  return o;
}

async function seedHall(p) {
  const o = await tenantFor(p, 'EVENTS_HALL', 'قصر الأميرة للحفلات', HALL, 'أ. شريف منصور');
  const setup = await api(o, 'GET', '/api/v1/events/setup');
  const branch = setup.branches[0].id;
  const sessions = [{ key: 'day', name: 'فترة صباحي', from: '13:00', to: '18:00' }, { key: 'night', name: 'فترة مسائي', from: '20:00', to: '01:00' }];
  const big = await api(o, 'POST', '/api/v1/events/spaces', { branch_id: branch, name: 'القاعة الكبرى', capacity: 400, price: 15000, color: '#B03A2E', sessions });
  const garden = await api(o, 'POST', '/api/v1/events/spaces', { branch_id: branch, name: 'الجاردن', capacity: 250, price: 9000, color: '#1E8449', sessions });
  const silver = await api(o, 'POST', '/api/v1/events/packages', { name: 'الباقة الفضية', per_guest: 250, fixed: 0, includes: ['عشا بوفيه', 'كوشة', 'ديكور ورد'] });
  const gold = await api(o, 'POST', '/api/v1/events/packages', { name: 'الباقة الذهبية', per_guest: 400, fixed: 5000, includes: ['عشا فاخر', 'كوشة', 'ديكور ورد طبيعي', 'دي جي', 'إضاءة'], min_guests: 150 });
  const ex = {};
  for (const [k, name, price, per] of [['dj', 'دي جي', 3000, false], ['photo', 'تصوير فيديو وفوتو', 5000, false], ['zaffa', 'زفة', 2500, false], ['cake', 'تورتة 3 أدوار', 1800, false], ['drinks', 'مشروبات ترحيب', 35, true]])
    ex[k] = (await api(o, 'POST', '/api/v1/events/extras', { name, price, per_guest: per })).id;
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch, code: 'HALL', name: 'خزنة القاعة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 1000 });
  const book = (b) => api(o, 'POST', '/api/v1/events/bookings', b);
  const pay = (id, amount, method = 'cash') => api(o, 'POST', `/api/v1/events/bookings/${id}/payments`, { amount, method });
  // a wedding: deposit paid, so confirmed; half of it still due
  const b1 = await book({ space_id: big.id, day: cairo(5), session_key: 'night', guests: 300, package_id: gold.id, extras: [{ id: ex.dj }, { id: ex.photo }, { id: ex.drinks }], customer_label: 'أحمد سمير', phone: '01011112222', kind: 'wedding', title: 'فرح أحمد ونورهان', discount: 2000 });
  const v1 = await api(o, 'GET', `/api/v1/events/bookings/${b1.id}`);
  await pay(b1.id, v1.booking.deposit_required);
  // a birthday on hold, the date kept for three days
  const b2 = await book({ space_id: garden.id, day: cairo(2), session_key: 'day', guests: 120, package_id: silver.id, extras: [{ id: ex.cake }], customer_label: 'ريهام سعيد', phone: '01022223333', kind: 'birthday', title: 'عيد ميلاد سليم الخامس' });
  // an engagement, confirmed, some paid
  const b3 = await book({ space_id: big.id, day: cairo(9), session_key: 'day', guests: 200, package_id: silver.id, extras: [{ id: ex.zaffa }], customer_label: 'محمود فتحي', phone: '01033334444', kind: 'engagement', status: 'confirmed' });
  await pay(b3.id, 20000, 'transfer');
  // a past one, closed with its invoice
  const b4 = await book({ space_id: garden.id, day: cairo(-3), session_key: 'night', guests: 180, package_id: silver.id, customer_label: 'نهى حسن', phone: '01044445555', kind: 'graduation', title: 'حفلة تخرج دفعة 2026' });
  const v4 = await api(o, 'GET', `/api/v1/events/bookings/${b4.id}`);
  await pay(b4.id, v4.booking.deposit_required);
  await api(o, 'POST', `/api/v1/events/bookings/${b4.id}/close`, { register_id: reg.id, rest: [{ method: 'cash', amount: v4.booking.total - v4.booking.deposit_required }] });
  // a cancelled one: half the deposit back, half kept
  const b5 = await book({ space_id: garden.id, day: cairo(12), session_key: 'night', guests: 150, customer_label: 'شريف عادل', phone: '01055556666', kind: 'wedding' });
  await pay(b5.id, 3000);
  await api(o, 'POST', `/api/v1/events/bookings/${b5.id}/cancel`, { reason: 'العريس سافر وأجّلوا الفرح', refund: 1500, method: 'cash', register_id: reg.id });
  // more of the month, and the next
  for (const [plus, s, sess, name, kind, guests] of [[1, big, 'night', 'داليا وليد', 'engagement', 180], [6, garden, 'day', 'كريم سمير', 'aqiqa', 90], [14, big, 'night', 'إسلام رأفت', 'wedding', 350], [16, garden, 'night', 'مصطفى عاطف', 'birthday', 70], [20, big, 'day', 'شركة النيل للمقاولات', 'conference', 220], [33, big, 'night', 'هشام كمال', 'wedding', 320]]) {
    const b = await book({ space_id: s.id, day: cairo(plus), session_key: sess, guests, package_id: silver.id, customer_label: name, phone: `0109${String(plus).padStart(7, '0')}`, kind, status: plus % 2 ? 'confirmed' : 'hold' });
    if (plus % 2) await pay(b.id, 5000);
  }
  // tick a couple of the wedding's checklist
  const v1b = await api(o, 'GET', `/api/v1/events/bookings/${b1.id}`);
  for (const x of v1b.tasks.slice(0, 2)) await api(o, 'PUT', `/api/v1/events/tasks/${x.id}`, { done: true });
  // a family asks from the app
  const cust = await api(o, 'POST', '/api/v1/customers', { name: 'منى عبد الرحمن', phone: '01066667777' });
  const me = await api(o, 'GET', '/api/v1/me');
  const fam = { c: `ros_shop=${shopperCookie(cust.id, me.tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${HALL}/events/request`, { space_id: garden.id, day: cairo(18), session_key: 'night', guests: 200, package_id: gold.id, kind: 'engagement', notes: 'عايزين نشوف القاعة الأول' });
  const req = (await api(o, 'GET', '/api/v1/events/bookings?status=request')).items[0];
  return { o, b1, b2, b3, b4, b5, req, cust, tenant: me.tenant };
}

async function seedRental(p) {
  const o = await tenantFor(p, 'RENTAL', 'فساتين ليلى', SHOP, 'ليلى مراد');
  const PAL = [[[246, 240, 236], [30, 30, 36]], [[250, 246, 240], [236, 226, 214]], [[234, 240, 248], [36, 52, 92]], [[248, 238, 240], [196, 160, 120]], [[240, 234, 248], [120, 60, 120]]];
  const item = async (body, sizes, pal) => {
    const i = await api(o, 'POST', '/api/v1/rental/items', { ...body, units: sizes.map((size) => ({ size })) });
    await api(o, 'POST', `/api/v1/rental/items/${i.id}/photo`, null, { data: garment(pal[0], pal[1]), type: 'image/png' });
    return i;
  };
  const black = await item({ name: 'فستان سواريه أسود', category: 'فساتين سواريه', pricing: 'per_rental', price: 1200, security: 2000, late_fee: 200, rental_days: 2, buffer_days: 1 }, ['36', '38', '40', '42'], PAL[0]);
  const bride = await item({ name: 'فستان زفاف دانتيل', category: 'فساتين زفاف', pricing: 'per_rental', price: 6000, security: 5000, late_fee: 500, rental_days: 3, buffer_days: 2, description: 'دانتيل فرنساوي، ديل طويل، معاه طرحة' }, ['38', '40'], PAL[1]);
  const suit = await item({ name: 'بدلة رجالي كحلي', category: 'بدل', pricing: 'per_rental', price: 900, security: 1500, late_fee: 150, rental_days: 2, buffer_days: 1 }, ['48', '50', '52', '54'], PAL[2]);
  const acc = await item({ name: 'طقم إكسسوار عروسة', category: 'إكسسوارات', pricing: 'per_day', price: 150, security: 500, late_fee: 100, rental_days: 2, buffer_days: 0 }, [''], PAL[3]);
  await item({ name: 'فستان خطوبة موف', category: 'فساتين سواريه', pricing: 'per_rental', price: 1500, security: 2000, late_fee: 200, rental_days: 2, buffer_days: 1 }, ['36', '40'], PAL[4]);
  const setup = await api(o, 'GET', '/api/v1/rental/setup');
  const U = (id, size) => setup.items.find((x) => x.id === id).units.find((u) => (u.size || '') === size).id;
  const branch = setup.branches[0].id;
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch, code: 'SHOP', name: 'الخزنة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 2000 });
  // one piece in the cleaner's
  await api(o, 'PUT', `/api/v1/rental/units/${U(black.id, '42')}`, { size: '42', status: 'maintenance', condition: 'في التنضيف' });
  const rent = (b) => api(o, 'POST', '/api/v1/rental/orders', b);
  const dep = (id, amount) => api(o, 'POST', `/api/v1/rental/orders/${id}/deposit`, { amount, method: 'cash' });
  const hand = async (id) => { const v = await api(o, 'GET', `/api/v1/rental/orders/${id}`); return api(o, 'POST', `/api/v1/rental/orders/${id}/handover`, { register_id: reg.id, rest: v.order.left > 0 ? [{ method: 'cash', amount: v.order.left }] : [], security: v.order.security_required, security_method: 'cash' }); };
  // picks up today
  const o1 = await rent({ unit_ids: [U(black.id, '38'), U(acc.id, '')], starts_on: cairo(0), ends_on: cairo(2), customer_label: 'سارة ياسر', phone: '01077778888', notes: 'محتاجة تقصير 3 سم' });
  await dep(o1.id, 400);
  // out and late
  const o2 = await rent({ unit_ids: [U(suit.id, '52')], starts_on: cairo(-4), ends_on: cairo(-2), customer_label: 'عمر شريف', phone: '01088889999' });
  await hand(o2.id);
  // out, back today
  const o3 = await rent({ unit_ids: [U(black.id, '36')], starts_on: cairo(-2), ends_on: cairo(0), customer_label: 'جنى وليد', phone: '01099990000' });
  await dep(o3.id, 300); await hand(o3.id);
  // returned with a stain
  const o4 = await rent({ unit_ids: [U(suit.id, '50')], starts_on: cairo(-7), ends_on: cairo(-5), customer_label: 'زياد كريم', phone: '01012345678' });
  await hand(o4.id);
  await api(o, 'POST', `/api/v1/rental/orders/${o4.id}/return`, { register_id: reg.id, damage: 300, damage_note: 'بقعة على الجاكيت', conditions: { [U(suit.id, '50')]: 'بقعة صغيرة اتنضفت' } });
  // the bride: fitting today, pickup in two days
  const o5 = await rent({ unit_ids: [U(bride.id, '40'), U(acc.id, '')].slice(0, 1), starts_on: cairo(2), ends_on: cairo(4), fitting_on: cairo(0), customer_label: 'نورهان علي', phone: '01011223344', notes: 'الفرح يوم ' + cairo(3) });
  await dep(o5.id, 2000);
  // cancelled, deposit back
  const o6 = await rent({ unit_ids: [U(suit.id, '48')], starts_on: cairo(6), ends_on: cairo(8), customer_label: 'محمد حامد', phone: '01055443322' });
  await dep(o6.id, 300);
  await api(o, 'POST', `/api/v1/rental/orders/${o6.id}/cancel`, { reason: 'لقى بدلة تانية', refund: 300, method: 'cash' });
  // a customer asks from the app
  const cust = await api(o, 'POST', '/api/v1/customers', { name: 'هبة سامي', phone: '01066554433' });
  const me = await api(o, 'GET', '/api/v1/me');
  const fam = { c: `ros_shop=${shopperCookie(cust.id, me.tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${SHOP}/rental/request`, { item_id: black.id, size: '40', starts_on: cairo(3), ends_on: cairo(5), notes: 'لخطوبة أختي' });
  const req = (await api(o, 'GET', '/api/v1/rental/orders?status=request')).items[0];
  return { o, o1, o2, o3, o4, o5, req, cust, tenant: me.tenant };
}

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const H = await seedHall(p);
  const R = await seedRental(p);
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, h) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 300)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.setViewport({ width: w, height: h || (w < 500 ? 844 : w < 1100 ? 1280 : 900) });
    if (ctx.__cookie) await page.setCookie(ctx.__cookie);
    if (ctx.__en) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('ros.locale', 'en'); } catch {} });
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 15000 }).catch(() => undefined);
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1800));
    await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined);
    return page;
  }
  async function check(page, name, w) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.src).map((i) => i.src));
    if (broken.length) errors.push(`broken image on ${name}: ${broken.slice(0, 3).join(', ')}`);
  }
  async function shot(ctx, path, w, name, act, full = false) {
    const page = await open(ctx, path, w);
    if (act) { try { await act(page); } catch (e) { errors.push(`action ${name}: ${e.message}`); } await new Promise((r) => setTimeout(r, 1200)); await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined); }
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 300));
    await check(page, name, w);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full });
    await page.close();
  }
  const clickText = async (page, sel, text) => {
    const ok = await page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text) && !e.disabled); if (el) { el.click(); return true; } return false; }, sel, text);
    if (!ok) throw new Error(`no ${sel} with «${text}»`);
  };
  async function staff(slug, en = false) {
    const ctx = await browser.createBrowserContext(); ctx.__en = en;
    const lp = await open(ctx, `/login?store=${slug}`, 1440);
    await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
    await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await lp.close();
    return ctx;
  }

  // ---------------- the hall
  const h = await staff(HALL);
  await shot(h, '/', 1440, 'h01_home', null, true);
  await shot(h, '/events/calendar', 1440, 'h02_calendar', null, true);
  await shot(h, '/events', 1440, 'h03_bookings');
  await shot(h, `/events/new?day=${cairo(4)}`, 1440, 'h04_new_booking', async (pg) => {
    await clickText(pg, '.bk-pick', 'فترة مسائي'); await clickText(pg, '.bk-pick', 'الباقة الذهبية');
    await pg.type('input[type=number]', '250'); await new Promise((r) => setTimeout(r, 300));
    await clickText(pg, 'label.ui-switch', 'دي جي'); await clickText(pg, 'label.ui-switch', 'زفة');
    const name = await pg.$$('.form-grid input'); if (name[2]) await name[2].type('نادين حسام');
  }, true);
  await shot(h, `/events/${H.b1.id}`, 1440, 'h05_booking', null, true);
  await shot(h, `/events/${H.b1.id}`, 1440, 'h06_booking_pay', async (pg) => { await clickText(pg, 'button', 'خد دفعة'); });
  await shot(h, `/events/${H.b3.id}`, 1440, 'h07_booking_close', async (pg) => { await clickText(pg, 'button', 'قفل الحجز'); });
  await shot(h, `/events/${H.b2.id}`, 1440, 'h08_booking_hold_cancel', async (pg) => { await clickText(pg, 'button', 'إلغاء الحجز'); });
  await shot(h, `/events/${H.b4.id}`, 1440, 'h09_booking_done', null, true);
  await shot(h, `/events/${H.req.id}`, 1440, 'h10_booking_request');
  await shot(h, `/events/${H.b1.id}/contract`, 1440, 'h11_contract', null, true);
  await shot(h, '/events/setup', 1440, 'h12_setup_halls');
  await shot(h, '/events/setup?tab=packages', 1440, 'h13_setup_packages');
  await shot(h, '/events/setup', 1440, 'h14_setup_hall_edit', async (pg) => { await pg.click('.es-cards .ui-btn'); });
  await shot(h, '/events/setup?tab=rules', 1440, 'h15_setup_rules');
  await shot(h, `/events/${H.b1.id}/edit`, 1440, 'h16_edit_booking', null, true);
  await shot(h, '/', 390, 'h17_home_phone', null, true);
  await shot(h, '/events/calendar', 390, 'h18_calendar_phone');
  await shot(h, `/events/${H.b1.id}`, 390, 'h19_booking_phone', null, true);
  await h.close();
  const he = await staff(HALL, true);
  await shot(he, '/', 1440, 'h20_en_home');
  await shot(he, `/events/${H.b1.id}`, 1440, 'h21_en_booking');
  await he.close();
  const hv = await browser.createBrowserContext();
  await shot(hv, `/s/${HALL}`, 390, 'h22_app_home');
  await shot(hv, `/s/${HALL}/events`, 390, 'h23_app_events', async (pg) => { const days = await pg.$$('.se-day:not([disabled])'); if (days[3]) await days[3].click(); await new Promise((r) => setTimeout(r, 300)); const s = await pg.$$('.se-sessions .se-opt:not([disabled])'); if (s[0]) await s[0].click(); notes.push('arrows ' + await pg.evaluate(() => ['.se-prev svg', '.se-next svg'].map((q) => q + '=' + getComputedStyle(document.querySelector(q)).transform + '@' + Math.round(document.querySelector(q).getBoundingClientRect().x)).join(' '))); }, true);
  await hv.close();
  const hf = await browser.createBrowserContext(); hf.__cookie = shopperCookie(H.cust.id, H.tenant.id);
  await shot(hf, `/s/${HALL}/events?tab=mine`, 390, 'h24_app_mine', null, true);
  await hf.close();

  // ---------------- the rental shop
  const r = await staff(SHOP);
  await shot(r, '/', 1440, 'r01_home', null, true);
  await shot(r, '/rentals', 1440, 'r02_orders');
  await shot(r, '/rentals/new', 1440, 'r03_new', async (pg) => {
    const free = await pg.$$('.rn-unit:not([disabled])'); if (free[1]) await free[1].click(); if (free[6]) await free[6].click();
    const inp = await pg.$$('.panel:nth-of-type(3) .form-grid input'); if (inp[0]) await inp[0].type('ياسمين فؤاد');
  }, true);
  await shot(r, `/rentals/${R.o1.id}`, 1440, 'r04_pickup_today', null, true);
  await shot(r, `/rentals/${R.o1.id}`, 1440, 'r05_handover', async (pg) => { await clickText(pg, 'button', 'تسليم للعميل'); });
  await shot(r, `/rentals/${R.o2.id}`, 1440, 'r06_late', null, true);
  await shot(r, `/rentals/${R.o2.id}`, 1440, 'r07_return_late', async (pg) => { await clickText(pg, 'button', 'استلام القطع راجعة'); });
  await shot(r, `/rentals/${R.o4.id}`, 1440, 'r08_returned', null, true);
  await shot(r, `/rentals/${R.req.id}`, 1440, 'r09_request_pick', async (pg) => { await clickText(pg, 'button', 'اختار القطعة'); });
  await shot(r, '/rental-items', 1440, 'r10_items', null, true);
  await shot(r, '/rental-items', 1440, 'r11_item_new', async (pg) => { await clickText(pg, 'button', 'موديل جديد'); });
  await shot(r, '/rentals/calendar', 1440, 'r12_calendar', null, true);
  await shot(r, `/rentals/${R.o5.id}/contract`, 1440, 'r13_slip', null, true);
  await shot(r, '/rental-items?tab=rules', 1440, 'r14_rules');
  await shot(r, '/', 390, 'r15_home_phone', null, true);
  await shot(r, `/rentals/${R.o2.id}`, 390, 'r16_late_phone', null, true);
  await shot(r, '/rentals/calendar', 390, 'r17_calendar_phone');
  await r.close();
  const re = await staff(SHOP, true);
  await shot(re, '/rental-items', 1440, 'r18_en_items');
  await shot(re, `/rentals/${R.o2.id}`, 1440, 'r19_en_late');
  await re.close();
  const rv = await browser.createBrowserContext();
  await shot(rv, `/s/${SHOP}`, 390, 'r20_app_home');
  await shot(rv, `/s/${SHOP}/rental`, 390, 'r21_app_catalogue', null, true);
  await shot(rv, `/s/${SHOP}/rental`, 390, 'r22_app_pick', async (pg) => { await clickText(pg, '.sr-card button', 'اطلبه'); });
  await rv.close();
  const rf = await browser.createBrowserContext(); rf.__cookie = shopperCookie(R.cust.id, R.tenant.id);
  await shot(rf, `/s/${SHOP}/rental?tab=mine`, 390, 'r23_app_mine', null, true);
  await rf.close();

  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report);
  console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
