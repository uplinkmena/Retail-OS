// Staff & attendance on a THROWAWAY instance: switch it on, add people, a PIN made by the program, the clock-in screen with a fake
// camera (wrong PIN, right PIN, a double tap), today's board, a person's month with the punch photo, an advance from the drawer,
// leave, the settings, and the employee's own phone page (PIN, selfie, clock-in on the shop's network). Never point at a live server.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://ros-imei:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = []; let failed = 0;
const ok = (c, label) => { lines.push(`${c ? 'ok  ' : 'FAIL'} ${label}`); if (!c) failed++; };
async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ELECTRONICS', name: 'موبايلات السعد', slug: 'hr-qa', phone: '01000000000', branch: { name: 'الرئيسي', city: 'القاهرة' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: 'hr-qa', username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  const on = await api(o, 'PUT', '/api/v1/modules/hr', { enabled: true });
  ok(on.changed.includes('hr'), 'the owner switches «الموظفين والحضور» on');
  const br = (await api(o, 'GET', '/api/v1/branches')).branches[0].id;
  const inv = await api(o, 'GET', '/api/v1/inventory/meta');
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: br, warehouse_id: inv.warehouses[0].id, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' }).catch(async () => (await api(o, 'GET', '/api/v1/pos/boot')).registers[0]);
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 2000 });
  const mk = (name, extra = {}) => api(o, 'POST', '/api/v1/hr/employees', { name, phone: '01012345678', job: 'كاشير', branch_id: br, salary: 6000, shift_start: '00:00', shift_end: '23:59', days_off: [], ...extra });
  const sara = await mk('سارة محمود'); const omar = await mk('عمر خالد', { job: 'فني' }); await mk('منى سامي', { shift_start: '23:00', shift_end: '23:30' });
  const omarPin = (await api(o, 'POST', `/api/v1/hr/employees/${omar.id}/pin`, {})).pin;
  await api(o, 'PUT', '/api/v1/hr/settings', { phone_punch: true, phone_check: 'network' });

  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--unsafely-treat-insecure-origin-as-secure=${BASE}`], defaultViewport: { width: 1366, height: 900 } });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/v1/') && r.status() >= 500) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const toasts = [];
  const grab = async (ms) => { for (let i = 0; i < ms / 200; i++) { (await page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent.trim()))).forEach((x) => { if (!toasts.includes(x)) toasts.push(x); }); await wait(200); } };
  await page.goto(`${BASE}/login?store=hr-qa`, { waitUntil: 'domcontentloaded' }); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);
  const go = async (u, ms = 3000, pg = page) => { await pg.goto(BASE + u, { waitUntil: 'domcontentloaded' }).catch(() => undefined); await wait(ms); };
  const body = (pg = page) => pg.evaluate(() => document.body.innerText);
  const click = (re, scope = 'body', pg = page) => pg.evaluate((r, s) => { const b = [...document.querySelectorAll(`${s} button, ${s} a`)].find((x) => new RegExp(r).test(x.textContent.trim()) && !x.disabled); b?.click(); return !!b; }, re, scope);
  const fill = async (label, value, scope = 'body') => {
    const id = await page.evaluate((l, s) => { const lab = [...document.querySelectorAll(`${s} label`)].find((x) => x.textContent.trim().replace(/\s*\*$/, '').trim() === l); return lab?.getAttribute('for') || null; }, label, scope);
    if (!id) return false;
    await page.evaluate((i) => { const el = document.getElementById(i); el.focus(); el.select?.(); }, id);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
    await page.keyboard.type(String(value), { delay: 5 }); return true;
  };
  const wide = (pg = page) => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const imgsOk = (sel, pg = page) => pg.evaluate((s) => [...document.querySelectorAll(s)].map((i) => i.complete && i.naturalWidth > 0), sel);

  // ---- the menu and today's board
  await go('/hr', 3500);
  const menu = await page.evaluate(() => [...document.querySelectorAll('nav a, aside a')].map((a) => a.textContent.trim()).join('|'));
  ok(/الحضور النهارده/.test(menu) && /البصمات/.test(menu) && /شاشة الحضور/.test(menu) && /إعدادات الحضور/.test(menu), 'the side menu has the «الموارد البشرية» group');
  let t = await body();
  ok(/سارة محمود/.test(t) && /عمر خالد/.test(t) && /غايبين/.test(t), 'the board lists the staff with today\'s counts');
  await page.screenshot({ path: `${OUT}/hr-1-board.png` });

  // ---- a new employee and a PIN made by the program
  await go('/hr/staff', 3000);
  ok(await click('^موظف جديد$'), 'the staff page opens «موظف جديد»'); await wait(900);
  await fill('الاسم', 'كريم عادل', '.ui-modal'); await fill('الموبايل', '01099998888', '.ui-modal'); await fill('المرتب في الشهر', 5500, '.ui-modal');
  await page.screenshot({ path: `${OUT}/hr-2-new.png` });
  await click('^سجّل الموظف$', '.ui-modal');
  await page.waitForFunction(() => /\/hr\/staff\/[0-9a-f-]{36}/.test(location.pathname), { timeout: 10000 }).catch(() => undefined); await wait(2500);
  ok(/الرقم السري لـ كريم عادل/.test(await body()), 'saved, the PIN dialog opens by itself');
  await click('^اختارلي رقم$', '.ui-modal'); await wait(1500);
  const karimPin = await page.evaluate(() => document.querySelector('.hr-pin')?.textContent.trim());
  ok(/^\d{4}$/.test(karimPin || ''), `the program picks a 4-digit PIN and shows it once (${karimPin})`);
  await page.screenshot({ path: `${OUT}/hr-3-pin.png` });
  const karimId = await page.evaluate(() => location.pathname.split('/').pop());

  // ---- the clock-in screen
  await go('/hr/clock', 4000);
  const cam = await page.evaluate(() => document.querySelector('.hk-cam video')?.videoWidth || 0);
  ok(cam > 0, `the screen shows the camera (${cam}px)`);
  for (const k of '2468') await page.keyboard.press(k);
  await page.keyboard.press('Enter'); await wait(2500);
  ok(/الرقم السري غلط/.test(await body()), 'a wrong PIN is refused, with no name shown');
  for (const k of karimPin) await page.keyboard.press(k);
  await page.screenshot({ path: `${OUT}/hr-4-pad.png` });
  await page.keyboard.press('Enter'); await wait(3500);
  t = await body();
  ok(/أهلاً يا كريم/.test(t) && /حضور/.test(t), 'the right PIN: «أهلاً يا كريم» and the time');
  ok((await imgsOk('.hk-face img')).every(Boolean) && (await imgsOk('.hk-face img')).length === 1, 'the result shows the photo just taken');
  await page.screenshot({ path: `${OUT}/hr-5-clocked.png` });
  await page.keyboard.press('Enter'); await wait(800);
  for (const k of karimPin) await page.keyboard.press(k);
  await page.keyboard.press('Enter'); await wait(3000);
  ok(/اتسجلت قبل كده من شوية/.test(await body()), 'a second try within two minutes counts once');
  const punches = await api(o, 'GET', '/api/v1/hr/punches');
  const kp = punches.items.filter((x) => x.employee_id === karimId);
  ok(kp.length === 1 && kp[0].kind === 'in' && kp[0].source === 'screen' && !!kp[0].photo, 'one punch, «in», from the screen, with its photo');

  // ---- the board and the person's month
  await go('/hr', 3500);
  t = await body();
  ok(/كريم عادل/.test(t) && /موجود/.test(t), 'the board shows Karim as in');
  ok((await imgsOk('.hr-shot img')).some(Boolean), 'with the photo of his punch');
  await go(`/hr/staff/${karimId}`, 3500);
  ok(await page.evaluate(() => !!document.querySelector('.hr-chip.in')), 'his month shows today\'s clock-in');
  await page.evaluate(() => document.querySelector('.hr-chip.in')?.click()); await wait(1500);
  ok((await imgsOk('.hr-big')).every(Boolean) && (await imgsOk('.hr-big')).length === 1, 'the punch opens with its photo');
  await page.screenshot({ path: `${OUT}/hr-6-month.png` });
  await page.keyboard.press('Escape'); await wait(500);

  // ---- an advance from the drawer
  await go(`/hr/advances?new=1&employee=${sara.id}`, 3500);
  await fill('المبلغ', 900, '.ui-modal'); await fill('على كام شهر', 3, '.ui-modal'); await wait(500);
  ok(/هيتخصم 300\.00/.test(await page.evaluate(() => document.querySelector('.ui-modal')?.innerText || '')) || /هيتخصم 300/.test(await page.evaluate(() => document.querySelector('.ui-modal')?.innerText || '')), 'the dialog says what comes off each month');
  ok(/هتطلع كاش من ورديتك/.test(await page.evaluate(() => document.querySelector('.ui-modal')?.innerText || '')), 'from my open shift\'s drawer');
  await click('^اصرف السلفة$', '.ui-modal'); await grab(2500);
  const adv = await api(o, 'GET', '/api/v1/hr/advances');
  ok(adv.items.length === 1 && adv.items[0].remaining === 900 && adv.items[0].paid_from === 'drawer', 'the advance is open with 900 to pay back');
  await page.screenshot({ path: `${OUT}/hr-7-advances.png` });

  // ---- leave
  await go(`/hr/leaves?new=1&employee=${sara.id}`, 3500);
  const today = new Date().toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  await page.evaluate((d) => { const i = [...document.querySelectorAll('.ui-modal input[type=date]')]; for (const x of i) { x.value = d; x.dispatchEvent(new Event('input', { bubbles: true })); } }, nextWeek);
  await wait(400);
  await click('^سجّل$', '.ui-modal'); await grab(2500);
  t = await body();
  ok(/سارة محمود/.test(t) && /موافق عليها/.test(t), 'a manager\'s leave is approved at once');

  // ---- settings
  await go('/hr/settings', 3000);
  t = await body();
  ok(/دقايق السماح/.test(t) && /صورة مع كل بصمة/.test(t) && /واي فاي المحل/.test(t) && /الإجازات الرسمية/.test(t), 'the settings page has grace, photo, phone and holidays');
  await page.screenshot({ path: `${OUT}/hr-8-settings.png`, fullPage: true });

  // ---- the employee's phone page
  const link = (await api(o, 'POST', `/api/v1/hr/employees/${omar.id}/link`, { send: false })).link;
  ok(/\/e\/[A-Za-z0-9_-]{20,}$/.test(link), 'a personal link is made');
  const ph = await browser.newPage();
  await ph.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  ph.on('pageerror', (e) => errs.push('PHONE PAGE ERROR ' + e.message.slice(0, 200)));
  const path = link.replace(/^https?:\/\/[^/]+/, '');
  await go(path, 3500, ph);
  ok((await ph.evaluate(() => location.pathname)) === '/e', 'the link is taken out of the address bar');
  t = await body(ph);
  ok(/عمر خالد/.test(t) && /سجّل حضور/.test(t), 'the phone page shows his name and «سجّل حضور»');
  await ph.screenshot({ path: `${OUT}/hr-9-phone.png`, fullPage: true });
  await click('^سجّل حضور$', 'body', ph); await wait(3500);
  await click('^صوّر$', '.ui-modal-foot', ph); await wait(1500);
  ok(await ph.evaluate(() => !!document.querySelector('.sa-selfie img')), 'the selfie is taken on the phone');
  await ph.evaluate(() => { const i = document.querySelector('.ui-modal input[type=password]'); i.focus(); });
  await ph.keyboard.type(omarPin); await wait(300);
  await click('^تأكيد$', '.ui-modal', ph); await wait(3500);
  t = await body(ph);
  ok(/حضورك اتسجل/.test(t), 'clocked in from the phone on the shop\'s network');
  await ph.screenshot({ path: `${OUT}/hr-10-phone-done.png` });
  const op = (await api(o, 'GET', '/api/v1/hr/punches')).items.find((x) => x.employee_id === omar.id);
  ok(op && op.source === 'phone' && op.network === 'lan' && !!op.photo, 'the server kept it as a phone punch on the shop network, with the selfie');
  ok((await wide(ph)) <= 1, 'the phone page fits a phone');

  // ---- phone widths for the manager pages
  await page.setViewport({ width: 390, height: 844 });
  await go('/hr', 3000);
  ok((await wide()) <= 1, `the board fits a phone (${await wide()} px extra)`);
  await go('/hr/clock', 3500);
  ok((await wide()) <= 1, 'the clock-in screen fits a phone');
  await page.screenshot({ path: `${OUT}/hr-11-clock-phone.png`, fullPage: true });

  ok(!errs.length, 'no page errors or server errors: ' + errs.join(' | '));
  ok(true, 'toasts seen: ' + toasts.slice(-8).join(' / '));
  await browser.close();
  fs.writeFileSync(`${OUT}/report-hr.txt`, lines.join('\n') + `\n${failed ? failed + ' FAILED' : 'all passed'}\n`);
  console.log(lines.join('\n')); console.log(failed ? `${failed} FAILED` : 'all passed');
})().catch((e) => { console.log(lines.join('\n')); console.log('CRASH', e.stack || e); process.exit(1); });
