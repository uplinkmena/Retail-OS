// Visual QA for the bakery (M25) against a THROWAWAY instance (never live): seeds one bakery through the real API —
// its bread, three cafés and grocers on daily supply over two routes, yesterday's sheets delivered (so returns
// can be taken) and today's — then captures the bakery's screens.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'forn-elkheir';
const errors = [], notes = [];

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
const cairo = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
const every = (n) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), n]));

async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`);
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'BAKERY', name: 'مخبز الخير', slug: SLUG, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع مصطفى النحاس', phone: '0222220000' }, owner: { name: 'الحاج محمود عطية', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = meta.units.find((u) => u.code === 'piece').id;
  const cat = (n) => (meta.categories.find((c) => c.name === n) || meta.categories[0]).id;
  const P = {};
  for (const [name, price, c] of [['عيش بلدي', 1.5, 'عيش'], ['عيش فينو', 2.5, 'فينو وتوست'], ['عيش شامي', 3, 'عيش'], ['توست أبيض', 25, 'فينو وتوست'], ['كرواسون', 15, 'معجنات'], ['بيتي فور (علبة)', 90, 'كحك وبسكويت']]) {
    const x = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: cat(c), track_inventory: false, variants: [{ price, cost: Math.round(price * 0.55 * 100) / 100 }] });
    P[name] = (x.variants || x.product?.variants || [])[0]?.id || (await api(o, 'GET', `/api/v1/products/${x.id || x.product.id}`)).variants[0].id;
  }
  const me = await api(o, 'GET', '/api/v1/me');
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'B1', name: 'خزنة المخبز' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
  const acc = async (body, lines) => { const a = await api(o, 'POST', '/api/v1/supply/accounts', body); await api(o, 'PUT', `/api/v1/supply/accounts/${a.id}/lines`, { lines }); return a; };
  const nile = await acc({ name: 'كافيه النيل', phone: '01011112222', route: 'خط المعادي', deliver_at: '07:00', discount_pct: 10, credit_limit: 20000, takes_returns: true, address: 'كورنيش المعادي' },
    [{ variant_id: P['عيش فينو'], qty: { ...every(120), 5: 200 } }, { variant_id: P['كرواسون'], qty: every(30) }, { variant_id: P['توست أبيض'], qty: every(6), price: 22 }]);
  await acc({ name: 'مطعم أبو شقرة', phone: '01022223333', route: 'خط المعادي', deliver_at: '08:30', discount_pct: 5, credit_limit: 15000, takes_returns: false, address: 'شارع 9' },
    [{ variant_id: P['عيش شامي'], qty: every(250) }, { variant_id: P['عيش بلدي'], qty: every(300) }]);
  await acc({ name: 'سوبر ماركت الأمل', phone: '01033334444', route: 'خط مدينة نصر', deliver_at: '07:30', discount_pct: 12, credit_limit: 10000, takes_returns: true, address: 'عباس العقاد' },
    [{ variant_id: P['عيش فينو'], qty: every(80) }, { variant_id: P['توست أبيض'], qty: every(10) }, { variant_id: P['بيتي فور (علبة)'], qty: { ...every(0), 4: 5, 5: 5 } }]);
  // yesterday: all delivered, so the returns box has something
  const y = await api(o, 'GET', `/api/v1/supply/day?day=${cairo(-1)}`);
  for (const r of y.runs) await api(o, 'POST', `/api/v1/supply/runs/${r.id}/deliver`, { register_id: reg.id });
  // today: one out already, one changed
  const t = await api(o, 'GET', `/api/v1/supply/day?day=${cairo(0)}`);
  const abu = t.runs.find((r) => r.customer === 'مطعم أبو شقرة');
  await api(o, 'POST', `/api/v1/supply/runs/${abu.id}/deliver`, { register_id: reg.id });
  return { o, nile, reg };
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
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2600));
    return page;
  }
  async function shot(ctx, path, w, name, act, full = false) {
    const page = await open(ctx, path, w);
    if (act) { try { await act(page); } catch (e) { errors.push(`action ${name}: ${e.message}`); } await new Promise((r) => setTimeout(r, 1200)); }
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full });
    await page.close();
  }
  const clickText = async (page, sel, text) => {
    const ok = await page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text) && !e.disabled); if (el) { el.click(); return true; } return false; }, sel, text);
    if (!ok) throw new Error(`no ${sel} with «${text}»`);
  };
  async function staff(en = false) {
    const ctx = await browser.createBrowserContext(); ctx.__en = en;
    const lp = await open(ctx, `/login?store=${SLUG}`, 1440);
    await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
    await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await new Promise((r) => setTimeout(r, 1500));
    notes.push('menu: ' + (await lp.evaluate(() => [...document.querySelectorAll('.side a, nav a')].map((a) => a.textContent.trim()).filter(Boolean).join(' | '))));
    await lp.close();
    return ctx;
  }
  const st = await staff();
  await shot(st, '/', 1440, 'b01_home');
  await shot(st, '/supply', 1440, 'b02_supply_day', null, true);
  await shot(st, '/supply', 1440, 'b03_supply_edit', async (p) => { await clickText(p, 'button', 'عدّل الكميات'); });
  await shot(st, '/supply', 1440, 'b04_supply_returns', async (p) => { await clickText(p, 'button', 'سجّل المرتجع'); await new Promise((r) => setTimeout(r, 300)); const ins = await p.$$('.ui-modal input'); if (ins[0]) await ins[0].type('12'); if (ins[1]) await ins[1].type('4'); });
  await shot(st, '/supply/accounts', 1440, 'b05_accounts');
  await shot(st, '/supply/accounts', 1440, 'b06_standing', async (p) => { await clickText(p, 'button', 'الكميات'); });
  await shot(st, '/supply/accounts', 1440, 'b07_statement', async (p) => { await clickText(p, 'button', 'كشف الحساب'); });
  await shot(st, `/supply/print?day=${cairo(0)}`, 1440, 'b08_print', null, true);
  await shot(st, '/production', 1440, 'b09_bake_plan', null, true);
  await shot(st, '/', 390, 'b10_home_phone', null, true);
  await shot(st, '/supply', 390, 'b11_supply_phone', null, true);
  await st.close();
  const en = await staff(true);
  await shot(en, '/supply', 1440, 'b12_en_supply');
  await en.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
