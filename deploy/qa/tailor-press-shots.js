// Visual QA for the tailor (M33) and the print shop (M34) against a THROWAWAY instance (never live): seeds one tailor
// and one print shop through the real API — people with their size history, fittings today and tomorrow, a late
// order, a quote waiting for its deposit, proofs waiting / sent back / approved — then captures the staff screens
// (light, dark, English, phone) and the customer's app, where a proof is approved from.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const TSLUG = 'elegance-tailor', PSLUG = 'ebdaa-press';
const errors = [], notes = [];

async function api(jar, method, path, body, raw) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': raw ? raw.type : 'application/json' }, body: raw ? raw.body : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
const b64u = (s) => Buffer.from(s).toString('base64url');
function jwt(payload) { const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })); const p = b64u(JSON.stringify(payload)); return `${h}.${p}.${crypto.createHmac('sha256', process.env.QA_JWT).update(`${h}.${p}`).digest('base64url')}`; }
const shopperCookie = (cid, tid) => ({ name: 'ros_shop', value: jwt({ k: 'c', sub: cid, tid, sv: 1, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }), url: BASE, httpOnly: true });
const cairo = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
const inH = (h) => new Date(Date.now() + h * 3600000).toISOString();

async function makeStore(template, name, slug, branch) {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${slug}`);
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template, name, slug, phone: '01000000000', branch: { name: branch, city: 'القاهرة', address: 'مدينة نصر، شارع عباس العقاد', phone: '0233330000' }, owner: { name: 'أ. ' + name.split(' ').slice(-1)[0], username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); }
  const me = await api(o, 'GET', '/api/v1/me');
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: me.branches[0].id, code: 'K1', name: 'الخزنة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 3000 });
  return { o, me, reg, tenant: me.tenant };
}

/* ------------------------------------------------------------------ the tailor */
async function seedTailor() {
  const { o, reg, tenant } = await makeStore('TAILOR', 'الأناقة للتفصيل', TSLUG, 'المحل');
  const setup = await api(o, 'GET', '/api/v1/jobs/setup');
  const T = (n) => { const it = setup.items.find((i) => i.name === n); if (!it) throw new Error('no item ' + n + ' in ' + setup.items.map((i) => i.name).join('|')); return it; };
  const SUIT = T('بدلة رجالي (جاكيت + بنطلون)'), SHIRT = T('قميص رجالي'), GALABIA = T('جلابية رجالي'), DRESS = T('فستان سهرة / زفاف'), JACKET = T('جاكيت');
  // Mohamed Hassan and his son, with an older set of sizes — so the card can show what changed
  const cu = (await api(o, 'POST', '/api/v1/customers', { name: 'محمد حسن', phone: '01011110001' })).id;
  const mo = await api(o, 'POST', '/api/v1/tailor/profiles', { customer_id: cu, person: 'محمد حسن', gender: 'male', sizes: { neck: 38, shoulder: 45, chest: 102, waist: 90, hips: 99, sleeve: 63, length: 75 } });
  const yu = await api(o, 'POST', '/api/v1/tailor/profiles', { customer_id: cu, person: 'يوسف (الابن)', gender: 'child', sizes: { neck: 30, shoulder: 34, chest: 70, waist: 62, sleeve: 48, length: 52 } });
  const newest = { neck: 39, shoulder: 46, chest: 104, waist: 92, hips: 100, sleeve: 64, length: 76, rise: 28, thigh: 60, trouser_length: 104, bottom: 22 };
  const mk = (b) => api(o, 'POST', '/api/v1/jobs', { trade: 'tailor', ...b });
  const suit = await mk({ customer_id: cu, customer_label: 'محمد حسن', phone: '01011110001', title: 'بدلة العيد', due_on: cairo(9), fitting_at: inH(27), request_text: 'بدلة كحلي كلاسيك — الجاكيت بزرارين',
    lines: [{ item_type_id: SUIT.id, qty: 1, options: { lining: 'حرير', vest: 'بصديري' }, notes: 'الجاكيت بفتحة واحدة من ورا', spec: { person: 'محمد حسن', profile_id: mo.id, gender: 'male', measures: newest, fabric: { source: 'shop', name: 'صوف إيطالي كحلي', metres: 3.2, price_per_m: 450 }, save: true } }] });
  await api(o, 'POST', `/api/v1/jobs/${suit.job.id}/pay`, { amount: suit.job.deposit_required, method: 'cash' });
  await api(o, 'POST', `/api/v1/jobs/${suit.job.id}/workers`, { name: 'الأسطى فتحي', role: 'قص', wage: 300 });
  const kid = await mk({ customer_id: cu, customer_label: 'محمد حسن', phone: '01011110001', title: 'قميصين ليوسف', due_on: cairo(6),
    lines: [{ item_type_id: SHIRT.id, qty: 2, options: {}, spec: { person: 'يوسف (الابن)', profile_id: yu.id, gender: 'child', measures: { neck: 30, shoulder: 34, chest: 71, waist: 62, sleeve: 48, length: 52 }, fabric: { source: 'own', name: 'بوبلين أبيض', metres: 2 }, save: true } }] });
  await api(o, 'POST', `/api/v1/jobs/${kid.job.id}/pay`, { amount: kid.job.deposit_required, method: 'cash' });
  // shirts for Diaa, fitting this evening, in the sewing stage
  const diaa = await mk({ customer_label: 'ضياء الدين', phone: '01022220002', title: '3 قمصان', due_on: cairo(3), fitting_at: inH(3),
    lines: [{ item_type_id: SHIRT.id, qty: 3, options: { rush: 'مستعجل' }, spec: { person: 'ضياء الدين', gender: 'male', measures: { neck: 40, shoulder: 47, chest: 106, waist: 96, sleeve: 65, length: 78 }, fabric: { source: 'own', name: 'بوبلين أبيض', metres: 7 }, save: true } }] });
  await api(o, 'POST', `/api/v1/jobs/${diaa.job.id}/pay`, { amount: diaa.job.deposit_required, method: 'transfer', reference: 'INSTA-4471' });
  await api(o, 'POST', `/api/v1/jobs/${diaa.job.id}/stage`, { to: 'next' });
  // an evening dress, quoted and waiting for its deposit
  await mk({ customer_label: 'نهى السيد', phone: '01033330003', title: 'فستان خطوبة', due_on: cairo(14),
    lines: [{ item_type_id: DRESS.id, qty: 1, options: {}, spec: { person: 'نهى السيد', gender: 'female', measures: { neck: 34, shoulder: 38, chest: 90, waist: 70, hips: 98, sleeve: 58, length: 140 }, fabric: { source: 'shop', name: 'ستان أوف وايت', metres: 4.5, price_per_m: 380 }, save: true } }] });
  // two galabias, late, in the last stage
  const late = await mk({ customer_label: 'حسام كمال', phone: '01044440004', title: 'جلابيتين', due_on: cairo(-2),
    lines: [{ item_type_id: GALABIA.id, qty: 2, options: {}, spec: { person: 'حسام كمال', gender: 'male', measures: { neck: 41, shoulder: 48, chest: 108, sleeve: 66, length: 138 }, fabric: { source: 'own', name: 'قطن مصري', metres: 6 }, save: true } }] });
  await api(o, 'POST', `/api/v1/jobs/${late.job.id}/pay`, { amount: late.job.deposit_required, method: 'cash' });
  for (let i = 0; i < 3; i++) await api(o, 'POST', `/api/v1/jobs/${late.job.id}/stage`, { to: 'next' });
  await api(o, 'POST', `/api/v1/jobs/${late.job.id}/workers`, { name: 'أم سمر', role: 'خياطة', wage: 250 });
  // a jacket ready to be collected, with a balance
  const ready = await mk({ customer_label: 'سمير فؤاد', phone: '01055550005', title: 'جاكيت كاجوال', due_on: cairo(1),
    lines: [{ item_type_id: JACKET.id, qty: 1, options: { lining: 'عادية' }, spec: { person: 'سمير فؤاد', gender: 'male', measures: { neck: 40, shoulder: 46, chest: 103, waist: 90, sleeve: 64, length: 74 }, fabric: { source: 'own', name: 'كتان رمادي', metres: 2 }, save: true } }] });
  await api(o, 'POST', `/api/v1/jobs/${ready.job.id}/pay`, { amount: ready.job.deposit_required, method: 'cash' });
  for (let i = 0; i < 4; i++) await api(o, 'POST', `/api/v1/jobs/${ready.job.id}/stage`, { to: 'next' });
  // a handed-over one
  const done = await mk({ customer_label: 'عادل رشاد', phone: '01066660006', title: 'قميص', due_on: cairo(-6), lines: [{ item_type_id: SHIRT.id, qty: 1, options: {}, spec: { person: 'عادل رشاد', gender: 'male', measures: { neck: 41, shoulder: 47, chest: 105, sleeve: 65, length: 77 }, save: true } }] });
  await api(o, 'POST', `/api/v1/jobs/${done.job.id}/pay`, { amount: done.job.deposit_required, method: 'cash' });
  for (let i = 0; i < 4; i++) await api(o, 'POST', `/api/v1/jobs/${done.job.id}/stage`, { to: 'next' });
  await api(o, 'POST', `/api/v1/jobs/${done.job.id}/handover`, { register_id: reg.id, payments: [{ method: 'cash', amount: done.job.total - done.job.deposit_required }] });
  // the next two weeks: a few more orders at different days so the load strip has a shape
  for (const [d, q, nm, ph] of [[4, 2, 'ماجد سعد', '01077770007'], [5, 4, 'شركة الندى', '01088880008'], [7, 1, 'وائل جمال', '01099990009'], [8, 3, 'طارق منير', '01010100010'], [12, 2, 'هشام عادل', '01010100011']]) {
    const j = await mk({ customer_label: nm, phone: ph, title: `${q} قطعة`, due_on: cairo(d), lines: [{ item_type_id: SHIRT.id, qty: q, options: {}, spec: { person: nm, gender: 'male', measures: { neck: 40, shoulder: 46, chest: 104, sleeve: 64, length: 77 }, save: true } }] });
    await api(o, 'POST', `/api/v1/jobs/${j.job.id}/pay`, { amount: j.job.deposit_required, method: 'cash' });
  }
  // a fitting request from the app
  const fam = { c: `ros_shop=${shopperCookie(cu, tenant.id).value}` };
  await api(fam, 'POST', `/api/v1/shop/${TSLUG}/jobs/request`, { item_type_id: SHIRT.id, text: '3 قمصان قطن للصيف — عايزهم قبل آخر الشهر' });
  return { o, cu, mo, yu, suit: suit.job, kid: kid.job, diaa: diaa.job, late: late.job, ready: ready.job, tenant };
}

/* ------------------------------------------------------------------ the print shop */
async function artwork(browser, kind) {
  const page = await browser.newPage();
  const html = {
    card: `<body style="margin:0;width:900px;height:520px;background:linear-gradient(135deg,#0b2a4a,#12467a);font-family:Tahoma,sans-serif;color:#fff;direction:rtl;position:relative;overflow:hidden"><div style="position:absolute;inset:0 0 0 auto;width:34%;background:#f2b233;clip-path:polygon(30% 0,100% 0,100% 100%,0 100%)"></div><div style="position:absolute;right:60px;top:70px;font-size:54px;font-weight:700">النور للتجارة</div><div style="position:absolute;right:60px;top:150px;font-size:24px;color:#cfe3f7">التوريدات العمومية والمقاولات</div><div style="position:absolute;right:60px;bottom:100px;font-size:34px;font-weight:700">م. خالد عبد الله</div><div style="position:absolute;right:60px;bottom:50px;font-size:22px;color:#cfe3f7">المدير العام</div><div style="position:absolute;left:60px;bottom:60px;font-size:26px;color:#0b2a4a;font-weight:700" dir="ltr">0100 123 4567<br>info@elnour.example</div></body>`,
    banner: `<body style="margin:0;width:900px;height:300px;background:linear-gradient(90deg,#0f6b4a,#27a36e);font-family:Tahoma,sans-serif;color:#fff;direction:rtl;position:relative;overflow:hidden"><div style="position:absolute;right:50px;top:50px;font-size:64px;font-weight:700">صيدلية الحياة</div><div style="position:absolute;right:50px;top:150px;font-size:34px">خصم ٢٠٪ على كل الأدوية حتى آخر الشهر</div><div style="position:absolute;left:40px;top:40px;width:200px;height:200px;border-radius:50%;background:#fff;color:#0f6b4a;display:grid;place-items:center;font-size:80px;font-weight:700">٢٠٪</div></body>`,
    flyer: `<body style="margin:0;width:620px;height:880px;background:#fff7e6;font-family:Tahoma,sans-serif;direction:rtl;position:relative;overflow:hidden"><div style="height:300px;background:#c0271c;color:#fff;padding:50px 40px;box-sizing:border-box;font-size:58px;font-weight:700">معرض النصر للسيارات</div><div style="padding:30px 40px;font-size:30px;color:#333">عروض نهاية العام<br>تقسيط حتى ٦٠ شهر<br>بدون مقدم</div></body>`,
  }[kind];
  await page.setViewport(kind === 'flyer' ? { width: 620, height: 880 } : kind === 'banner' ? { width: 900, height: 300 } : { width: 900, height: 520 });
  await page.setContent(html); const buf = await page.screenshot({ type: 'png' }); await page.close(); return buf;
}
async function seedPress(browser) {
  const { o, reg, tenant } = await makeStore('PRINT_SHOP', 'مطبعة الإبداع', PSLUG, 'المطبعة');
  const setup = await api(o, 'GET', '/api/v1/jobs/setup');
  const T = (n) => { const it = setup.items.find((i) => i.name === n); if (!it) throw new Error('no item ' + n + ' in ' + setup.items.map((i) => i.name).join('|')); return it; };
  const CARD = T('كارت شخصي'), BANNER = T('بنر فلكس'), ROLL = T('رول أب (85 × 200)'), SIGN = T('لافتة محل'), A5 = T('فلاير A5'), A4 = T('فلاير A4'), BOOK = T('دفتر فواتير');
  const cust = async (name, phone) => (await api(o, 'POST', '/api/v1/customers', { name, phone })).id;
  const mk = (b) => api(o, 'POST', '/api/v1/jobs', { trade: 'print', ...b });
  const png = { c: await artwork(browser, 'card'), b: await artwork(browser, 'banner'), f: await artwork(browser, 'flyer') };
  const upload = (jobId, buf, note) => api(o, 'POST', `/api/v1/press/jobs/${jobId}/proofs${note ? `?note=${encodeURIComponent(note)}` : ''}`, null, { type: 'image/png', body: buf });
  const pay = (j) => api(o, 'POST', `/api/v1/jobs/${j.id}/pay`, { amount: j.deposit_required, method: 'cash' });
  const next = (j, n = 1) => (async () => { for (let i = 0; i < n; i++) await api(o, 'POST', `/api/v1/jobs/${j.id}/stage`, { to: 'next' }); })();
  const fam = (cid) => ({ c: `ros_shop=${shopperCookie(cid, tenant.id).value}` });

  // P1: 1000 business cards — in the proof stage, the proof sent and waiting on the customer
  const cNour = await cust('شركة النور للتجارة', '01011110011');
  const p1 = (await mk({ customer_id: cNour, customer_label: 'شركة النور للتجارة', phone: '01011110011', title: 'كروت المدير العام', due_on: cairo(3), lines: [{ item_type_id: CARD.id, qty: 1000, options: { paper: 'كوشيه 300 جم', lami: 'لامع', sides: 'وجهين' }, notes: 'اللوجو ذهبي' }] })).job;
  await pay(p1); await next(p1);
  const p1p = (await upload(p1.id, png.c, 'النسخة الأولى — الألوان كحلي وذهبي')).proof;
  await api(o, 'POST', `/api/v1/press/proofs/${p1p.id}/send`, {});
  // P2: a banner and a roll-up — proof approved by the customer from the app, now printing
  const cPh = await cust('صيدلية الحياة', '01022220022');
  const p2 = (await mk({ customer_id: cPh, customer_label: 'صيدلية الحياة', phone: '01022220022', title: 'بنر الخصومات', due_on: cairo(2), lines: [{ item_type_id: BANNER.id, width_cm: 300, height_cm: 100, qty: 1, options: { material: 'فلكس مضيء' } }, { item_type_id: ROLL.id, qty: 1, options: {} }] })).job;
  await pay(p2); await next(p2);
  const p2p = (await upload(p2.id, png.b, 'المقاس 3 × 1 متر')).proof;
  await api(o, 'POST', `/api/v1/press/proofs/${p2p.id}/send`, {});
  await api(fam(cPh), 'POST', `/api/v1/shop/${PSLUG}/jobs/proofs/${p2p.id}/decide`, { decision: 'approved' });
  await next(p2);
  // P3: a shop sign, quoted and waiting for its deposit
  await mk({ customer_label: 'مطعم السلطان', phone: '01033330033', title: 'لافتة المطعم', due_on: cairo(10), lines: [{ item_type_id: SIGN.id, width_cm: 400, height_cm: 100, qty: 1, options: { material: 'ألوميتال بوند', light: 'ليد' } }] });
  // P4: 5000 flyers — the customer asked for changes
  const cCar = await cust('معرض النصر للسيارات', '01044440044');
  const p4 = (await mk({ customer_id: cCar, customer_label: 'معرض النصر للسيارات', phone: '01044440044', title: 'فلاير العروض', due_on: cairo(5), lines: [{ item_type_id: A5.id, qty: 5000, options: { paper: 'كوشيه 300 جم', sides: 'وجهين' } }] })).job;
  await pay(p4); await next(p4);
  const p4p = (await upload(p4.id, png.f, 'نسخة 1')).proof;
  await api(o, 'POST', `/api/v1/press/proofs/${p4p.id}/send`, {});
  await api(fam(cCar), 'POST', `/api/v1/shop/${PSLUG}/jobs/proofs/${p4p.id}/decide`, { decision: 'changes', note: 'الخط أكبر واللون الأحمر أغمق' });
  // P5: a proof with two versions — the first sent back, the second waiting
  const cCafe = await cust('كافيه ريف', '01055550055');
  const p5 = (await mk({ customer_id: cCafe, customer_label: 'كافيه ريف', phone: '01055550055', title: 'منيو الكافيه', due_on: cairo(6), lines: [{ item_type_id: A4.id, qty: 2000, options: { paper: 'ماط 300 جم', sides: 'وجهين' } }] })).job;
  await pay(p5); await next(p5);
  const v1 = (await upload(p5.id, png.f, 'نسخة 1')).proof;
  await api(o, 'POST', `/api/v1/press/proofs/${v1.id}/send`, {});
  await api(fam(cCafe), 'POST', `/api/v1/shop/${PSLUG}/jobs/proofs/${v1.id}/decide`, { decision: 'changes', note: 'الصور مش واضحة' });
  const v2 = (await upload(p5.id, png.c, 'نسخة 2 — صور أوضح')).proof;
  await api(o, 'POST', `/api/v1/press/proofs/${v2.id}/send`, {});
  await next(p5);
  // P6: late — printing, approved by hand
  const p6 = (await mk({ customer_label: 'شركة المعمار', phone: '01066660066', title: 'رول أب المعرض', due_on: cairo(-1), lines: [{ item_type_id: ROLL.id, qty: 2, options: {} }] })).job;
  await pay(p6); await next(p6);
  await api(o, 'POST', `/api/v1/press/jobs/${p6.id}/approval`, { note: 'العميل بعت الملف جاهز للطباعة' });
  await next(p6);
  // P7: ready for delivery, balance due
  const p7 = (await mk({ customer_label: 'مكتب المحامي أحمد عصام', phone: '01077770077', title: 'دفاتر فواتير', due_on: cairo(0), lines: [{ item_type_id: BOOK.id, qty: 20, options: {} }] })).job;
  await pay(p7); await next(p7);
  await api(o, 'POST', `/api/v1/press/jobs/${p7.id}/approval`, { note: 'وافق على الواتساب الساعة 3' });
  await next(p7, 3);
  // P8: handed over
  const p8 = (await mk({ customer_label: 'عيادة د. منى', phone: '01088880088', title: 'كروت العيادة', due_on: cairo(-5), lines: [{ item_type_id: CARD.id, qty: 500, options: {} }] })).job;
  await pay(p8); await next(p8);
  await api(o, 'POST', `/api/v1/press/jobs/${p8.id}/approval`, { note: 'وافقت بالتليفون' });
  await next(p8, 3);
  await api(o, 'POST', `/api/v1/jobs/${p8.id}/handover`, { register_id: reg.id, payments: [{ method: 'cash', amount: p8.total - p8.deposit_required }] });
  await api(o, 'POST', `/api/v1/jobs/${p6.id}/workers`, { name: 'أحمد المطبعجي', role: 'طباعة', wage: 350 });
  return { o, p1, p2, p4, p5, p7, cNour, cPh, tenant };
}

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const T = await seedTailor();
  const P = await seedPress(browser);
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
    const small = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input:not([type=hidden]):not([type=checkbox]), select, textarea')].filter((e) => {
      if (e.closest('[aria-hidden="true"]') || e.offsetParent === null || e.closest('.sr-only')) return false;
      const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 30 || r.width < 30) && !e.closest('svg');
    }).map((e) => `${e.tagName}.${(e.className || '').toString().slice(0, 24)}:${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
    if (small.length) notes.push(`small targets ${name}@${w}: ${small.length} ${small.slice(0, 4).join(' | ')}`);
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
  async function staff(slug, en = false) {
    const ctx = await browser.createBrowserContext(); ctx.__en = en;
    const lp = await open(ctx, `/login?store=${slug}`, 1440);
    await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
    await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);
    notes.push(`menu ${slug}: ` + (await lp.evaluate(() => [...document.querySelectorAll('.side a, nav a')].map((a) => a.textContent.trim()).filter(Boolean).join(' | '))));
    await lp.close();
    return ctx;
  }
  const dark = async (p) => { for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); } };

  /* ---------------- the tailor */
  const ts = await staff(TSLUG);
  await shot(ts, '/', 1440, 't01_home', null, true);
  await shot(ts, '/tailor', 1440, 't02_board', null, true);
  const newOrder = async (p) => {
    await p.type('input[autocomplete="off"]', 'محمد'); await wait(700);
    await clickText(p, '.bis-hits button', 'محمد حسن'); await wait(600);
    await clickText(p, '.tl-add button', 'بدلة'); await wait(800);
    const sel = await p.$$('.tl-who select'); if (sel[0]) { const opts = await sel[0].evaluate((s) => [...s.options].map((o) => o.value + '|' + o.text)); notes.push('persons: ' + opts.join(' ; ')); const v = opts.find((x) => x.includes('محمد حسن')); if (v) await sel[0].select(v.split('|')[0]); }
    await wait(900);
    const ins = await p.$$('.tl-size input'); const vals = ['39', '46', '105', '93', '100']; for (let i = 0; i < Math.min(ins.length, vals.length); i++) { await ins[i].click({ clickCount: 3 }); await ins[i].type(vals[i]); }
    if (ins[3]) await ins[3].focus();
    await wait(900);
  };
  await shot(ts, '/tailor/new', 1440, 't03_new_order', newOrder, true);
  await shot(ts, `/tailor/${T.suit.id}`, 1440, 't04_order_suit', null, true);
  await shot(ts, `/tailor/${T.diaa.id}`, 1440, 't05_order_fitting_today', null, true);
  await shot(ts, `/tailor/measures/${T.mo.id}`, 1440, 't06_measures', null, true);
  await shot(ts, '/tailor/setup', 1440, 't07_setup', null, true);
  await shot(ts, '/tailor/setup', 1440, 't08_setup_item', async (p) => { await clickText(p, 'button[aria-label^="عدّل"]', ''); await wait(800); });
  await shot(ts, `/tailor/${T.suit.id}/quote`, 1440, 't09_order_paper', null, true);
  await shot(ts, '/tailor/wages', 1440, 't10_wages');
  await shot(ts, '/tailor/new', 390, 't11_new_phone', newOrder, true);
  await shot(ts, `/tailor/${T.suit.id}`, 390, 't12_order_phone', null, true);
  await shot(ts, '/tailor', 390, 't13_board_phone');
  await shot(ts, `/tailor/measures/${T.mo.id}`, 390, 't14_measures_phone', null, true);
  await shot(ts, '/tailor/measures', 390, 't15_measures_list_phone');
  await shot(ts, '/', 1440, 't16_home_dark', dark, true);
  await shot(ts, `/tailor/${T.suit.id}`, 1440, 't17_order_dark', dark, true);
  await ts.close();
  const te = await staff(TSLUG, true);
  await shot(te, '/', 1440, 't18_en_home', null, true);
  await shot(te, `/tailor/${T.suit.id}`, 1440, 't19_en_order');
  await shot(te, '/tailor/measures/' + T.mo.id, 1440, 't20_en_measures');
  await te.close();
  const tp = await browser.createBrowserContext();
  await shot(tp, `/s/${TSLUG}`, 390, 't21_app_front');
  await shot(tp, `/s/${TSLUG}/jobs`, 390, 't22_app_ask', null, true);
  await tp.close();
  const tf = await browser.createBrowserContext(); tf.__cookie = shopperCookie(T.cu, T.tenant.id);
  await shot(tf, `/s/${TSLUG}/jobs?tab=mine`, 390, 't23_app_mine', null, true);
  await shot(tf, `/s/${TSLUG}/jobs?tab=sizes`, 390, 't24_app_sizes', null, true);
  await tf.close();

  /* ---------------- the print shop */
  const ps = await staff(PSLUG);
  await shot(ps, '/', 1440, 'p01_home', null, true);
  await shot(ps, '/press', 1440, 'p02_board', null, true);
  const newJob = async (p) => {
    await p.type('input[autocomplete="off"]', 'شركة'); await wait(300);
    await clickText(p, 'button', 'ضيف بند'); await wait(500);
    const sel = await p.$$('select.ui-control'); if (sel[0]) { const opts = await sel[0].evaluate((s) => [...s.options].map((o) => o.value + '|' + o.text)); notes.push('press items: ' + opts.join(' ; ')); const v = opts.find((x) => x.includes('كارت')); if (v) await sel[0].select(v.split('|')[0]); }
    await wait(700);
    const q = await p.$$('.jn-num input'); if (q.length) { await q[0].click({ clickCount: 3 }); await q[0].type('1000'); }
    await wait(1100);
  };
  await shot(ps, '/press/new', 1440, 'p03_new_job', newJob, true);
  await shot(ps, `/press/${P.p1.id}`, 1440, 'p04_job_waiting_proof', null, true);
  await shot(ps, `/press/${P.p5.id}`, 1440, 'p05_job_two_versions', null, true);
  await shot(ps, `/press/${P.p1.id}`, 1440, 'p06_gate', async (p) => { await clickText(p, 'button', 'سجّل إنه وافق'); await wait(500); }, false);
  await shot(ps, `/press/${P.p2.id}`, 1440, 'p07_job_printing', null, true);
  await shot(ps, '/press/setup', 1440, 'p08_setup', null, true);
  await shot(ps, '/press/setup', 1440, 'p09_setup_item', async (p) => { await clickText(p, 'button[aria-label^="عدّل"]', ''); await wait(800); });
  await shot(ps, `/press/${P.p2.id}/quote`, 1440, 'p10_quote_paper', null, true);
  await shot(ps, '/press/new', 390, 'p11_new_phone', newJob, true);
  await shot(ps, `/press/${P.p1.id}`, 390, 'p12_job_phone', null, true);
  await shot(ps, '/press', 390, 'p13_board_phone');
  await shot(ps, '/', 1440, 'p14_home_dark', dark, true);
  await shot(ps, `/press/${P.p5.id}`, 1440, 'p15_job_dark', dark, true);
  await ps.close();
  const pe = await staff(PSLUG, true);
  await shot(pe, '/', 1440, 'p16_en_home', null, true);
  await shot(pe, `/press/${P.p1.id}`, 1440, 'p17_en_job');
  await pe.close();
  const pf = await browser.createBrowserContext(); pf.__cookie = shopperCookie(P.cNour, P.tenant.id);
  await shot(pf, `/s/${PSLUG}/jobs?tab=mine`, 390, 'p18_app_proof', null, true);
  await shot(pf, `/s/${PSLUG}/jobs?tab=mine`, 390, 'p19_app_changes', async (p) => { await clickText(p, 'button', 'عايز تعديل'); await wait(500); }, true);
  await pf.close();
  const pg = await browser.createBrowserContext(); pg.__cookie = shopperCookie(P.cPh, P.tenant.id);
  await shot(pg, `/s/${PSLUG}/jobs?tab=mine`, 390, 'p20_app_approved', null, true);
  await pg.close();
  const pp = await browser.createBrowserContext();
  await shot(pp, `/s/${PSLUG}/jobs`, 390, 'p21_app_ask', null, true);
  await pp.close();

  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
