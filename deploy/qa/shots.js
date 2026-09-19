// Visual QA (M1 + M2) against a THROWAWAY instance: seeds three stores (one per look) through the API, then screenshots
// the platform console and each store's back office at desktop and phone widths, collecting console errors and overflow.
// docker run --rm --network retail-qa -e BASE=http://retail-qa:3000 -e QA_EMAIL=… -e QA_PASSWORD=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/shots.js
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-qa:3000';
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
    { template: 'SUPERMARKET', name: 'ماركت الياسمين', slug: 'yasmin-market', look: 'wardiya', city: 'القاهرة' },
    { template: 'FASHION', name: 'بيت الموضة', slug: 'fashion-house', look: 'raff', city: 'الإسكندرية' },
    { template: 'ROASTERY', name: 'محمصة البركة', slug: 'baraka-roastery', look: 'souq', city: 'المنصورة' },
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
    let n = 0;
    for (const [name, price, color] of CATALOG[s.slug]) {
      n++;
      const code = gtin('622' + String(s.slug.length).padStart(2, '0') + String(n).padStart(7, '0'));
      const p = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: meta.categories[n % meta.categories.length].id, variants: [{ price, cost: Math.round(price * 0.78 * 100) / 100, barcodes: [code] }] });
      if (color) {
        const r = await fetch(`${BASE}/api/v1/products/${p.id}/images`, { method: 'POST', headers: { 'Content-Type': 'image/png', Origin: BASE, Cookie: o.c }, body: png(color, [255, 255, 255]) });
        if (!r.ok) throw new Error('image upload ' + r.status);
      }
    }
  }
  return stores;
}
/** Latest cookie for a store owner (used to prime the label print page). */
async function ownerJar(slug) { const o = {}; await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); return o; }

(async () => {
  const stores = await seed();
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, dark) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 200)}`); });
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
    const pages = [['/', 'home'], ['/products', 'products'], ['/products/new', 'product_new'], ['/catalog', 'catalog'], ['/labels', 'labels'], ['/settings/catalog', 'settings_catalog'], ['/staff', 'staff'], ['/modules', 'modules'], ['/settings/branding', 'branding']];
    for (const [p, n] of pages) await shot(ctx, p, 1440, `${s.look}_${n}`);
    for (const [p, n] of [['/', 'home'], ['/products', 'products']]) await shot(ctx, p, 390, `${s.look}_${n}`);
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
  for (const [p, n] of [['/', 'en_home'], ['/products', 'en_products'], ['/products/new', 'en_product_new'], ['/modules', 'en_modules']]) await shot(en, p, 1440, n);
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
