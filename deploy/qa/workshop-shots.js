// Visual QA for the workshop (M32) against a THROWAWAY instance (never live): seeds one aluminium + carpentry
// workshop through the real API — the trades picked (items and stages seeded), a visit today, a quote waiting for
// its deposit, a job in its second stage, one ready with a fitting date, one handed over, a request from the app,
// craftsmen owed — then captures the staff screens (light, dark, English, phone) and the customer's app.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'warshet-elnour';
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
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'WORKSHOP', name: 'ورشة النور للألوميتال', slug: SLUG, phone: '01000000000', branch: { name: 'الورشة', city: 'الجيزة', address: 'فيصل، شارع العشرين', phone: '0233330000' }, owner: { name: 'أ. نور الدين', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const me = await api(o, 'GET', '/api/v1/me');
  const setup = await api(o, 'PUT', '/api/v1/jobs/settings', { trades: ['aluminium', 'carpentry'], deposit_pct: 50, warranty_text: 'ضمان سنة على التركيب والإكسسوارات' });
  const T = (name) => setup.items.find((i) => i.name === name);
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'K1', name: 'خزنة الورشة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 2000 });
  const inH = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const day = (d) => cairo(d);
  // a visit this afternoon, and an enquiry with no date yet
  await api(o, 'POST', '/api/v1/jobs', { customer_label: 'هاني فاروق', phone: '01022223333', address: 'الهرم، شارع الملكة، عمارة 12', trade: 'aluminium', request_text: 'شبابيك الشقة كلها — 5 شبابيك وباب بلكونة', visit_at: inH(3) });
  await api(o, 'POST', '/api/v1/jobs', { customer_label: 'سارة نبيل', phone: '01033334444', address: 'المهندسين', trade: 'carpentry', request_text: 'مطبخ 4 متر وغرفة نوم أطفال' });
  // a quote waiting for its deposit
  const quoted = await api(o, 'POST', '/api/v1/jobs', { customer_label: 'أحمد محمود', phone: '01011112222', address: 'المعادي، شارع 9، الدور التاني', title: 'شبابيك الدور التاني', trade: 'aluminium', due_on: day(14), request_text: 'عايز 3 شبابيك سحاب وباب للبلكونة بزجاج مزدوج',
    lines: [{ item_type_id: T('شباك سحاب').id, width_cm: 150, height_cm: 120, qty: 3, options: { color: 'أبيض', glass: 'مزدوج' }, divisions: 2, notes: 'غرف النوم' }, { item_type_id: T('باب ألوميتال').id, width_cm: 90, height_cm: 220, qty: 1, options: { color: 'أبيض', glass: 'مزدوج' }, divisions: 1 }, { item_type_id: T('سلك / ناموسية').id, width_cm: 150, height_cm: 120, qty: 3, options: { color: 'أبيض' } }] });
  // one in its second stage, with a craftsman and a note
  const work = await api(o, 'POST', '/api/v1/jobs', { customer_label: 'الحاج رمضان', phone: '01044445555', address: 'فيصل، كعبيش', title: 'واجهة المحل', trade: 'aluminium', due_on: day(-2),
    lines: [{ item_type_id: T('واجهة / تقفيل').id, width_cm: 420, height_cm: 300, qty: 1, options: { color: 'أسود إلكتروستاتيك', glass: 'سيكوريت' }, divisions: 3, fixed_part: true }, { item_type_id: T('باب ألوميتال').id, width_cm: 100, height_cm: 220, qty: 1, options: { color: 'أسود إلكتروستاتيك', glass: 'سيكوريت' } }] });
  await api(o, 'POST', `/api/v1/jobs/${work.job.id}/pay`, { amount: work.job.deposit_required, method: 'cash' });
  await api(o, 'POST', `/api/v1/jobs/${work.job.id}/stage`, { to: 'next', note: 'القطاعات اتقصت كلها' });
  await api(o, 'POST', `/api/v1/jobs/${work.job.id}/workers`, { name: 'عم سيد', role: 'قص وتجميع', wage: 1200 });
  await api(o, 'POST', `/api/v1/jobs/${work.job.id}/workers`, { name: 'حسن', role: 'تركيب', wage: 800 });
  // one ready with a fitting date
  const ready = await api(o, 'POST', '/api/v1/jobs', { customer_label: 'منى عادل', phone: '01055556666', address: 'الدقي، شارع التحرير', title: 'كابينة الشاور', trade: 'aluminium', due_on: day(1),
    lines: [{ item_type_id: T('كابينة شاور').id, width_cm: 120, height_cm: 200, qty: 1, options: { glass: 'سيكوريت' }, divisions: 2 }] });
  await api(o, 'POST', `/api/v1/jobs/${ready.job.id}/pay`, { amount: ready.job.deposit_required, method: 'transfer', reference: 'INSTA-8812' });
  for (let i = 0; i < 3; i++) await api(o, 'POST', `/api/v1/jobs/${ready.job.id}/stage`, { to: 'next' });
  await api(o, 'POST', `/api/v1/jobs/${ready.job.id}/install`, { install_at: inH(26) });
  await api(o, 'POST', `/api/v1/jobs/${ready.job.id}/workers`, { name: 'عم سيد', role: 'تجميع', wage: 400 });
  // one handed over last week
  const done = await api(o, 'POST', '/api/v1/jobs', { customer_label: 'كريم سامي', phone: '01066667777', title: 'دولاب غرفة النوم', trade: 'carpentry', lines: [{ item_type_id: T('دولاب').id, width_cm: 240, height_cm: 220, qty: 1, options: { wood: 'MDF' }, divisions: 4 }] });
  await api(o, 'POST', `/api/v1/jobs/${done.job.id}/pay`, { amount: done.job.deposit_required, method: 'cash' });
  for (let i = 0; i < 3; i++) await api(o, 'POST', `/api/v1/jobs/${done.job.id}/stage`, { to: 'next' });
  await api(o, 'POST', `/api/v1/jobs/${done.job.id}/handover`, { register_id: reg.id, payments: [{ method: 'cash', amount: done.job.total - done.job.deposit_required }] });
  // a request from the app
  const driver = (await api(o, 'POST', '/api/v1/customers', { name: 'يوسف أحمد', phone: '01077778888' })).id;
  const fam = { c: `ros_shop=${shopperCookie(driver, me.tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${SLUG}/jobs/request`, { trade: 'aluminium', item_type_id: T('شباك قلاب').id, text: 'شباك قلاب للمطبخ تقريبًا 100 × 80 بسلك', address: 'إمبابة، شارع الوحدة' });
  return { o, quoted: quoted.job, work: work.job, ready: ready.job, done: done.job, driver, tenant: me.tenant };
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
  await shot(st, '/', 1440, 'w01_home', null, true);
  await shot(st, '/jobs', 1440, 'w02_board', null, true);
  const measure = async (p) => {
    await clickText(p, 'button', 'ضيف بند'); await wait(400);
    const ins = await p.$$('.jn-num input'); await ins[0].type('150'); await ins[1].type('120'); await ins[2].click({ clickCount: 3 }); await ins[2].type('3');
    await p.type('input[autocomplete="off"]', 'أحمد'); await wait(300);
    const sel = await p.$$('select.ui-control'); if (sel[1]) await sel[1].select('مزدوج'); await wait(900);
  };
  await shot(st, '/jobs/new', 1440, 'w03_measure', measure, true);
  await shot(st, `/jobs/${s.work.id}`, 1440, 'w04_job_working', null, true);
  await shot(st, `/jobs/${s.quoted.id}`, 1440, 'w05_job_quoted', null, true);
  await shot(st, `/jobs/${s.quoted.id}`, 1440, 'w06_pay_modal', async (p) => { await clickText(p, 'button', 'استلم العربون'); });
  await shot(st, `/jobs/${s.ready.id}`, 1440, 'w07_handover_modal', async (p) => { await clickText(p, 'button', 'اتسلّمت'); });
  await shot(st, '/jobs/setup', 1440, 'w08_setup', null, true);
  await shot(st, '/jobs/wages', 1440, 'w09_wages');
  await shot(st, `/jobs/${s.quoted.id}/quote`, 1440, 'w10_quote_print', null, true);
  await shot(st, '/jobs/new', 390, 'w11_measure_phone', measure, true);
  await shot(st, `/jobs/${s.work.id}`, 390, 'w12_job_phone', null, true);
  await shot(st, '/jobs', 390, 'w13_board_phone');
  await shot(st, '/', 1440, 'w14_home_dark', async (p) => {
    for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); }
  }, true);
  await st.close();
  const en = await staff(true);
  await shot(en, `/jobs/${s.work.id}`, 1440, 'w15_en_job');
  await shot(en, '/jobs', 1440, 'w16_en_board');
  await en.close();
  const pub = await browser.createBrowserContext();
  await shot(pub, `/s/${SLUG}`, 390, 'w17_app_front');
  await shot(pub, `/s/${SLUG}/jobs`, 390, 'w18_app_ask', null, true);
  await pub.close();
  const fam = await browser.createBrowserContext(); fam.__cookie = shopperCookie(s.driver, s.tenant.id);
  await shot(fam, `/s/${SLUG}/jobs?tab=mine`, 390, 'w19_app_mine', null, true);
  await fam.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
