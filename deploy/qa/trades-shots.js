// The eight trades of 2026-11-08 on a THROWAWAY instance: a store of each trade made from the platform (in its own «شكل نشاطك»),
// given a little of its own work through its own doors, then photographed — the first screen with the drawing and with the
// professional photo, the screen that makes the trade what it is, the login, and a phone. Writes report-trades.txt with any
// page error or failed request. Never point this at a live server.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 240)}`);
  return d;
}
const day = (n = 0) => { const d = new Date(Date.now() + 2 * 3600e3 + n * 86400e3); return d.toISOString().slice(0, 10); };

/** a store of a trade, its owner signed in, a till with an open shift */
async function store(p, slug, template, name) {
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${slug}`)).ok) {
    await api(p, 'POST', '/api/v1/platform/tenants', { template, name, slug, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'إبراهيم ناجي', username: 'owner', phone: '01000000001', password: PW1 } });
  }
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); }
  const inv = await api(o, 'GET', '/api/v1/inventory/meta').catch(() => null);
  const branches = await api(o, 'GET', '/api/v1/branches');
  const boot = await api(o, 'GET', '/api/v1/pos/boot').catch(() => ({ registers: [] }));
  let reg = boot.registers?.[0];
  if (!reg) reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branches.branches[0].id, warehouse_id: inv?.warehouses?.[0]?.id, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 }).catch(() => null);
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  return { o, reg, meta, wh: inv?.warehouses?.[0]?.id };
}
async function product(s, name, price, unitCode = 'piece', stock = 0, categoryName = null, track = true) {
  const unit = s.meta.units.find((u) => u.code === unitCode) || s.meta.units.find((u) => u.code === 'piece');
  const cat = categoryName ? s.meta.categories.find((c) => c.name === categoryName) : null;
  const pr = await api(s.o, 'POST', '/api/v1/products', { name, base_unit_id: unit.id, category_id: cat?.id, track_inventory: track, variants: [{ price, cost: Math.round(price * 0.55 * 100) / 100 }] });
  if (stock && s.wh) await api(s.o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: s.wh, kind: 'opening', reason: 'رصيد أول المدة', lines: [{ variant_id: pr.variants[0].id, qty: stock, unit_cost: Math.round(price * 0.55 * 100) / 100 }] }).catch(() => null);
  return pr;
}

const TRADES = [
  { key: 'butcher', slug: 'gezara-elnour', template: 'BUTCHER', name: 'جزارة النور', seed: async (s) => {
    await api(s.o, 'POST', '/api/v1/butchery/starter', { kinds: ['beef', 'lamb', 'poultry', 'fish'] });
    const pr = (await api(s.o, 'GET', '/api/v1/butchery/prices')).items;
    const price = { 'كندوز': 460, 'بفتيك': 520, 'موزة': 440, 'فخدة': 450, 'ريش بتلو': 480, 'عرق فلتو': 620, 'لحمة مفرومة': 400, 'كبدة': 380, 'عكاوي': 300, 'عظم ودهن': 60, 'صدور فراخ': 210, 'أوراك فراخ': 150, 'أجنحة': 110, 'كبد وقوانص': 120, 'هياكل': 40,
      'فرخة كاملة متنضفة': 130, 'فيليه صدور': 260, 'بلطي': 90, 'بوري': 180, 'قاروص': 380, 'دنيس': 350, 'جمبري': 520, 'كابوريا': 260, 'سبيط': 300, 'فيليه بلطي': 220, 'رقبة ضاني': 470, 'ريش ضاني': 560, 'فخدة ضاني': 520, 'كتف ضاني': 500, 'ضاني مفروم': 450, 'كبدة ضاني': 420, 'عظم ودهن ضاني': 80 };
    await api(s.o, 'PUT', '/api/v1/butchery/prices', { items: pr.filter((x) => price[x.name]).map((x) => ({ variant_id: x.variant_id, price: price[x.name] })) });
    const setup = await api(s.o, 'GET', '/api/v1/butchery/setup');
    const beef = setup.plans.find((x) => x.name === 'عجل بلدي');
    const w = 240;
    await api(s.o, 'POST', '/api/v1/butchery/breakdowns', { plan_id: beef.id, source: 'عجل بلدي — المعلم حسن', weight: w, cost: 62000, outputs: beef.lines.map((l, i) => ({ variant_id: l.variant_id, weight: Math.round(w * l.pct * (0.97 + (i % 3) * 0.02)) / 100 })) });
    const pou = setup.plans.find((x) => x.name === 'فراخ بيضا');
    await api(s.o, 'POST', '/api/v1/butchery/breakdowns', { plan_id: pou.id, source: 'فراخ بيضا — 60 فرخة', heads: 60, weight: 132, cost: 11800, outputs: pou.lines.map((l) => ({ variant_id: l.variant_id, weight: Math.round(132 * l.pct) / 100 })) });
  }, shots: [['/butcher/prices', 'prices'], ['/butcher/breakdowns', 'breakdowns'], ['/butcher/board', 'board']] },

  { key: 'materials', slug: 'maarad-elamal', template: 'BUILDING_MATERIALS', name: 'معرض الأمل لمواد البناء', seed: async (s) => {
    await api(s.o, 'POST', '/api/v1/contractors/starter');
    const c = await api(s.o, 'POST', '/api/v1/contractors', { name: 'المقاول محمود عبد الله', phone: '01011112222', credit_limit: 300000 });
    const site = await api(s.o, 'POST', '/api/v1/contractors/sites', { customer_id: c.id, name: 'عمارة المعادي — شارع 9', address: 'المعادي', contact_name: 'ريس شعبان', contact_phone: '01033334444' });
    const meta = await api(s.o, 'GET', '/api/v1/products?q=أسمنت&limit=5');
    const steel = await api(s.o, 'GET', '/api/v1/products?q=حديد&limit=5');
    const cer = await api(s.o, 'GET', '/api/v1/products?q=سيراميك&limit=5');
    const packOf = async (pid) => (await api(s.o, 'GET', `/api/v1/products/${pid}/sell-options`)).packs?.[0]?.id ?? null;
    const lines = [];
    if (meta.items[0]) lines.push({ variant_id: meta.items[0].variant_id, pack_id: await packOf(meta.items[0].id), qty: 5, unit_price: 2950 });
    if (steel.items[0]) lines.push({ variant_id: steel.items[0].variant_id, pack_id: await packOf(steel.items[0].id), qty: 3, unit_price: 38500 });
    if (cer.items[0]) lines.push({ variant_id: cer.items[0].variant_id, pack_id: await packOf(cer.items[0].id), qty: 60, unit_price: 310 });
    const q = await api(s.o, 'POST', '/api/v1/contractors/quotes', { customer_id: c.id, customer_label: 'المقاول محمود عبد الله', phone: '01011112222', site_id: site.id, lines, delivery_fee: 900 });
    await api(s.o, 'POST', '/api/v1/contractors/trips', { customer_id: c.id, site_id: site.id, items: [{ name: 'أسمنت بورتلاندي', qty: 5, unit: 'طن' }], vehicle: 'نقل تقيل', driver: 'عم سيد', driver_phone: '01055556666', scheduled_at: new Date(Date.now() + 3600e3).toISOString() });
    s.quote = q.id; s.contractor = c.id;
  }, shots: [['/quotes/{quote}', 'quote'], ['/contractors/{contractor}', 'contractor'], ['/trips', 'trips']] },

  { key: 'timber', slug: 'akhshab-elsalam', template: 'TIMBER', name: 'شركة السلام للأخشاب', seed: async (s) => {
    await api(s.o, 'POST', '/api/v1/contractors/starter');
    const goods = await api(s.o, 'GET', '/api/v1/timber/goods');
    const mdf = goods.sheets.find((x) => x.name === 'MDF 18 مم');
    const cl = await api(s.o, 'POST', '/api/v1/timber/cut-lists', { customer_label: 'ورشة عم حسن للموبيليا', sheet_variant_id: mdf.variant_id, sheet_w: 122, sheet_h: 244, kerf: 0.4,
      pieces: [{ label: 'جنب دولاب', w: 58, h: 220, qty: 4 }, { label: 'رف', w: 56, h: 40, qty: 10 }, { label: 'ضلفة', w: 45, h: 180, qty: 4 }, { label: 'قاعدة', w: 56, h: 90, qty: 2 }] });
    s.cut = cl.id;
  }, shots: [['/timber', 'cutting'], ['/timber/{cut}/print', 'cut-print']] },

  { key: 'optics', slug: 'nazarat-elnour', template: 'OPTICS', name: 'نظارات النور', seed: async (s) => {
    await api(s.o, 'GET', '/api/v1/jobs/setup');
    const frame = await product(s, 'إطار معدن رجالي — أسود', 650, 'piece', 6, 'إطارات طبية');
    const r = await api(s.o, 'POST', '/api/v1/optics/people', { customer_label: 'أستاذ كريم سامي', phone: '01022223333', person: 'كريم', rx: { od_sph: '-2.25', od_cyl: '-0.50', od_axis: '180', os_sph: '-1.75', pd: '63' }, source: 'doctor', doctor: 'د. سامي فؤاد' });
    await api(s.o, 'POST', `/api/v1/optics/people/${r.profile_id}/exams`, { od_sph: '-2.50', od_cyl: '-0.50', od_axis: '180', os_sph: '-2.00', os_cyl: '-0.25', os_axis: '10', pd: '63', source: 'shop' });
    const setup = await api(s.o, 'GET', '/api/v1/jobs/setup');
    const full = setup.items.find((i) => i.trade === 'optics' && i.name.startsWith('نظارة طبية كاملة'));
    const j = await api(s.o, 'POST', '/api/v1/jobs', { customer_id: r.customer_id, customer_label: 'أستاذ كريم سامي', trade: 'optics', title: 'نظارة كريم', due_on: day(3),
      lines: [{ item_type_id: full.id, qty: 1, options: { lens: 'مضادة للانعكاس', index: '1.61 رفيع' }, spec: { person: 'كريم', profile_id: r.profile_id, frame: { variant_id: frame.variants[0].id, name: 'إطار معدن رجالي — أسود' } } }] });
    s.person = r.profile_id; s.job = j.job.id;
  }, shots: [['/optics/rx/{person}', 'rx'], ['/optics/new', 'new'], ['/optics/{job}', 'job']] },

  { key: 'florist', slug: 'ward-elyasmin', template: 'FLORIST', name: 'ورد الياسمين', seed: async (s) => {
    const rose = await product(s, 'وردة حمرا', 18, 'piece', 200, 'ورد بالقطعة');
    const b1 = await product(s, 'بوكيه 12 وردة حمرا', 450, 'piece', 0, 'بوكيهات', false);
    const b2 = await product(s, 'بوكيه توليب مشكّل', 650, 'piece', 0, 'بوكيهات', false);
    const choc = await product(s, 'علبة شوكولاتة فاخرة', 280, 'piece', 30, 'شوكولاتة');
    await api(s.o, 'PUT', `/api/v1/products/${b1.id}/recipe`, { lines: [{ ingredient_variant_id: rose.variants[0].id, qty: 12 }] }).catch((e) => errors.push(`recipe ${e.message.slice(0, 120)}`));
    const orders = [
      ['أستاذ وليد', 'مدام منى', 'المعادي، شارع 9، عمارة 14', '6 – 9', 'كل سنة وإنتي طيبة يا أحلى منى', [[b1, 1], [choc, 1]]],
      ['شركة النيل', 'د. هالة سمير', 'مدينة نصر، عباس العقاد', '12 – 3', 'ألف مبروك الافتتاح', [[b2, 1]]],
      ['سارة', 'تيتة فاطمة', 'الدقي، شارع التحرير', '3 – 6', 'بنحبك قوي', [[b1, 1]]],
    ];
    for (const [from, to, addr, slot, msg, items] of orders) {
      await api(s.o, 'POST', '/api/v1/florist/orders', { register_id: s.reg.id, customer_label: from, phone: '01044445555', recipient_name: to, recipient_phone: '01066667777', address: addr, deliver_on: day(0), slot, card_message: msg, card_from: from,
        items: items.map(([p, q]) => ({ variant_id: p.variants[0].id, qty: q })), delivery_fee: 60, payments: [{ method: 'cash', amount: items.reduce((n, [p, q]) => n + Number(p.variants[0].price) * q, 0) + 60 }] }).catch((e) => errors.push(`florist order ${e.message.slice(0, 160)}`));
    }
  }, shots: [['/florist/new', 'new'], ['/florist/occasions', 'occasions']] },

  { key: 'tutor', slug: 'center-elnagah', template: 'TUTORING', name: 'سنتر النجاح', seed: async (s) => {
    const t1 = await api(s.o, 'POST', '/api/v1/tutoring/teachers', { name: 'مستر أحمد فتحي', subject: 'فيزياء', share_pct: 70 });
    const t2 = await api(s.o, 'POST', '/api/v1/tutoring/teachers', { name: 'مس هالة عادل', subject: 'كيمياء', share_pct: 65 });
    const dow = new Date(Date.now() + 2 * 3600e3).getUTCDay();
    const now = new Date(Date.now() + 2 * 3600e3); const hh = String(Math.max(8, now.getUTCHours())).padStart(2, '0');
    const g1 = await api(s.o, 'POST', '/api/v1/tutoring/groups', { name: 'فيزياء تالتة ثانوي — مجموعة 1', subject: 'فيزياء', grade: 'تالتة ثانوي', teacher_id: t1.id, room: 'قاعة 1', days: [dow, (dow + 3) % 7], starts_at: `${hh}:00`, minutes: 120, monthly_fee: 450, capacity: 40 });
    await api(s.o, 'POST', '/api/v1/tutoring/groups', { name: 'كيمياء تالتة ثانوي — مجموعة 2', subject: 'كيمياء', grade: 'تالتة ثانوي', teacher_id: t2.id, room: 'قاعة 2', days: [dow], starts_at: '18:00', minutes: 90, monthly_fee: 400 });
    const names = ['يوسف أحمد', 'مريم علي', 'عمر خالد', 'سلمى محمود', 'آدم حسن', 'ليلى إبراهيم', 'كريم سعيد', 'نور مصطفى'];
    const st = [];
    for (const [i, n] of names.entries()) st.push(await api(s.o, 'POST', '/api/v1/tutoring/students', { name: n, grade: 'تالتة ثانوي', parent_name: `ولي أمر ${n.split(' ')[0]}`, parent_phone: `0101234${String(5600 + i)}`, groups: [g1.id] }));
    for (const x of st.slice(0, 5)) await api(s.o, 'POST', '/api/v1/tutoring/scan', { code: x.code, group_id: g1.id }).catch(() => null);
    s.code = st[0].code;
  }, shots: [['/tutor/attend', 'attend'], ['/tutor/groups', 'groups'], ['/tutor/cards', 'cards']] },

  { key: 'arcade', slug: 'game-zone', template: 'GAMING', name: 'جيم زون', seed: async (s) => {
    const dev = [];
    for (let i = 1; i <= 6; i++) dev.push(await api(s.o, 'POST', '/api/v1/gaming/devices', { name: `PS5 — ${i}`, kind: 'ps5', rates: { single: 40, double: 55, multi: 80 }, sort: i }));
    const pepsi = await product(s, 'بيبسي كانز', 20, 'piece', 48, 'مشروبات باردة');
    const tea = await product(s, 'شاي', 15, 'piece', 0, 'مشروبات ساخنة', false);
    const chips = await product(s, 'شيبسي', 15, 'piece', 40, 'سناكس');
    const a = await api(s.o, 'POST', '/api/v1/gaming/sessions', { device_id: dev[0].id, mode: 'double', label: 'كريم وصحابه' });
    await api(s.o, 'POST', `/api/v1/gaming/sessions/${a.id}/items`, { variant_id: pepsi.variants[0].id, qty: 2 });
    await api(s.o, 'POST', `/api/v1/gaming/sessions/${a.id}/items`, { variant_id: chips.variants[0].id, qty: 1 });
    await api(s.o, 'POST', '/api/v1/gaming/sessions', { device_id: dev[1].id, mode: 'single', label: 'عمر', fixed_minutes: 60 });
    const c = await api(s.o, 'POST', '/api/v1/gaming/sessions', { device_id: dev[3].id, mode: 'multi', label: 'شلة الجامعة' });
    await api(s.o, 'POST', `/api/v1/gaming/sessions/${c.id}/items`, { variant_id: tea.variants[0].id, qty: 4 });
    await api(s.o, 'PUT', `/api/v1/gaming/devices/${dev[5].id}`, { name: 'PS5 — 6', kind: 'ps5', rates: { single: 40, double: 55, multi: 80 }, status: 'maintenance', sort: 6 });
  }, shots: [['/gaming/setup', 'setup']] },

  { key: 'stays', slug: 'nile-suites', template: 'STAYS', name: 'نايل سويتس', seed: async (s) => {
    await api(s.o, 'POST', '/api/v1/stays/units', { name: 'شقة غرفتين وصالة', price: 950, security: 1500, count: 4, first_code: 'A-101' });
    await api(s.o, 'POST', '/api/v1/stays/units', { name: 'استوديو', price: 600, security: 1000, count: 3, first_code: 'S-201' });
    const setup = await api(s.o, 'GET', '/api/v1/rental/setup');
    const units = setup.items.flatMap((i) => i.units);
    const book = (u, from, to, name) => api(s.o, 'POST', '/api/v1/rental/orders', { unit_ids: [u.id], starts_on: from, ends_on: to, customer_label: name, phone: '01077778888' });
    const b1 = await book(units[0], day(0), day(3), 'أستاذ سامح فؤاد');
    await api(s.o, 'POST', `/api/v1/stays/${b1.id}/check-in`, { register_id: s.reg.id, guests: [{ name: 'سامح فؤاد', id_number: '28801011234567' }, { name: 'رانيا محمد', id_number: '29001011234567', relation: 'زوجة' }], rest: [{ method: 'cash', amount: 2850 }], security: 1500, security_method: 'cash' }).catch((e) => errors.push(`check-in ${e.message.slice(0, 160)}`));
    await book(units[1], day(0), day(2), 'مدام هبة');
    await book(units[2], day(1), day(5), 'عائلة الشربيني');
    await book(units[4], day(2), day(6), 'Mr. John Smith');
    const b5 = await book(units[5], day(0), day(1), 'أحمد');
    await api(s.o, 'POST', `/api/v1/stays/${b5.id}/check-in`, { register_id: s.reg.id, guests: [{ name: 'أحمد سعيد', id_number: '29501011234567' }], rest: [{ method: 'cash', amount: 600 }], security: 0 }).catch(() => null);
    await api(s.o, 'POST', `/api/v1/stays/${b5.id}/check-out`, { register_id: s.reg.id, damage: 0 }).catch(() => null);
  }, shots: [['/stays/calendar', 'calendar'], ['/stays/register', 'register']] },
];

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await b.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror ${page.url().replace(BASE, '')}: ${e.message.slice(0, 160)}`));
  page.on('response', (r) => { if (r.status() >= 500 || (r.status() >= 400 && /\/api\//.test(r.url()) && !/auth\/me|logout/.test(r.url()))) errors.push(`${r.status()} ${r.request().method()} ${r.url().replace(BASE, '')}`); });
  const go = async (path, ms = 3000) => { await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(ms); };
  for (const tr of TRADES) {
    if (ONLY.length && !ONLY.includes(tr.key)) continue;
    try {
      const s = await store(p, tr.slug, tr.template, tr.name);
      await tr.seed(s);
      await page.deleteCookie(...(await page.cookies()));
      await page.setViewport({ width: 1440, height: 900 });
      await go(`/login?store=${tr.slug}`, 2600);
      await page.screenshot({ path: `${OUT}/${tr.key}-login.png` });
      await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
      await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2500);
      await go('/', 3600);
      await page.screenshot({ path: `${OUT}/${tr.key}-home.png`, fullPage: false });
      for (const [path, name] of tr.shots) {
        const real = path.replace(/\{(\w+)\}/g, (_m, k) => s[k]);
        await go(real, 3400);
        await page.screenshot({ path: `${OUT}/${tr.key}-${name}.png`, fullPage: name !== 'board' && name !== 'cards' ? false : true });
      }
      // the professional photo on the first screen, then back to the drawing
      const hero = (mode) => page.evaluate(async (m) => {
        const cur = (await (await fetch('/api/v1/settings')).json()).branding || {};
        return (await fetch('/api/v1/settings/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: cur.look || 'nashat', mode: cur.mode || 'light', brand: cur.brand || '#4F46E5', side: cur.side, decor: cur.decor ?? null, hero: m, hero_pick: 0 }) })).status;
      }, mode);
      const hs = await hero('photo'); if (hs !== 200) errors.push(`${tr.key}: hero photo -> ${hs}`);
      await go('/', 3600);
      await page.screenshot({ path: `${OUT}/${tr.key}-photo.png`, clip: { x: 0, y: 0, width: 1440, height: 520 } });
      await hero('art');
      // a phone
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await go('/', 3200);
      await page.screenshot({ path: `${OUT}/${tr.key}-phone.png` });
      console.log(`${tr.key}: ok`);
    } catch (e) { errors.push(`${tr.key}: ${String(e.message || e).slice(0, 300)}`); console.log(`${tr.key}: FAILED ${String(e.message || e).slice(0, 200)}`); }
  }
  fs.writeFileSync(`${OUT}/report-trades.txt`, errors.length ? errors.join('\n') : 'no errors');
  console.log(errors.length ? `${errors.length} problems` : 'no errors');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
