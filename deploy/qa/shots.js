// Visual QA (M1–M5) against a THROWAWAY instance: seeds three stores (one per look) through the API, then screenshots
// the platform console and each store's back office at desktop and phone widths, collecting console errors and overflow.
// docker run --rm --network retail-qa -e BASE=http://retail-qa:3000 -e QA_EMAIL=… -e QA_PASSWORD=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/shots.js
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-qa:3000';
const WA_STUB = process.env.WA_STUB || 'http://retail-qa-wa:3000';
const OUT = process.env.OUT || '/out';
const errors = [];
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const zlib = require('zlib');
/** A plain square PNG with two colour bands (stands in for a product photo). */
function png(rgb1, rgb2, size = 96) {
  const row = (y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => (y < size * 0.62 ? rgb1 : rgb2)).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, (_, y) => row(y)));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function gtin(body12) { let s = 0; for (let i = 0; i < 12; i++) s += Number(body12[11 - i]) * (i % 2 === 0 ? 3 : 1); return body12 + ((10 - (s % 10)) % 10); }
const CATALOG = {
  'yasmin-market': [['زيت عباد الشمس 800 مل', 89, [233, 176, 60]], ['أرز مصري فاخر 1 كجم', 38, [236, 228, 212]], ['سكر أبيض 1 كجم', 36.5, [240, 240, 240]], ['شاي ناعم 250 جم', 65, [180, 40, 40]], ['مكرونة قلم 400 جم', 18, null], ['لبن كامل الدسم 1 لتر', 42, [60, 120, 200]], ['مياه معدنية 1.5 لتر', 9, null], ['بيض أحمر كرتونة 30', 190, null]],
  'fashion-house': [['تيشيرت قطن', 250, [30, 60, 110]], ['بنطلون جينز', 650, [50, 80, 140]], ['كوتشي رياضي', 1200, null], ['شنطة جلد', 900, [120, 80, 50]], ['قميص كتان', 480, null]],
  'baraka-roastery': [['بن محوّج', 480, [90, 60, 40]], ['لوز محمص', 620, [210, 170, 120]], ['كاجو', 780, null], ['لب سوري', 160, [230, 220, 200]], ['فستق حلبي', 950, null]],
};

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`);
  return d;
}
async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const stores = [
    { template: 'SUPERMARKET', name: 'ماركت الياسمين', slug: 'yasmin-market', look: 'wardiya', city: 'القاهرة', warehouses: true, expiry: true },
    { template: 'FASHION', name: 'بيت الموضة', slug: 'fashion-house', look: 'raff', city: 'الإسكندرية', warehouses: true, expiry: false },
    { template: 'ROASTERY', name: 'محمصة البركة', slug: 'baraka-roastery', look: 'souq', city: 'المنصورة', warehouses: false, expiry: true },
  ];
  for (const s of stores) {
    const exists = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${s.slug}`);
    if (!exists.ok) continue;
    await api(p, 'POST', '/api/v1/platform/tenants', { template: s.template, name: s.name, slug: s.slug, look: s.look, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: s.city, address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'إبراهيم ناجي', username: 'owner', password: PW1 } });
    const o = {};
    await api(o, 'POST', '/api/v1/auth/login', { store: s.slug, username: 'owner', password: PW1 });
    await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
    const roles = await api(o, 'GET', '/api/v1/roles');
    const role = (c) => roles.find((r) => r.code === c)?.id;
    const staff = [['منى عادل', 'mona', 'cashier'], ['كريم سامي', 'karim', 'manager'], ['هالة محمود', 'hala', roles.some((r) => r.code === 'inventory_manager') ? 'inventory_manager' : 'cashier']];
    for (const [name, username, code] of staff) await api(o, 'POST', '/api/v1/users', { name, username, role_ids: [role(code)], all_branches: true });
    if (s.template === 'SUPERMARKET') await api(o, 'POST', '/api/v1/branches', { name: 'فرع المعادي', city: 'القاهرة', address: 'شارع 9، المعادي', phone: '0225551111' });
    const meta = await api(o, 'GET', '/api/v1/catalog/meta');
    const piece = meta.units.find((u) => u.code === 'piece').id;
    const made = [];
    let n = 0;
    for (const [name, price, color] of CATALOG[s.slug]) {
      n++;
      const code = gtin('622' + String(s.slug.length).padStart(2, '0') + String(n).padStart(7, '0'));
      const p = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: meta.categories[n % meta.categories.length].id, variants: [{ price, cost: Math.round(price * 0.78 * 100) / 100, barcodes: [code] }] });
      p.barcode = code;
      if (color) {
        const r = await fetch(`${BASE}/api/v1/products/${p.id}/images`, { method: 'POST', headers: { 'Content-Type': 'image/png', Origin: BASE, Cookie: o.c }, body: png(color, [255, 255, 255]) });
        if (!r.ok) throw new Error('image upload ' + r.status);
      }
      made.push(p);
    }
    await seedStock(o, s, made, piece);
    await seedWhatsApp(o, s);
    s.till = await seedTill(o, s, made);
  }
  return stores;
}

