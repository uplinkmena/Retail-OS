// Visual QA for M1 against a THROWAWAY instance: seeds three stores (one per look) through the API, then screenshots
// the platform console and each store's back office at desktop and phone widths, collecting console errors and overflow.
// docker run --rm --network retail-qa -e BASE=http://retail-qa:3000 -e QA_EMAIL=… -e QA_PASSWORD=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/shots.js
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-qa:3000';
const OUT = process.env.OUT || '/out';
const errors = [];
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';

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
  }
  return stores;
}

(async () => {
  const stores = await seed();
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, dark) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_NAME_NOT_RESOLVED|net::ERR/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 200)}`); });
    if (dark !== undefined) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900, deviceScaleFactor: 1 });
    await page.goto(BASE + path, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => undefined);
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 900));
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
  for (const [p, n] of [['/platform', 'p_overview'], ['/platform/stores', 'p_stores'], ['/platform/stores/new', 'p_new'], ['/platform/catalog', 'p_catalog'], ['/platform/audit', 'p_audit']]) { await shot(pc, p, 1440, n); }
  await shot(pc, '/platform/stores/new', 390, 'p_new');
  await pc.close();

  // each store in its own look
  for (const s of stores) {
    const ctx = await browser.createBrowserContext();
    await shot(ctx, `/login?store=${s.slug}`, 390, `${s.look}_login`);
    await login(ctx, `/login?store=${s.slug}`, async (pg) => { await pg.type('input[autocomplete=username]', 'owner'); await pg.type('input[type=password]', PW2); });
    const pages = [['/', 'home'], ['/staff', 'staff'], ['/roles', 'roles'], ['/branches', 'branches'], ['/modules', 'modules'], ['/settings/branding', 'branding'], ['/audit', 'audit'], ['/account', 'account']];
    for (const [p, n] of pages) await shot(ctx, p, 1440, `${s.look}_${n}`);
    for (const [p, n] of [['/', 'home'], ['/staff', 'staff'], ['/modules', 'modules']]) await shot(ctx, p, 390, `${s.look}_${n}`);
    await shot(ctx, '/staff?new=1', 1440, `${s.look}_staff_new`);
    await ctx.close();
  }
  await browser.close();
  require('fs').writeFileSync(`${OUT}/errors.txt`, errors.join('\n') || 'no console errors');
  console.log('done;', errors.length, 'problems');
})().catch((e) => { console.error(e.message); process.exit(1); });
