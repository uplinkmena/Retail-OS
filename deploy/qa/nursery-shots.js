// Visual QA for the nursery (M21) against a THROWAWAY instance (never live): seeds one nursery through the real
// API — rooms, teachers, fees, ten children with their families and photos, a morning at the gate, a day book,
// medicine, an incident, the month's bills, the bus — then captures every staff screen and the parents' app.
// docker run --rm --network retail-qa -e BASE=http://retail-cand:3000 -e QA_EMAIL=… -e QA_PASSWORD=… -e QA_JWT=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/nursery-shots.js
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const LANG = process.env.LANG_SHOTS || 'ar';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'bara3em';
const errors = [], notes = [];

/** A soft portrait-ish placeholder: a pastel background with a lighter disc (no real child is ever photographed for QA). */
function portrait(bg, fg, size = 320) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = [0];
    for (let x = 0; x < size; x++) {
      const dx = x - size / 2, dy = y - size * 0.42, head = dx * dx + dy * dy < (size * 0.22) ** 2;
      const body = y > size * 0.68 && Math.abs(dx) < size * 0.32 * Math.min(1, (y - size * 0.6) / (size * 0.2));
      const c = head || body ? fg : bg; row.push(c[0], c[1], c[2]);
    }
    rows.push(Buffer.from(row));
  }
  const raw = Buffer.concat(rows);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PAL = [[[255, 224, 204], [244, 164, 128]], [[214, 234, 248], [120, 170, 220]], [[220, 245, 220], [120, 190, 130]], [[250, 230, 250], [200, 140, 200]], [[255, 244, 204], [230, 190, 90]], [[230, 230, 250], [150, 150, 220]]];

async function api(jar, method, path, body, raw) {
  const headers = { Origin: BASE, Cookie: jar.c || '' };
  headers['Content-Type'] = raw ? raw.type : 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: raw ? raw.data : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
const b64u = (s) => Buffer.from(s).toString('base64url');
function jwt(payload) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })); const p = b64u(JSON.stringify(payload));
  return `${h}.${p}.${crypto.createHmac('sha256', process.env.QA_JWT).update(`${h}.${p}`).digest('base64url')}`;
}
const cairo = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };

