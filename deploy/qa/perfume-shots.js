// Visual QA for the perfume shop (M26) against a THROWAWAY instance (never live): seeds one perfume shop through the
// real API — scents with their oils, alcohol, fixative and bottles in stock, three regulars, a morning of mixes sold
// and two requests from the app — then captures the staff screens and the customer's app.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'attar-elnour';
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

async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`);
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'PERFUMES', name: 'عطارة النور للبرفانات', slug: SLUG, phone: '01000000000', branch: { name: 'فرع الحسين', city: 'القاهرة', address: 'خان الخليلي', phone: '0222220000' }, owner: { name: 'أ. ياسر النجار', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const me = await api(o, 'GET', '/api/v1/me');
  const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0].id;
  let s = await api(o, 'GET', '/api/v1/perfume/setup');
  const SC = {};
  for (const [name, insp, family, gender, prem, cost, popular, stock] of [
    ['سوفاج', 'Dior Sauvage', 'فريش', 'men', 10, 2.2, true, 900], ['بلو شانيل', 'Bleu de Chanel', 'خشبي', 'men', 10, 2.4, true, 650],
    ['عود ملكي', 'Oud Royal', 'عودي', 'unisex', 40, 6, true, 220], ['جود جيرل', 'Good Girl', 'حلو', 'women', 0, 1.8, true, 480],
    ['لا في إي بيل', 'La Vie Est Belle', 'حلو', 'women', 0, 1.9, false, 60], ['مسك الطهارة', 'White Musk', 'فواح', 'unisex', 0, 0.9, false, 1500],
    ['أكوا دي جيو', 'Acqua di Giò', 'فريش', 'men', 0, 1.7, false, 25], ['عنبر وفانيليا', '', 'شرقي', 'unisex', 15, 2.6, false, 300],
    ['ورد طائفي', 'Taif Rose', 'زهري', 'women', 25, 4, false, 140], ['كريد أفينتوس', 'Creed Aventus', 'خشبي', 'men', 30, 3.5, true, 80],
  ]) SC[name] = await api(o, 'POST', '/api/v1/perfume/scents', { name, inspired_by: insp || null, family, gender, premium_pct: prem, oil_cost_per_ml: cost, popular, online: true, notes: name === 'سوفاج' ? 'فريش حار، بيثبت طول اليوم' : null }).then((x) => ({ ...x, stock }));
  s = await api(o, 'GET', '/api/v1/perfume/setup');
  const bottles = { 15: 40, 30: 60, 50: 45, 100: 2 }, bcost = { 15: 4, 30: 6, 50: 8, 100: 14 };
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'فاتورة زيوت وإزايز', lines: [
    ...Object.values(SC).map((x) => ({ variant_id: x.oil_variant_id, qty: x.stock, unit_cost: s.scents.find((y) => y.id === x.id).oil_cost })),
    { variant_id: s.settings.alcohol_variant_id, qty: 20000, unit_cost: 0.12 }, { variant_id: s.settings.fixative_variant_id, qty: 1000, unit_cost: 1 },
    ...s.sizes.map((z) => ({ variant_id: z.bottle_variant_id, qty: bottles[z.ml] || 10, unit_cost: bcost[z.ml] || 6 })),
  ] });
  const cust = async (name, phone) => (await api(o, 'POST', '/api/v1/customers', { name, phone })).id;
  const A = await cust('كريم سمير', '01011112222'), B = await cust('ريهام عادل', '01022223333'), C = await cust('مصطفى الشاذلي', '01033334444');
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'P1', name: 'خزنة المحل' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
  const Z = (ml) => s.sizes.find((z) => z.ml === ml).id, L = (n) => s.levels.find((l) => l.name === n).id;
  const sell = async (customer_id, customer_label, items, method = 'cash') => {
    const q = await api(o, 'POST', '/api/v1/perfume/quote', { items });
    return api(o, 'POST', '/api/v1/perfume/sell', { register_id: reg.id, customer_id, customer_label, items, payments: [{ method, amount: q.total }] });
  };
  await sell(A, 'كريم سمير', [{ scent_id: SC['سوفاج'].id, size_id: Z(50), level_id: L('مركّز') }, { scent_id: SC['عود ملكي'].id, size_id: Z(30), level_id: L('إكسترا') }]);
  await sell(A, 'كريم سمير', [{ scent_id: SC['سوفاج'].id, size_id: Z(50), level_id: L('مركّز'), refill: true }], 'card');
  await sell(B, 'ريهام عادل', [{ scent_id: SC['جود جيرل'].id, size_id: Z(50), level_id: L('مركّز') }, { scent_id: SC['مسك الطهارة'].id, size_id: Z(15), level_id: L('عادي') }]);
  await sell(null, null, [{ scent_id: SC['بلو شانيل'].id, size_id: Z(100), level_id: L('عادي') }]);
  await sell(C, 'مصطفى الشاذلي', [{ scent_id: SC['كريد أفينتوس'].id, size_id: Z(50), level_id: L('إكسترا') }], 'wallet');
  // two asked for from the app
  const fb = { c: `ros_shop=${shopperCookie(B, me.tenant.id).value}` };
  await api(fb, 'POST', `/api/v1/shop/${SLUG}/perfumes/request`, { scent_id: SC['ورد طائفي'].id, size_id: Z(30), level_id: L('مركّز'), notes: 'هعدّي بعد المغرب' });
  const fc = { c: `ros_shop=${shopperCookie(C, me.tenant.id).value}` };
  await api(fc, 'POST', `/api/v1/shop/${SLUG}/perfumes/request`, { scent_id: SC['عنبر وفانيليا'].id, size_id: Z(50), level_id: L('إكسترا'), refill: true });
  return { o, A, B, tenant: me.tenant };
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
  const mix = async (p) => {
    await p.type('.panel input[type=search], .panel input', '010111'); await wait(900); await clickText(p, '.bk-hits button', 'كريم');
    await wait(900); await clickText(p, '.pc-scent', 'بلو شانيل'); await clickText(p, '.bk-pick', '50'); await clickText(p, '.bk-pick', 'إكسترا');
    await wait(700); await clickText(p, 'button', 'ضيف للفاتورة').catch(() => clickText(p, 'button', 'Add to the bill')); await wait(900); await clickText(p, '.pc-again', 'سوفاج');
  };
  const st = await staff();
  await shot(st, '/', 1440, 'p01_home', null, true);
  await shot(st, '/perfume', 1440, 'p02_counter', null, true);
  await shot(st, '/perfume', 1440, 'p03_counter_mixing', mix, true);
  await shot(st, '/perfume/setup', 1440, 'p04_scents', null, true);
  await shot(st, '/perfume/setup', 1440, 'p05_scent_edit', async (p) => { await clickText(p, 'td, tr', 'سوفاج'); });
  await shot(st, '/perfume/setup?tab=prices', 1440, 'p06_prices', null, true);
  await shot(st, '/perfume/setup?tab=rules', 1440, 'p07_rules');
  await shot(st, '/', 390, 'p08_home_phone', null, true);
  await shot(st, '/perfume', 390, 'p09_counter_phone', mix, true);
  await st.close();
  const en = await staff(true);
  await shot(en, '/perfume', 1440, 'p10_en_counter', mix);
  await en.close();
  const pub = await browser.createBrowserContext();
  await shot(pub, `/s/${SLUG}`, 390, 'p11_app_front');
  await shot(pub, `/s/${SLUG}/perfumes`, 390, 'p12_app_scents', null, true);
  await shot(pub, `/s/${SLUG}/perfumes`, 390, 'p13_app_pick', async (p) => { await clickText(p, '.sp-card', 'سوفاج'); });
  await pub.close();
  const fam = await browser.createBrowserContext(); fam.__cookie = shopperCookie(s.A, s.tenant.id);
  await shot(fam, `/s/${SLUG}/perfumes?tab=mine`, 390, 'p14_app_mine');
  await fam.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