/** The store's WhatsApp, pointed at the stand-in carrier: linked before the first sale so a receipt really queues. */
async function seedWhatsApp(o, s) {
  const on = await api(o, 'GET', '/api/v1/whatsapp').catch(() => null);
  if (!on) return;
  await api(o, 'PUT', '/api/v1/whatsapp/connection', { api_key: 'sk_test_qa_shots_key', base_url: WA_STUB, sender_phone: '01055500' + String(s.slug.length).padStart(3, '0') });
  await api(o, 'PUT', '/api/v1/whatsapp/settings', {
    owner_phones: ['01011223344'],
    quiet: { enabled: false, from: '22:00', to: '09:00' },
    daily_report: { enabled: true, time: '21:00' },
    alerts: { low_stock: true, expiry: true, shift_variance: true },
  }).catch(() => undefined);
  await api(o, 'POST', '/api/v1/whatsapp/test', { phone: '01011223344' }).catch(() => undefined);
}

/** A register, an open drawer, a customer and a few real sales — so the till screens have something to show. */
async function seedTill(o, s, products) {
  const boot = await api(o, 'GET', '/api/v1/pos/boot').catch(() => null);
  if (!boot) return null;
  const branches = await api(o, 'GET', '/api/v1/branches');
  const branch = branches.branches[0];
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch.id, warehouse_id: branch.warehouses?.[0]?.id || null, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  const cust = await api(o, 'POST', '/api/v1/customers', { name: 'أحمد مصطفى', phone: '01012345678', credit_limit: 500, tags: ['دائم'], status: 'active' }).catch(() => null);
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 }).catch(() => undefined);
  const line = (p, qty) => ({ variant_id: p.variants[0].id, qty });
  const sales = [];
  for (const [take, pay, withCustomer] of [[[[0, 2], [2, 1]], 'cash', false], [[[1, 3]], 'card', true], [[[3, 1], [0, 1]], 'cash', false]]) {
    const lines = take.map(([i, qty]) => line(products[i % products.length], qty));
    const priced = await api(o, 'POST', '/api/v1/pos/price', { lines });
    const sale = await api(o, 'POST', '/api/v1/pos/sales', {
      register_id: reg.id, lines, customer_id: withCustomer && cust ? cust.id : null,
      payments: [{ method: pay, amount: pay === 'cash' ? Math.ceil(priced.total / 50) * 50 : priced.total }],
    }).catch(() => null);
    if (sale) sales.push(sale);
  }
  // close the drawer one pound short and open a fresh one: the shift list then shows both states, and the
  // difference is exactly what the owner's alert is for
  const mine = await api(o, 'GET', '/api/v1/pos/boot').catch(() => null);
  if (mine?.shift?.id) {
    const cur = await api(o, 'GET', `/api/v1/pos/shifts/${mine.shift.id}`).catch(() => null);
    const expected = Number(cur?.totals?.expected_cash ?? 0);
    await api(o, 'POST', `/api/v1/pos/shifts/${mine.shift.id}/close`, { counted_cash: Math.max(0, expected - 15), note: 'فرق في العد' }).catch(() => undefined);
    await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 300 }).catch(() => undefined);
  }
  return { register: reg.id, sale: sales[0]?.id || null, customer: cust?.id || null, barcodes: products.map((p) => p.barcode).filter(Boolean) };
}