async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`);
  if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'NURSERY', name: 'حضانة البراعم', slug: SLUG, phone: '01000000000', branch: { name: 'فرع المعادي', city: 'القاهرة', address: 'شارع 9، المعادي', phone: '0225550000' }, owner: { name: 'د. هبة سامي', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  const setup0 = await api(o, 'GET', '/api/v1/nursery/setup');
  if (setup0.rooms.length) return { o, already: true };
  const branch = setup0.branches[0].id;
  await api(o, 'PUT', '/api/v1/nursery/settings', { ...setup0.settings, working_days: [0, 1, 2, 3, 4, 5, 6], absence_alert_at: '23:58', report_at: '23:59', auto_report: false, late_fee: 50, sibling_discount_pct: 10 });

  // the team
  const roles = await api(o, 'GET', '/api/v1/roles');
  const role = (c) => roles.find((r) => r.code === c).id;
  const user = async (name, username, code) => (await api(o, 'POST', '/api/v1/users', { name, username, role_ids: [role(code)], all_branches: true, password: 'Qa-Staff-Pass-1' })).user.id;
  const mona = await user('مس منى', 'mona', 'teacher'); const rana = await user('مس رنا', 'rana', 'teacher');
  await user('أستاذ كريم', 'karim', 'gate_officer'); const salwa = await user('مس سلوى', 'salwa', 'bus_supervisor');

  // rooms, staff, fees
  const room = async (name, a, b, cap, ratio, color) => (await api(o, 'POST', '/api/v1/nursery/rooms', { branch_id: branch, name, age_from_months: a, age_to_months: b, capacity: cap, ratio, color })).id;
  const R = { baby: await room('الرُّضّع', 0, 12, 8, 3, '#F2994A'), toddler: await room('Baby class', 12, 30, 15, 6, '#5B8DEF'), kg1: await room('KG1', 30, 54, 20, 10, '#27AE60') };
  await api(o, 'PUT', `/api/v1/nursery/rooms/${R.toddler}/staff`, { staff: [{ user_id: mona, role: 'lead' }] });
  await api(o, 'PUT', `/api/v1/nursery/rooms/${R.kg1}/staff`, { staff: [{ user_id: rana, role: 'lead' }] });
  const fee = async (name, kind, period, amount, program, sib = true) => (await api(o, 'POST', '/api/v1/nursery/fees', { name, kind, period, amount, program, sibling_discount: sib })).id;
  const F = { full: await fee('مصروفات شهرية — يوم كامل', 'tuition', 'monthly', 2400, 'full'), half: await fee('مصروفات شهرية — نص يوم', 'tuition', 'monthly', 1600, 'half'),
    reg: await fee('رسوم التسجيل', 'registration', 'once', 1000, null, false), bus: await fee('اشتراك الباص', 'bus', 'monthly', 600, null) };

  // ten children and their families
  const kids = [
    ['ليلى أحمد', 'لولي', '2023-03-14', 'f', R.toddler, 'منى عبد الرحمن', '01011112222', 'mother', [{ name: 'فول سوداني', severity: 'severe' }]],
    ['يوسف أحمد', 'يويو', '2021-09-02', 'm', R.kg1, 'منى عبد الرحمن', '01011112222', 'mother', []],
    ['سلمى خالد', null, '2023-07-21', 'f', R.toddler, 'ريهام سعيد', '01022223333', 'mother', [{ name: 'لبن', severity: 'mild' }]],
    ['آدم محمود', null, '2023-01-05', 'm', R.toddler, 'محمود فتحي', '01033334444', 'father', []],
    ['مريم طارق', null, '2024-04-18', 'f', R.toddler, 'نهى حسن', '01044445555', 'mother', []],
    ['عمر شريف', null, '2021-12-11', 'm', R.kg1, 'شريف عادل', '01055556666', 'father', []],
    ['جنى وليد', null, '2022-02-27', 'f', R.kg1, 'داليا وليد', '01066667777', 'mother', []],
    ['حمزة ياسر', null, '2025-06-30', 'm', R.baby, 'سارة ياسر', '01077778888', 'mother', []],
    ['فريدة هشام', null, '2025-02-09', 'f', R.baby, 'إيمان هشام', '01088889999', 'mother', []],
    ['زياد كريم', null, '2022-08-19', 'm', R.kg1, 'كريم سمير', '01099990000', 'father', []],
  ];
  const K = [];
  for (let i = 0; i < kids.length; i++) {
    const [name, nick, bd, g, roomId, parent, phone, rel, allergies] = kids[i];
    const k = await api(o, 'POST', '/api/v1/nursery/children', { name, nickname: nick, birthdate: bd, gender: g, branch_id: branch, room_id: roomId, program: i === 6 ? 'half' : 'full', days: [0, 1, 2, 3, 4, 5, 6],
      starts_on: cairo(-60), allergies, medical_notes: i === 0 ? 'معاها بخاخ حساسية في الشنطة' : null, people: [{ name: parent, phone, relation: rel, is_payer: true, can_pickup: true, receives_updates: true, id_hint: String(4800 + i * 37) }],
      fee_ids: [i === 6 ? F.half : F.full, F.reg, ...(i < 3 ? [F.bus] : [])] });
    const [bg, fg] = PAL[i % PAL.length];
    await api(o, 'POST', `/api/v1/nursery/children/${k.id}/photo`, null, { data: portrait(bg, fg), type: 'image/png' });
    K.push(k);
  }
  const file = async (k) => api(o, 'GET', `/api/v1/nursery/children/${k.id}`);
  // more people on the first child's list: the father, the driver, an aunt who may not collect
  let laila = await file(K[0]);
  await api(o, 'POST', `/api/v1/nursery/children/${K[0].id}/people`, { name: 'أحمد سمير', phone: '01012121212', relation: 'father', can_pickup: true, receives_updates: true, id_hint: '1953' });
  await api(o, 'POST', `/api/v1/nursery/children/${K[0].id}/people`, { name: 'عم سيد السواق', phone: '01013131313', relation: 'driver', can_pickup: true, receives_updates: false, id_hint: '7781' });
  await api(o, 'POST', `/api/v1/nursery/children/${K[0].id}/people`, { name: 'خالتها نادية', phone: '01014141414', relation: 'relative', can_pickup: false, receives_updates: true });
  laila = await file(K[0]);
  for (let i = 0; i < laila.people.length; i++) {
    const [bg, fg] = PAL[(i + 3) % PAL.length];
    if (laila.people[i].relation !== 'relative') await api(o, 'POST', `/api/v1/nursery/people/${laila.people[i].id}/photo`, null, { data: portrait(bg, fg), type: 'image/png' });
  }

  // a till, a shift
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch, code: 'ADM', name: 'خزنة الإدارة' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });

  // the morning at the gate
  for (let i = 0; i < 8; i++) {
    const f = i === 0 ? laila : await file(K[i]);
    await api(o, 'POST', '/api/v1/nursery/gate/in', { child_id: K[i].id, person_id: f.people[0].id });
  }
  await api(o, 'POST', '/api/v1/nursery/gate/excuse', { child_id: K[8].id, reason: 'عندها برد' });
  await api(o, 'POST', '/api/v1/nursery/staff/clock', { user_id: mona, room_id: R.toddler });
  await api(o, 'POST', '/api/v1/nursery/staff/clock', { user_id: rana, room_id: R.kg1 });
  // one already went home with the driver; a stranger was refused
  const driver = laila.people.find((x) => x.relation === 'driver');
  const yousef = await file(K[3]);
  await api(o, 'POST', '/api/v1/nursery/gate/out', { child_id: K[3].id, person_id: yousef.people[0].id });
  await api(o, 'POST', '/api/v1/nursery/gate/out', { child_id: K[0].id, pass: yousef.people[0].pass_code }); // refused: not on Laila's list
  notes.push(`driver pass ${driver.pass_code}`);

  // the day book
  const toddlers = [K[0].id, K[2].id, K[4].id];
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: toddlers, kind: 'meal', payload: { meal: 'breakfast', amount: 'all' } });
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: [K[2].id], kind: 'meal', payload: { meal: 'snack', amount: 'half' } });
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: [K[0].id, K[4].id], kind: 'nap', payload: { from: '11:40', to: '12:55' } });
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: [K[0].id], kind: 'toilet', payload: { what: 'wet' } });
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: [K[0].id], kind: 'mood', payload: { mood: 'happy' } });
  const photos = [];
  for (const [bg, fg] of [PAL[2], PAL[4], PAL[1]]) photos.push((await api(o, 'POST', '/api/v1/nursery/photos', null, { data: portrait(bg, fg), type: 'image/png' })).id);
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: toddlers, kind: 'activity', payload: { title: 'رسم بالألوان المائية' }, media_ids: photos, text: 'كل واحد رسم بيته وعيلته' });
  await api(o, 'POST', '/api/v1/nursery/entries', { child_ids: [K[0].id], kind: 'note', text: 'ليلى غنّت أغنية الحروف لوحدها النهارده 👏' });

  // medicine with consent, a dose; an incident; a vaccine
  const med = await api(o, 'POST', '/api/v1/nursery/medications', { child_id: K[2].id, name: 'شراب الكحة', dose: '5 مل', times: ['10:00', '13:00'], starts_on: cairo(), ends_on: cairo(3), consent_person_id: (await file(K[2])).people[0].id, instructions: 'بعد الأكل' });
  await api(o, 'POST', '/api/v1/nursery/doses', { medication_id: med.id, slot: '10:00' });
  await api(o, 'POST', '/api/v1/nursery/incidents', { child_id: K[5].id, kind: 'fall', severity: 'minor', description: 'وقع في الجنينة وهو بيجري وخبط ركبته', action_taken: 'اتغسل الجرح واتحط ثلج ولزقة، وكمل يومه عادي', witness: 'مس رنا' });
  await api(o, 'POST', `/api/v1/nursery/children/${K[0].id}/vaccines`, { name: 'الحصبة الألماني (MMR)', given_on: cairo(-200), next_due_on: cairo(5) });

  // the month's bills and two payments
  const period = cairo().slice(0, 7);
  await api(o, 'POST', '/api/v1/nursery/bills/run', { period, send: true });
  const bills = (await api(o, 'GET', `/api/v1/nursery/bills?period=${period}`)).items;
  const b1 = bills.find((b) => b.child === 'سلمى خالد'); const b2 = bills.find((b) => b.child === 'عمر شريف');
  await api(o, 'POST', `/api/v1/nursery/bills/${b1.id}/pay`, { register_id: reg.id, amount: b1.total, payments: [{ method: 'cash', amount: b1.total }] });
  await api(o, 'POST', `/api/v1/nursery/bills/${b2.id}/pay`, { register_id: reg.id, amount: 1500, payments: [{ method: 'wallet', amount: 1500 }] });

  // the bus
  const route = await api(o, 'POST', '/api/v1/nursery/bus/routes', { branch_id: branch, name: 'خط المعادي — دجلة', vehicle: 'ميكروباص أبيض — ن ص ر 1234', driver_name: 'عم سيد', driver_phone: '01013131313', supervisor_id: salwa });
  const st = [];
  for (const [name, am, pm, i] of [['ميدان الحرية — قدام البنك', '07:05', '15:25', 1], ['شارع 233 — جامع الفاروق', '07:15', '15:35', 2], ['كمبوند دجلة — البوابة 2', '07:25', '15:45', 3]]) st.push((await api(o, 'POST', `/api/v1/nursery/bus/routes/${route.id}/stops`, { name, sort: i, am_time: am, pm_time: pm })).id);
  await api(o, 'PUT', `/api/v1/nursery/children/${K[0].id}/bus`, { route_id: route.id, stop_id: st[0] });
  await api(o, 'PUT', `/api/v1/nursery/children/${K[1].id}/bus`, { route_id: route.id, stop_id: st[0] });
  await api(o, 'PUT', `/api/v1/nursery/children/${K[2].id}/bus`, { route_id: route.id, stop_id: st[2] });
  const trip = await api(o, 'POST', '/api/v1/nursery/bus/trip/start', { route_id: route.id, run: 'pm' });
  await api(o, 'POST', `/api/v1/nursery/bus/trip/${trip.trip.id}/event`, { kind: 'near', stop_id: st[2] });
  await api(o, 'POST', `/api/v1/nursery/bus/trip/${trip.trip.id}/event`, { kind: 'boarded', stop_id: st[2], child_id: K[2].id });

  // enquiries: two by phone, one from the app's own form
  await api(o, 'POST', '/api/v1/nursery/enquiries', { child_name: 'تيا مصطفى', birthdate: '2024-01-10', parent_name: 'مصطفى عاطف', phone: '01101010101', program: 'full', source: 'phone', status: 'contacted', follow_up_on: cairo(1), note: 'عايزين يزوروا الحضانة الخميس' });
  await api(o, 'POST', '/api/v1/nursery/enquiries', { child_name: 'مالك إسلام', birthdate: '2022-11-03', parent_name: 'إسلام رأفت', phone: '01102020202', source: 'walk_in', status: 'visit' });
  await api({}, 'POST', `/api/v1/shop/${SLUG}/nursery/enquiry`, { child_name: 'لارا أيمن', birthdate: '2023-09-15', parent_name: 'أيمن نبيل', phone: '01103030303', program: 'half', note: 'شغالة لحد 2 الضهر' });
  return { o, K, laila, mother: laila.people.find((x) => x.relation === 'mother'), driver, tenant: (await api(o, 'GET', '/api/v1/me')).tenant };
}

(async () => {
  const s = await seed();
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', `--lang=${LANG}`] });
  async function open(ctx, path, w, h) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 300)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.setViewport({ width: w, height: h || (w < 500 ? 844 : w < 1100 ? 1280 : 900) });
    if (ctx.__cookie) await page.setCookie(ctx.__cookie);
    if (LANG === 'en' || ctx.__en) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('ros.locale', 'en'); } catch {} });
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 15000 }).catch(() => undefined);
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1800));
    await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined);
    return page;
  }
  async function check(page, name, w) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.src).map((i) => i.src));
    if (broken.length) errors.push(`broken image on ${name}: ${broken.slice(0, 3).join(', ')}`);
  }
  async function shot(ctx, path, w, name, act, full = false) {
    const page = await open(ctx, path, w);
    if (act) { try { await act(page); } catch (e) { errors.push(`action ${name}: ${e.message}`); } await new Promise((r) => setTimeout(r, 900)); await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined); }
    await check(page, name, w);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full });
    await page.close();
  }
  const clickText = async (page, sel, text) => {
    const ok = await page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text)); if (el) { el.click(); return true; } return false; }, sel, text);
    if (!ok) throw new Error(`no ${sel} with «${text}»`);
  };

  // staff
  const st = await browser.createBrowserContext();
  const lp = await open(st, `/login?store=${SLUG}`, 1440);
  await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
  await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await lp.close();

  await shot(st, '/', 1440, '01_home', null, true);
  await shot(st, '/gate', 1440, '02_gate', async (p) => { await clickText(p, '.gt-tab', 'جوه'); });
  await shot(st, '/gate', 1024, '03_gate_release', async (p) => { await clickText(p, '.gt-tab', 'جوه'); await clickText(p, '.gt-tile', 'لولي'); });
  await shot(st, '/gate', 1024, '04_gate_refused', async (p) => {
    await clickText(p, '.gt-tab', 'جوه'); await clickText(p, '.gt-tile', 'لولي');
    await new Promise((r) => setTimeout(r, 600));
    const inp = await p.$('.ui-drawer input[placeholder*="تصريح"], .ui-drawer input[placeholder*="pickup"]'); if (inp) { await inp.type('P-000001'); await p.click('.ui-drawer form button[type=submit]'); }
  });
  await shot(st, '/gate', 1024, '05_gate_pass_scan', async (p) => { await p.type('.gt-scan input', s.mother.pass_code); await p.keyboard.press('Enter'); });
  await shot(st, '/room', 1024, '06_room', async (p) => { const tiles = await p.$$('.rm-pick:not([disabled])'); for (const t of tiles.slice(0, 2)) await t.click(); });
  await shot(st, '/room', 1024, '07_room_meal', async (p) => { const tiles = await p.$$('.rm-pick:not([disabled])'); for (const t of tiles.slice(0, 3)) await t.click(); await clickText(p, '.rm-act', 'أكل'); await new Promise((r) => setTimeout(r, 300)); await clickText(p, '.rm-opt', 'أغلبه'); });
  await shot(st, '/children', 1440, '08_children');
  await shot(st, `/children/${s.K[0].id}`, 1440, '09_child_info');
  await shot(st, `/children/${s.K[0].id}?tab=people`, 1440, '10_child_people', null, true);
  await shot(st, `/children/${s.K[2].id}?tab=health`, 1440, '11_child_health', null, true);
  await shot(st, `/children/${s.K[0].id}?tab=day`, 1440, '12_child_day');
  await shot(st, '/children', 1440, '13_enrol_form', async (p) => { await clickText(p, 'button', 'تسجيل طفل'); }, false);
  await shot(st, '/children', 390, '13_enrol_form', async (p) => { await clickText(p, 'button', 'تسجيل طفل'); }, false);
  await shot(st, '/children', 1440, '32_app_invite_all', async (p) => { await clickText(p, 'button', 'تطبيق أولياء الأمور'); });
  await shot(st, `/children/${s.K[0].id}?tab=people`, 1440, '33_app_invite_one', async (p) => { await clickText(p, 'button', 'ابعت لينك التطبيق'); });
  await shot(st, '/settings', 1440, '35_settings', null, false);
  await shot(st, '/nursery-fees', 1440, '14_fees');
  await shot(st, '/nursery-fees', 1440, '15_fees_collect', async (p) => { await clickText(p, '.ui-table button', 'تحصيل'); });
  await shot(st, '/nursery-setup?tab=rooms', 1440, '16_setup_rooms');
  await shot(st, '/nursery-setup?tab=rules', 1440, '17_setup_rules', null, true);
  await shot(st, '/bus', 390, '18_bus_trip', async (p) => { await clickText(p, '.bs-run button', 'الضهر'); }, true);
  await shot(st, '/enquiries', 1440, '19_enquiries');
  await shot(st, `/nursery-cards`, 1440, '20_cards');
  await shot(st, '/', 390, '21_home_phone');
  await shot(st, '/gate', 390, '22_gate_phone');
  await st.close();

  // the same nursery in English
  const en = await browser.createBrowserContext(); en.__en = true;
  const lpe = await open(en, `/login?store=${SLUG}`, 1440);
  await lpe.type('input[autocomplete=username]', 'owner'); await lpe.type('input[type=password]', PW2); await lpe.click('button[type=submit]');
  await lpe.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await lpe.close();
  await shot(en, '/', 1440, '29_en_home');
  await shot(en, '/gate', 1024, '30_en_gate_release', async (p) => { await clickText(p, '.gt-tab', 'In'); await clickText(p, '.gt-tile', 'لولي'); });
  await shot(en, `/children/${s.K[0].id}?tab=people`, 1440, '31_en_child_people');
  await en.close();

  // the pickup pass and the parents' app
  const pub = await browser.createBrowserContext();
  const passLink = (await api(s.o, 'POST', `/api/v1/nursery/people/${s.mother.id}/pass`, {})).link.replace(/^https?:\/\/[^/]+/, '');
  await shot(pub, passLink, 390, '23_pickup_pass');
  await shot(pub, `/s/${SLUG}`, 390, '24_app_visitor');
  await shot(pub, `/s/${SLUG}/join`, 390, '25_app_join');
  await shot(pub, `/s/${SLUG}/login`, 390, '34_app_login');
  await pub.close();
  const fam = await browser.createBrowserContext();
  const token = jwt({ k: 'c', sub: s.mother.customer_id, tid: s.tenant.id, sv: 1, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 });
  fam.__cookie = { name: 'ros_shop', value: token, url: BASE, httpOnly: true };
  await shot(fam, `/s/${SLUG}`, 390, '26_app_parent', null, true);
  await shot(fam, `/s/${SLUG}/child/${s.K[0].id}`, 390, '27_app_child_day', null, true);
  await shot(fam, `/s/${SLUG}/child/${s.K[0].id}`, 390, '28_app_child_health', async (p) => { await clickText(p, '[role=tab], .ui-tab, button', 'الصحة'); }, true);
  await fam.close();

  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report);
  console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
