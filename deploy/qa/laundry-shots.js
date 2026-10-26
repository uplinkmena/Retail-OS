// Visual QA for the laundry (M24) against a THROWAWAY instance (never live): seeds one laundry through the real
// API — its price list, a subscription, tickets in every state, pieces on the work floor, a home pickup asked for
// from the app — then captures every staff screen, the paper and the customer's app.
// docker run --rm --network retail-qa -e BASE=http://retail-cand:3000 -e QA_EMAIL=… -e QA_PASSWORD=… -e QA_JWT=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/laundry-shots.js
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'nadafa';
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
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'LAUNDRY', name: 'مغسلة النضافة', slug: SLUG, phone: '01000000000', branch: { name: 'فرع مدينة نصر', city: 'القاهرة', address: 'عباس العقاد', phone: '0222220000' }, owner: { name: 'أ. سامح فؤاد', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const setup = await api(o, 'GET', '/api/v1/laundry/setup');
  const I = (n) => setup.items.find((x) => x.name === n).id;
  const me = await api(o, 'GET', '/api/v1/me');
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'L1', name: 'خزنة الاستقبال' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
  const cust = async (name, phone) => (await api(o, 'POST', '/api/v1/customers', { name, phone })).id;
  const A = await cust('أحمد سمير', '01011112222'); const B = await cust('نهى حسن', '01022223333'); const C = await cust('شركة الأمل للمقاولات', '01033334444'); const D = await cust('منى عبد الرحمن', '01044445555');
  const plan = await api(o, 'POST', '/api/v1/laundry/plans', { name: 'اشتراك 30 قطعة', pieces: 30, price: 600, days: 30 });
  await api(o, 'POST', '/api/v1/laundry/plans', { name: 'اشتراك العائلة 60 قطعة', pieces: 60, price: 1100, days: 30 });
  await api(o, 'POST', '/api/v1/laundry/subs', { customer_id: D, plan_id: plan.id, register_id: reg.id, payments: [{ method: 'cash', amount: 600 }] });
  const tk = (b) => api(o, 'POST', '/api/v1/laundry/orders', b);
  const t1 = await tk({ customer_id: A, customer_label: 'أحمد سمير', phone: '01011112222', rack: '12', pay: { method: 'cash', amount: 100 }, pieces: [
    { item_id: I('قميص'), service: 'wash_iron', color: 'أبيض', defects: ['بقعة'] }, { item_id: I('قميص'), service: 'wash_iron', color: 'أزرق' }, { item_id: I('قميص'), service: 'wash_iron', color: 'كحلي' },
    { item_id: I('بنطلون'), service: 'iron', color: 'رمادي' }, { item_id: I('بنطلون'), service: 'iron', color: 'أسود' }, { item_id: I('بدلة'), service: 'dry', color: 'كحلي', defects: ['زرار ناقص'] }] });
  const t2 = await tk({ customer_id: B, customer_label: 'نهى حسن', phone: '01022223333', express: true, rack: '3', pieces: [{ item_id: I('فستان سواريه'), service: 'dry', color: 'أحمر' }, { item_id: I('عباية'), service: 'wash_iron', color: 'أسود' }] });
  const t3 = await tk({ customer_id: C, customer_label: 'شركة الأمل للمقاولات', phone: '01033334444', due_at: new Date(Date.now() - 3 * 3600000).toISOString(), pieces: [
    { item_id: I('سجادة'), service: 'wash', qty: 6 }, { item_id: I('بطانية'), service: 'wash' }, { item_id: I('ستارة'), service: 'wash_iron' }, { item_id: I('ستارة'), service: 'wash_iron' }] });
  const t4 = await tk({ customer_id: D, customer_label: 'منى عبد الرحمن', phone: '01044445555', pieces: Array.from({ length: 5 }, (_, i) => ({ item_id: I(i < 3 ? 'قميص' : 'تيشيرت'), service: 'wash_iron' })) });
  const t5 = await tk({ customer_id: A, customer_label: 'أحمد سمير', phone: '01011112222', pieces: [{ item_id: I('جاكيت'), service: 'dry' }] });
  // the work floor
  const tags = async (id) => (await api(o, 'GET', `/api/v1/laundry/orders/${id}`)).pieces.map((x) => x.tag);
  const t1tags = await tags(t1.id);
  await api(o, 'POST', '/api/v1/laundry/pieces/move', { tags: t1tags.slice(0, 3) });
  await api(o, 'POST', '/api/v1/laundry/pieces/move', { tags: t1tags.slice(3, 5) });
  await api(o, 'POST', '/api/v1/laundry/pieces/move', { tags: (await tags(t3.id)).slice(0, 2) });
  await api(o, 'POST', `/api/v1/laundry/orders/${t2.id}/ready`, {});
  await api(o, 'POST', `/api/v1/laundry/orders/${t5.id}/ready`, {});
  const v5 = await api(o, 'GET', `/api/v1/laundry/orders/${t5.id}`);
  await api(o, 'POST', `/api/v1/laundry/orders/${t5.id}/deliver`, { register_id: reg.id, rest: [{ method: 'cash', amount: v5.order.left }] });
  // a pickup asked for from the app
  const fam = { c: `ros_shop=${shopperCookie(B, me.tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${SLUG}/laundry/pickup`, { address: 'مدينة نصر — 14 شارع مكرم عبيد، الدور الرابع', pickup_at: new Date(Date.now() + 26 * 3600000).toISOString(), notes: 'بطاطين وسجاد' });
  return { o, t1, t2, t3, t4, B, D, tenant: me.tenant };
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
    if (ctx.__cookie) await page.setCookie(ctx.__cookie);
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
  await shot(st, '/', 1440, 'l01_home');
  await shot(st, '/laundry/new', 1440, 'l02_counter', async (p) => {
    await p.type('.lc-grid input[placeholder*="دوّر"]', '010222');
    await new Promise((r) => setTimeout(r, 900)); await clickText(p, '.bk-hits button', 'نهى');
    await new Promise((r) => setTimeout(r, 400));
    for (const n of ['قميص', 'قميص', 'بنطلون']) await clickText(p, '.lc-tile', n);
    await clickText(p, '.bk-chip', 'دراي كلين'); await clickText(p, '.lc-tile', 'بدلة');
    const chips = await p.$$('.lc-piece .lc-chip'); if (chips[0]) await chips[0].click();
    await p.evaluate(() => { const bad = [...document.querySelectorAll('.lc-piece:first-child .lc-chip.bad')][0]; bad?.click(); });
  });
  await shot(st, `/laundry/${s.t1.id}`, 1440, 'l03_ticket_in_work', null, true);
  await shot(st, `/laundry/${s.t2.id}`, 1440, 'l04_ticket_ready_deliver', async (p) => { await clickText(p, 'button', 'تسليم'); });
  await shot(st, '/laundry/work', 1440, 'l05_work');
  await shot(st, '/laundry', 1440, 'l06_tickets');
  await shot(st, `/laundry/${s.t1.id}/print`, 1440, 'l07_print', null, true);
  await shot(st, '/laundry/setup', 1440, 'l08_prices', null, true);
  await shot(st, '/laundry/setup?tab=plans', 1440, 'l09_plans');
  await shot(st, '/laundry/setup?tab=rules', 1440, 'l10_rules', null, true);
  await shot(st, `/laundry/${s.t4.id}`, 1440, 'l11_ticket_subscription');
  await shot(st, '/', 390, 'l12_home_phone', null, true);
  await shot(st, '/laundry/new', 390, 'l13_counter_phone', async (p) => { await clickText(p, '.lc-tile', 'قميص'); await clickText(p, '.lc-tile', 'بنطلون'); }, true);
  await shot(st, '/laundry/work', 390, 'l14_work_phone', null, true);
  await st.close();
  const en = await staff(true);
  await shot(en, '/', 1440, 'l15_en_home');
  await shot(en, '/laundry/new', 1440, 'l16_en_counter', async (p) => { await clickText(p, '.lc-tile', 'قميص'); });
  await en.close();
  const pub = await browser.createBrowserContext();
  await shot(pub, `/s/${SLUG}`, 390, 'l17_app_prices', null, true);
  await shot(pub, `/s/${SLUG}/laundry?tab=pickup`, 390, 'l18_app_pickup');
  await pub.close();
  const fam = await browser.createBrowserContext(); fam.__cookie = shopperCookie(s.D, s.tenant.id);
  await shot(fam, `/s/${SLUG}/laundry?tab=mine`, 390, 'l19_app_mine', null, true);
  await fam.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