/** Real stock behind the screens: goods received, a shortage, lots with dates, a transfer on the way and an open count. */
async function seedStock(o, s, products, piece) {
  const meta = await api(o, 'GET', '/api/v1/inventory/meta');
  const wh = meta.warehouses[0].id;
  const line = (p, qty, cost) => ({ variant_id: p.variants[0].id, qty, unit_cost: cost });
  await api(o, 'POST', '/api/v1/inventory/adjustments', {
    warehouse_id: wh, kind: 'opening', reason: 'رصيد أول المدة',
    lines: products.map((p, i) => line(p, [40, 25, 120, 8, 60, 15, 200, 30][i % 8], Math.round(Number(p.variants[0].price) * 0.78 * 100) / 100)),
  });
  // one item runs low and one is written off, so the alerts on the stock page are real
  await api(o, 'PUT', `/api/v1/inventory/stock/${products[3].variants[0].id}/reorder`, { warehouse_id: wh, reorder_point: 20, reorder_qty: 50 });
  await api(o, 'PUT', `/api/v1/inventory/stock/${products[1].variants[0].id}/reorder`, { warehouse_id: wh, reorder_point: 30, reorder_qty: 60 });
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'damage', reason: 'اتكسر في العرض', lines: [{ variant_id: products[0].variants[0].id, qty: 3 }] });
  await api(o, 'POST', '/api/v1/inventory/reservations', { warehouse_id: wh, variant_id: products[2].variants[0].id, qty: 5, customer_label: 'أم محمد — تليفون 0100' });

  if (s.expiry) {
    const fresh = await api(o, 'POST', '/api/v1/products', { name: 'لبن طازة 1 لتر', base_unit_id: piece, track_expiry: true, variants: [{ price: 42, cost: 33 }] });
    const soon = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 120 * 86400000).toISOString().slice(0, 10);
    await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'فاتورة مورد 1187', lines: [
      { variant_id: fresh.variants[0].id, qty: 24, unit_cost: 33, batch_no: 'L-2411', expires_on: soon },
      { variant_id: fresh.variants[0].id, qty: 36, unit_cost: 33.5, batch_no: 'L-2502', expires_on: later },
    ] });
  }
  if (s.warehouses) {
    const w2 = await api(o, 'POST', '/api/v1/warehouses', { code: 'WH-CENTRAL', name: 'المخزن المركزي', kind: 'central' });
    await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: w2.id, kind: 'opening', reason: 'رصيد المخزن المركزي', lines: products.slice(0, 4).map((p, i) => line(p, [90, 140, 60, 75][i], Math.round(Number(p.variants[0].price) * 0.75 * 100) / 100)) });
    await api(o, 'POST', '/api/v1/inventory/transfers', { from_warehouse_id: w2.id, to_warehouse_id: wh, note: 'تموين الفرع', lines: products.slice(0, 3).map((p, i) => ({ variant_id: p.variants[0].id, qty: [12, 20, 6][i] })), send: true });
  }
  const count = await api(o, 'POST', '/api/v1/inventory/counts', { warehouse_id: wh, name: 'جرد نهاية الشهر', scope: 'full' });
  const sheet = await api(o, 'GET', `/api/v1/inventory/counts/${count.id}?limit=6`);
  await api(o, 'PUT', `/api/v1/inventory/counts/${count.id}/lines`, { lines: sheet.lines.slice(0, 4).map((l, i) => ({ line_id: l.id, counted: Math.max(0, Number(l.on_hand) + [0, -2, 0, 1][i]) })) });
}
/** Latest cookie for a store owner (used to prime the label print page). */
async function ownerJar(slug) { const o = {}; await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); return o; }

