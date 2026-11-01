// A short visual check of the shared pieces the polish pass touched (touch sizes, the segmented toggle, the devices page,
// the login page, the till on a phone) against a THROWAWAY instance: one pro-look store with a few products.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'polish-market';
const errors = [], notes = [];
async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
function gtin(body12) { let s = 0; for (let i = 0; i < 12; i++) s += Number(body12[11 - i]) * (i % 2 === 0 ? 3 : 1); return body12 + ((10 - (s % 10)) % 10); }
(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'SUPERMARKET', name: 'ماركت الصقل', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'أ. صقل', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  await api(o, 'PUT', '/api/v1/modules/services', { enabled: true }).catch(() => undefined);
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = meta.units.find((u) => u.code === 'piece').id;
  let n = 0;
  for (const [name, price] of [['زيت عباد الشمس 800 مل', 89], ['أرز مصري فاخر 1 كجم', 38], ['سكر أبيض 1 كجم', 36.5], ['شاي ناعم 250 جم', 65], ['مكرونة 400 جم', 14], ['لبن كامل الدسم', 32]]) {
    n++; await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: meta.categories[n % meta.categories.length].id, variants: [{ price, cost: Math.round(price * 0.78 * 100) / 100, barcodes: [gtin('622' + String(n).padStart(9, '0'))] }] });
  }
  const me = await api(o, 'GET', '/api/v1/me');
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'K1', name: 'الخزنة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function open(ctx, path, w, dark) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 240)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900 });
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await wait(2600);
    return page;
  }
  async function shot(ctx, path, w, name, dark, full = true) {
    const page = await open(ctx, path, w, dark);
    const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 4);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const small = await page.evaluate((phone) => [...document.querySelectorAll('a[href], button, select, textarea, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), label:has(input[type=checkbox])')].filter((e) => {
      if (e.closest('[aria-hidden="true"]') || e.offsetParent === null || e.closest('svg') || e.closest('.sr-only') || (e.tagName === 'A' && getComputedStyle(e).display === 'inline')) return false;
      const r = e.getBoundingClientRect(); return r.width > 0 && Math.min(r.width, r.height) < (phone ? 44 : 24);
    }).map((e) => `${e.tagName.toLowerCase()}.${(e.className || '').toString().split(' ')[0]}:${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`), w < 500);
    if (small.length) notes.push(`small ${name}@${w}: ${small.length} ${[...new Set(small)].slice(0, 5).join(' | ')}`);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full && tall });
    await page.close();
  }
  const ctx = await browser.createBrowserContext();
  await shot(ctx, `/login?store=${SLUG}`, 390, 'a_login');
  const lp = await open(ctx, `/login?store=${SLUG}`, 1440);
  await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
  await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500); await lp.close();
  await shot(ctx, '/', 1440, 'b_home');
  await shot(ctx, '/', 390, 'b_home_phone');
  await shot(ctx, '/products', 1440, 'c_products');
  await shot(ctx, '/products', 390, 'c_products_phone');
  await shot(ctx, '/products/new', 1440, 'd_product_new');
  await shot(ctx, '/products/new', 390, 'd_product_new_phone');
  await shot(ctx, '/devices', 1440, 'e_devices');
  await shot(ctx, '/devices', 1440, 'e_devices_dark', true);
  await shot(ctx, '/devices', 390, 'e_devices_phone');
  await shot(ctx, '/settings', 390, 'f_settings_phone');
  await shot(ctx, '/pos', 390, 'g_pos_phone');
  await shot(ctx, '/pos', 1440, 'g_pos');
  await shot(ctx, '/staff', 390, 'h_staff_phone');
  await shot(ctx, `/s/${SLUG}`, 390, 'i_shop_phone');
  await shot(ctx, `/s/${SLUG}/cart`, 390, 'i_cart_phone');
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
