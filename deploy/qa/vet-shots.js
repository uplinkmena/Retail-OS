// Visual QA for the vet clinic (M27) against a THROWAWAY instance (never live): seeds one clinic through the real
// API — owners and pets (one that bites), vaccines given here and elsewhere so some are due and one is late, a
// morning queue with a pet inside (fever, prescription, a bill), two waiting and one done, a pet boarding — then
// captures the staff screens (light, dark, English, phone), the paper, and the owner's app.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'clinic-elrahma';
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
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'VET_PETS', name: 'عيادة الرحمة البيطرية', slug: SLUG, phone: '01000000000', branch: { name: 'فرع مصر الجديدة', city: 'القاهرة', address: 'شارع الحجاز', phone: '0222220000' }, owner: { name: 'د. منى الشريف', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const me = await api(o, 'GET', '/api/v1/me');
  const setup = await api(o, 'GET', '/api/v1/vet/setup');
  const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0].id;
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = meta.units.find((u) => u.code === 'piece').id;
  const cat = (n) => (meta.categories.find((c) => c.name === n) || meta.categories[0]).id;
  const prod = async (name, price, c) => { const x = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: cat(c), variants: [{ price, cost: Math.round(price * 0.6) }] }); return (x.variants || x.product?.variants || [])[0]?.id || (await api(o, 'GET', `/api/v1/products/${x.id || x.product.id}`)).variants[0].id; };
  const synulox = await prod('سينولوكس 250 مجم', 180, 'تطعيمات وأدوية');
  const drops = await prod('قطرة عين توبرادكس', 65, 'تطعيمات وأدوية');
  const food = await prod('رويال كانين قطط 2 كجم', 1250, 'أكل قطط');
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'فاتورة مورد الأدوية', lines: [
    ...setup.vaccines.map((v, i) => ({ variant_id: v.variant_id, qty: [12, 20, 8, 2, 40, 15][i] || 10, unit_cost: v.cost || 100 })),
    { variant_id: synulox, qty: 30, unit_cost: 110 }, { variant_id: drops, qty: 18, unit_cost: 40 }, { variant_id: food, qty: 9, unit_cost: 950 },
  ] });
  const V = (n) => setup.vaccines.find((v) => v.name === n);
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'C1', name: 'خزنة الاستقبال' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
  const owner = async (name, phone, pet) => api(o, 'POST', '/api/v1/vet/owners', { name, phone, pet });
  const nor = await owner('نورهان سامي', '01011112222', { name: 'لوسي', species: 'cat', breed: 'شيرازي', sex: 'female', birth_date: cairo(-230), color: 'أبيض', alerts: 'بتخربش لما تتمسك من بطنها', weight_kg: 3.1 });
  const misho = await api(o, 'POST', '/api/v1/vet/pets', { customer_id: nor.customer_id, name: 'ميشو', species: 'cat', breed: 'بلدي', sex: 'male', birth_date: cairo(-900), neutered: true });
  const karim = await owner('كريم عادل', '01022223333', { name: 'ماكس', species: 'dog', breed: 'جيرمن شيبرد', sex: 'male', birth_date: cairo(-760), alerts: 'بيعض — كمامة قبل الكشف', weight_kg: 34 });
  const hala = await owner('هالة مصطفى', '01033334444', { name: 'بندق', species: 'rabbit', sex: 'female', birth_date: cairo(-400) });
  const amr = await owner('عمرو سليم', '01044445555', { name: 'روكي', species: 'dog', breed: 'جولدن ريتريفر', sex: 'male', birth_date: cairo(-1500), weight_kg: 29.5 });
  const sara = await owner('سارة نبيل', '01055556666', { name: 'كوكي', species: 'bird', breed: 'كوكتيل', sex: 'unknown' });
  // vaccines given elsewhere: one due in two days, one late
  await api(o, 'POST', `/api/v1/vet/pets/${karim.pet.id}/vaccines`, { type_id: V('السعار').id, given_on: cairo(-363), elsewhere: true });
  await api(o, 'POST', `/api/v1/vet/pets/${amr.pet.id}/vaccines`, { type_id: V('طارد ديدان').id, given_on: cairo(-95), elsewhere: true });
  await api(o, 'POST', `/api/v1/vet/pets/${amr.pet.id}/vaccines`, { type_id: V('السباعي (كلاب)').id, given_on: cairo(-200), elsewhere: true });
  const consult = setup.services.find((s) => s.name === 'كشف').variant_id;
  const groomDog = setup.services.find((s) => s.name === 'جرومينج كلاب').variant_id;
  // Lucy, earlier: weighed, vaccinated, paid
  let v = await api(o, 'POST', '/api/v1/vet/visits', { pet_id: nor.pet.id, kind: 'vaccine', complaint: 'تطعيم' });
  await api(o, 'POST', `/api/v1/vet/visits/${v.id}/start`, {});
  await api(o, 'PUT', `/api/v1/vet/visits/${v.id}`, { weight_kg: 2.8, temp_c: 38.6, diagnosis: 'سليمة — تطعيم أول جرعة', items: [{ variant_id: consult, qty: 1 }] });
  await api(o, 'POST', `/api/v1/vet/visits/${v.id}/vaccines`, { type_id: V('الثلاثي (قطط)').id, next_due_on: cairo(21), batch_no: 'TRI-2231' });
  await api(o, 'POST', `/api/v1/vet/visits/${v.id}/checkout`, { register_id: reg.id, payments: [{ method: 'cash', amount: 650 }] });
  // Rocky, groomed this morning
  v = await api(o, 'POST', '/api/v1/vet/visits', { pet_id: amr.pet.id, kind: 'grooming' });
  await api(o, 'PUT', `/api/v1/vet/visits/${v.id}`, { weight_kg: 30.2, items: [{ variant_id: groomDog, qty: 1 }] });
  await api(o, 'POST', `/api/v1/vet/visits/${v.id}/checkout`, { register_id: reg.id, payments: [{ method: 'card', amount: 500 }] });
  // the queue now: Lucy inside with a fever, Max and Bunduq waiting
  const lucy = await api(o, 'POST', '/api/v1/vet/visits', { pet_id: nor.pet.id, kind: 'consult', complaint: 'مش بتاكل من يومين وبترجّع' });
  await api(o, 'POST', `/api/v1/vet/visits/${lucy.id}/start`, {});
  await api(o, 'PUT', `/api/v1/vet/visits/${lucy.id}`, { weight_kg: 3.4, temp_c: 39.8, heart_rate: 190, findings: 'جفاف خفيف، ألم عند لمس البطن، اللثة شاحبة شوية', diagnosis: 'نزلة معوية',
    rx: [{ name: 'سينولوكس 250 مجم', dose: 'ربع قرص', times: 'مرتين في اليوم', days: 7 }, { name: 'محلول معالجة جفاف', dose: '5 مل', times: 'كل 4 ساعات', days: 2 }],
    items: [{ variant_id: consult, qty: 1 }, { variant_id: synulox, qty: 1 }], next_visit_on: cairo(3), next_visit_note: 'متابعة الجفاف' });
  const max = await api(o, 'POST', '/api/v1/vet/visits', { pet_id: karim.pet.id, kind: 'vaccine', complaint: 'تطعيم السعار' });
  await api(o, 'POST', '/api/v1/vet/visits', { pet_id: hala.pet.id, kind: 'consult', complaint: 'سنانها طويلة ومش بتاكل كويس' });
  // boarding: Koki in, Misho booked tomorrow
  await api(o, 'POST', '/api/v1/vet/stays', { pet_id: sara.pet.id, from_on: cairo(0), to_on: cairo(4), rate: 120, cage: 'B3', food: 'حبوب كوكتيل وخضار', meds: 'فيتامين في المية', check_in: true });
  await api(o, 'POST', '/api/v1/vet/stays', { pet_id: misho.id, from_on: cairo(1), to_on: cairo(6), rate: 150, cage: 'A1' });
  return { o, lucy, max, nor, karim, tenant: me.tenant };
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
    // every control a thumb or keyboard must reach has a name
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, textarea')].filter((e) => {
      if (e.closest('[aria-hidden="true"]') || e.type === 'hidden' || e.offsetParent === null) return false;
      const lbl = e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent.trim() || (e.id && document.querySelector(`label[for="${e.id}"]`)) || e.closest('label') || e.getAttribute('placeholder');
      return !lbl;
    }).length);
    if (unnamed) notes.push(`unnamed controls ${name}: ${unnamed}`);
    // a full-page capture of an RTL page no taller than the window comes out shifted sideways: only when it scrolls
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
  await shot(st, '/', 1440, 'v01_home', null, true);
  await shot(st, '/', 1440, 'v02_checkin', async (p) => {
    await clickText(p, 'button', 'استقبال حالة'); await wait(700);
    await p.type('.ui-drawer input', '010222'); await wait(1300);
    await clickText(p, '.vci-pet', 'ماكس').catch(() => undefined);
  });
  await shot(st, '/', 1440, 'v03_checkin_new', async (p) => {
    await clickText(p, 'button', 'استقبال حالة'); await wait(700);
    await p.type('.ui-drawer input', '01099998888'); await wait(1300);
    await clickText(p, '.ui-drawer button', 'صاحب حيوان جديد'); await wait(400);
  });
  await shot(st, `/visits/${s.lucy.id}`, 1440, 'v04_visit', null, true);
  await shot(st, `/visits/${s.lucy.id}`, 1440, 'v05_visit_vaccine', async (p) => { await clickText(p, '.vv-vt', 'السعار'); });
  await shot(st, `/visits/${s.lucy.id}`, 1440, 'v06_visit_pay', async (p) => { await clickText(p, '.vv-bar button', 'حصّل'); });
  await shot(st, `/pets/${s.nor.pet.id}`, 1440, 'v07_pet_lucy', null, true);
  await shot(st, `/pets/${s.karim.pet.id}`, 1440, 'v08_pet_max', null, true);
  await shot(st, '/pets', 1440, 'v09_pets');
  await shot(st, '/boarding', 1440, 'v10_boarding');
  await shot(st, '/vet/setup', 1440, 'v11_setup_services', null, true);
  await shot(st, '/vet/setup?tab=vaccines', 1440, 'v12_setup_vaccines', null, true);
  await shot(st, `/visits/${s.lucy.id}/print`, 1440, 'v13_rx_print', null, true);
  await shot(st, `/pets/${s.nor.pet.id}/card`, 1440, 'v14_card_print', null, true);
  await shot(st, '/', 390, 'v15_home_phone', null, true);
  await shot(st, `/visits/${s.lucy.id}`, 390, 'v16_visit_phone', null, true);
  await shot(st, `/pets/${s.karim.pet.id}`, 390, 'v17_pet_phone', null, true);
  await shot(st, '/', 768, 'v18_home_tablet', null, true);
  await shot(st, `/visits/${s.lucy.id}`, 1440, 'v19_visit_dark', async (p) => {
    for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); }
  });
  await st.close();
  const en = await staff(true);
  await shot(en, '/', 1440, 'v20_en_home');
  await shot(en, `/visits/${s.lucy.id}`, 1440, 'v21_en_visit');
  await en.close();
  const pub = await browser.createBrowserContext();
  await shot(pub, `/s/${SLUG}`, 390, 'v22_app_front');
  await pub.close();
  const fam = await browser.createBrowserContext(); fam.__cookie = shopperCookie(s.nor.customer_id, s.tenant.id);
  await shot(fam, `/s/${SLUG}/pets`, 390, 'v23_app_pets');
  await shot(fam, `/s/${SLUG}/pets/${s.nor.pet.id}`, 390, 'v24_app_pet', null, true);
  await fam.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