(async () => {
  const stores = await seed();
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, dark) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    // an Error logged to the console prints as "JSHandle@error"; unwrap it so the message is actually useful
    page.on('console', async (m) => {
      if (m.type() !== 'error') return;
      let text = m.text();
      if (/JSHandle@/.test(text)) {
        try { text = (await Promise.all(m.args().map((a) => a.evaluate((v) => (v && v.stack) || String(v)).catch(() => '?')))).join(' | '); } catch { /* the page may be gone already */ }
      }
      if (!/ERR_NAME_NOT_RESOLVED/.test(text)) errors.push(`console ${path} :: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
    });
    if (dark !== undefined) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900, deviceScaleFactor: path.includes('print') ? 2 : 1 });
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined);
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 15000 }).catch(() => undefined);
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1200));
    // finish entrance animations so the capture shows the settled page, not a frame of the fade-in
    await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined);
    return page;
  }
  async function shot(ctx, path, w, name, dark) {
    const page = await open(ctx, path, w, dark);
    const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 4);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: tall });
    await page.close();
  }
  async function login(ctx, path, fill) {
    const page = await open(ctx, path, 1440);
    await fill(page);
    await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 });
    await page.close();
  }

  // platform console
  const pc = await browser.createBrowserContext();
  await shot(pc, '/platform/login', 1440, 'p_login');
  await login(pc, '/platform/login', async (pg) => { await pg.type('input[type=email]', process.env.QA_EMAIL); await pg.type('input[type=password]', process.env.QA_PASSWORD); });
  for (const [p, n] of [['/platform', 'p_overview'], ['/platform/global-catalog', 'p_global_catalog'], ['/platform/stores', 'p_stores']]) { await shot(pc, p, 1440, n); }
  await pc.close();

  // each store in its own look
  for (const s of stores) {
    const ctx = await browser.createBrowserContext();
    await shot(ctx, `/login?store=${s.slug}`, 390, `${s.look}_login`);
    await login(ctx, `/login?store=${s.slug}`, async (pg) => { await pg.type('input[autocomplete=username]', 'owner'); await pg.type('input[type=password]', PW2); });
    const pages = [['/', 'home'], ['/products', 'products'], ['/products/new', 'product_new'], ['/catalog', 'catalog'], ['/labels', 'labels'], ['/settings/catalog', 'settings_catalog'], ['/staff', 'staff'], ['/modules', 'modules'], ['/settings/branding', 'branding'],
      ['/stock', 'stock'], ['/stock/moves', 'stock_moves'], ['/stock/adjustments', 'adjustments'], ['/stock/adjustments/new', 'adjustment_new'], ['/stock/counts', 'counts'], ['/settings/inventory', 'settings_inventory'],
      ...(s.warehouses ? [['/stock/transfers', 'transfers']] : []), ...(s.expiry ? [['/stock/expiry', 'expiry']] : [])];
    for (const [p, n] of pages) await shot(ctx, p, 1440, `${s.look}_${n}`);
    for (const [p, n] of [['/', 'home'], ['/products', 'products'], ['/stock', 'stock']]) await shot(ctx, p, 390, `${s.look}_${n}`);

    // the till: fill a real basket through the screen itself, then capture it
    if (s.till) {
      const till = await open(ctx, '/pos', 1440);
      await till.waitForSelector('[data-pos-scan]', { timeout: 15000 }).catch(() => undefined);
      for (const code of (s.till.barcodes || []).slice(0, 3)) {
        await till.type('[data-pos-scan]', code, { delay: 5 }).catch(() => undefined);
        await till.keyboard.press('Enter');
        await new Promise((r) => setTimeout(r, 700));
      }
      await till.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }));
      const wide = await till.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) errors.push(`overflow-x ${s.look}_pos @1440: ${wide}px`);
      const filled = await till.evaluate(() => document.querySelectorAll('.scan-row:not(.head), .grid-line, .touch-line').length);
      if (!filled) errors.push(`${s.look}_pos: the basket stayed empty after three scans`);
      await till.screenshot({ path: `${OUT}/${s.look}_pos-1440.png` });
      await till.close();
      await shot(ctx, '/pos', 390, `${s.look}_pos`);
      if (s.till.sale) await shot(ctx, `/receipt/${s.till.sale}`, 900, `${s.look}_receipt`);
    }
    for (const [p, n] of [['/sales', 'sales'], ['/shifts', 'shifts'], ['/customers', 'customers'], ['/settings/pos', 'settings_pos'], ['/whatsapp', 'whatsapp'], ['/whatsapp/messages', 'wa_messages']]) await shot(ctx, p, 1440, `${s.look}_${n}`);
    await shot(ctx, '/whatsapp', 390, `${s.look}_whatsapp`);
    // a product page and the label print sheet (the print sheet is also decoded by a barcode reader afterwards)
    const o = await ownerJar(s.slug);
    const list = await api(o, 'GET', '/api/v1/products?limit=3');
    await shot(ctx, `/products/${list.items[0].id}`, 1440, `${s.look}_product`);
    await shot(ctx, `/products/${list.items[0].id}`, 390, `${s.look}_product`);
    const items = (await api(o, 'POST', '/api/v1/labels/items', { variant_ids: list.items.map((x) => x.variant_id) })).items;
    for (const tpl of ['a4', 'sticker']) {
      const pg = await ctx.newPage();
      await pg.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
      await pg.evaluate((job) => localStorage.setItem('ros.labels.print', JSON.stringify(job)), { at: Date.now(), opts: { template: tpl, price: true, store: true }, items: items.map((x) => ({ ...x, qty: 1 })) });
      await pg.close();
      if (s.look === 'wardiya' || tpl === 'a4') await shot(ctx, '/labels/print', 1440, `${s.look}_print_${tpl}`);
    }
    await ctx.close();
  }
  // English / LTR spot check
  const en = await browser.createBrowserContext();
  await login(en, '/login?store=yasmin-market', async (pg) => { await pg.type('input[autocomplete=username]', 'owner'); await pg.type('input[type=password]', PW2); });
  const lp = await en.newPage(); await lp.goto(BASE + '/login', { waitUntil: 'domcontentloaded' }); await lp.evaluate(() => localStorage.setItem('ros.locale', 'en')); await lp.close();
  for (const [p, n] of [['/', 'en_home'], ['/products', 'en_products'], ['/products/new', 'en_product_new'], ['/modules', 'en_modules'], ['/whatsapp', 'en_whatsapp'], ['/whatsapp/messages', 'en_wa_messages']]) await shot(en, p, 1440, n);
  await shot(en, '/products', 390, 'en_products');
  await en.close();
  const pc2 = await browser.createBrowserContext();
  await login(pc2, '/platform/login', async (pg) => { await pg.type('input[type=email]', process.env.QA_EMAIL); await pg.type('input[type=password]', process.env.QA_PASSWORD); });
  await shot(pc2, '/platform/global-catalog', 1440, 'p_global_catalog_after');
  await pc2.close();
  await browser.close();
  require('fs').writeFileSync(`${OUT}/errors.txt`, errors.join('\n') || 'no console errors');
  console.log('done;', errors.length, 'problems');
})().catch((e) => { console.error(e.message); process.exit(1); });
