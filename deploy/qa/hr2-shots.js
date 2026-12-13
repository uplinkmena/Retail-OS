// HR phases 2 and 3 on a THROWAWAY instance: a fingerprint device added in Settings and a simulated device pushing readings
// (ADMS), a USB file import, then last month worked out, closed, a salary paid, payslips sent (WhatsApp not linked here: the page
// must say so) and printed. Writes report-hr2.txt. Never point this at a live server.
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
const pad = (n) => String(n).padStart(2, '0');

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ELECTRONICS', name: 'موبايلات السعد', slug: 'hr2-qa', phone: '01000000000', branch: { name: 'الرئيسي', city: 'القاهرة' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: 'hr2-qa', username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  await api(o, 'PUT', '/api/v1/modules/hr', { enabled: true });
  const br = (await api(o, 'GET', '/api/v1/branches')).branches[0].id;
  const now = new Date(); const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const lm = `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}`;
  const daysIn = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0)).getUTCDate();
  const ali = await api(o, 'POST', '/api/v1/hr/employees', { name: 'علي حسن', phone: '01011112222', job: 'فني', branch_id: br, salary: 6000, shift_start: '09:00', shift_end: '17:00', days_off: [5], zk_user: '7', hired_on: `${lm}-01` });
  await api(o, 'POST', '/api/v1/hr/employees', { name: 'نور أحمد', branch_id: br, salary: 4500, days_off: [5], zk_user: '8', hired_on: `${lm}-01` });

  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'], defaultViewport: { width: 1366, height: 900 } });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/v1/') && r.status() >= 500) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const toasts = [];
  const grab = async (ms) => { for (let i = 0; i < ms / 200; i++) { (await page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent.trim()))).forEach((x) => { if (!toasts.includes(x)) toasts.push(x); }); await wait(200); } };
  await page.goto(`${BASE}/login?store=hr2-qa`, { waitUntil: 'domcontentloaded' }); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);
  const go = async (u, ms = 3000) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded' }).catch(() => undefined); await wait(ms); };
  const body = () => page.evaluate(() => document.body.innerText);
  const click = (re, scope = 'body') => page.evaluate((r, s) => { const b = [...document.querySelectorAll(`${s} button, ${s} a`)].find((x) => new RegExp(r).test(x.textContent.trim()) && !x.disabled); b?.click(); return !!b; }, re, scope);
  const fill = async (label, value, scope = 'body') => {
    const id = await page.evaluate((l, s) => { const lab = [...document.querySelectorAll(`${s} label`)].find((x) => x.textContent.trim().replace(/\s*\*$/, '').trim() === l); return lab?.getAttribute('for') || null; }, label, scope);
    if (!id) return false;
    await page.evaluate((i) => { const el = document.getElementById(i); el.focus(); el.select?.(); }, id);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
    await page.keyboard.type(String(value), { delay: 5 }); return true;
  };

  // ---- a fingerprint device in Settings
  await go('/hr/settings', 3500);
  let t = await body();
  ok(/أجهزة البصمة/.test(t) && /Cloud Server \/ ADMS/.test(t) && /عنوان السيرفر/.test(t), 'Settings has «أجهزة البصمة» with what to type on the device');
  ok(/2 موظف متربط برقم على الجهاز/.test(t), 'it counts the staff with a device number');
  await fill('اسم الجهاز', 'جهاز الباب'); await fill('الرقم التسلسلي (SN)', 'QA7231500999');
  await click('^ضيف الجهاز$'); await grab(2000);
  t = await body();
  ok(/QA7231500999/.test(t) && /لسه ما اتصلش/.test(t), 'the device is listed, not connected yet');
  // the device itself: handshake, then two readings and one number nobody has
  const hello = await fetch(`${BASE}/iclock/cdata?SN=QA7231500999&options=all`).then((r) => r.text());
  ok(/GET OPTION FROM: QA7231500999/.test(hello), 'the device handshake is answered');
  const d1 = `${lm}-02`;
  const push = await fetch(`${BASE}/iclock/cdata?SN=QA7231500999&table=ATTLOG&Stamp=1`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: `7\t${d1} 09:12:00\t0\t1\t0\t0\n7\t${d1} 17:05:00\t0\t1\t0\t0\n55\t${d1} 09:00:00\t0\t1\t0\t0\n` }).then((r) => r.text());
  ok(push === 'OK: 3', `the readings are taken (${push})`);
  await go('/hr/settings', 3500);
  t = await body();
  ok(/آخر اتصال/.test(t) && /2 بصمة/.test(t) && /مش متربطة بموظف: 55/.test(t), 'Settings shows it connected, 2 readings, and the unknown number 55');
  await page.screenshot({ path: `${OUT}/hr2-1-devices.png`, fullPage: true });
  // a USB file for another day
  const file = `/tmp/attlog-${Date.now()}.dat`;
  const d2 = `${lm}-03`;
  fs.writeFileSync(file, `8\t${d2} 08:59:00\t0\t1\n8\t${d2} 17:00:00\t0\t1\n`);
  const input = await page.$('#devices input[type=file]');
  await input.uploadFile(file); await grab(2500);
  ok(/2 بصمة في الملف: دخل 2/.test(await body()), 'a USB file is imported: 2 readings in');
  const ps = await api(o, 'GET', `/api/v1/hr/punches?day=${d1}`);
  ok(ps.items.length === 2 && ps.items.every((x) => x.source === 'device' && x.name === 'علي حسن'), 'the device punches are Ali\'s, from the device');

  // ---- last month's payroll
  await go('/hr/payroll', 3500);
  ok(/الشهر ده لسه ما اتحسبش/.test(await body()), 'payroll opens on last month, not worked out yet');
  await click('^احسب الشهر$'); await grab(3000);
  t = await body();
  ok(/علي حسن/.test(t) && /نور أحمد/.test(t) && /مسودة/.test(t), 'worked out: a draft with both');
  const pr = await api(o, 'GET', `/api/v1/hr/payroll?month=${lm}`);
  const aliSlip = pr.slips.find((s) => s.employee_id === ali.id);
  ok(aliSlip.present_days === 1 && aliSlip.late_min === 12 && aliSlip.absent_days === aliSlip.work_days - 1 && aliSlip.net >= 0, `Ali: present 1, late 12 min, the rest absent, net ${aliSlip.net}`);
  // a bonus, then work it out again
  await page.evaluate((id) => { const s = document.querySelector('section select'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); }, ali.id);
  await page.evaluate(() => { const i = [...document.querySelectorAll('section input[type=number]')].pop(); i.focus(); });
  await page.keyboard.type('250');
  await page.evaluate(() => { const i = [...document.querySelectorAll('section input')].find((x) => /السبب/.test(x.getAttribute('placeholder') || '')); i.focus(); });
  await page.keyboard.type('مبيعات الشهر');
  await click('^ضيف$'); await wait(1200);
  await click('^احسبه تاني$'); await grab(2500);
  const pr2 = await api(o, 'GET', `/api/v1/hr/payroll?month=${lm}`);
  ok(pr2.slips.find((s) => s.employee_id === ali.id).bonuses === 250, 'the bonus is in after working it out again');
  await page.screenshot({ path: `${OUT}/hr2-2-payroll-draft.png`, fullPage: true });
  await click('^اقفل الشهر$'); await wait(800); await click('^اقفل الشهر$', '.ui-modal'); await grab(3000);
  t = await body();
  ok(/مقفول/.test(t) && /ابعت القسايم/.test(t), 'closed; payslips can be sent');
  await click('ابعت القسايم'); await grab(3000);
  ok(toasts.some((x) => /مااتبعتش لـ/.test(x) && /(واتساب المحل مش متوصل|واتساب مقفول|مالوش موبايل)/.test(x)), 'without WhatsApp linked, the page says why nothing was sent');
  await page.evaluate(() => [...document.querySelectorAll('td .hr-link')][0]?.click()); await wait(1500);
  t = await page.evaluate(() => document.querySelector('.ui-drawer, [role=dialog]')?.innerText || document.body.innerText);
  ok(/المرتب الأساسي/.test(t) && /أيام الشغل/.test(t) && /الصافي/.test(t), 'a payslip opens with every line');
  await page.screenshot({ path: `${OUT}/hr2-3-slip.png` });
  const slipId = aliSlip.id;
  await go(`/hr/payslips/${(await api(o, 'GET', `/api/v1/hr/payroll?month=${lm}`)).slips.find((s) => s.employee_id === ali.id).id}/print`, 3000);
  t = await body();
  ok(/قسيمة مرتب/.test(t) && /علي حسن/.test(t) && /توقيع الموظف/.test(t) && /مكافأة: مبيعات الشهر/.test(t), 'the A4 payslip prints the lines and the signatures');
  await page.screenshot({ path: `${OUT}/hr2-4-print.png`, fullPage: true });
  await go('/hr/payroll', 3500);
  await click('^اصرف$'); await wait(1200);
  await click('^اتصرف$', '.ui-modal'); await grab(2500);
  ok(/اتصرف/.test(await body()) && toasts.some((x) => /المرتب اتصرف/.test(x)), 'a salary is paid (from outside the drawer: no shift open)');
  ok(!(await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /افتح الشهر تاني/.test(b.textContent)))), 'with a salary paid, the month cannot be reopened');
  void slipId;

  ok(!errs.length, 'no page errors or server errors: ' + errs.join(' | '));
  ok(true, 'toasts seen: ' + toasts.slice(-8).join(' / '));
  await browser.close();
  fs.writeFileSync(`${OUT}/report-hr2.txt`, lines.join('\n') + `\n${failed ? failed + ' FAILED' : 'all passed'}\n`);
  console.log(lines.join('\n')); console.log(failed ? `${failed} FAILED` : 'all passed');
})().catch((e) => { console.log(lines.join('\n')); console.log('CRASH', e.stack || e); process.exit(1); });
