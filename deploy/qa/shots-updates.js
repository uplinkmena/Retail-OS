// Screenshots of «التحديثات» in the Windows program (run the candidate with EDITION=desktop, on a THROWAWAY database): the screen
// as it first opens, after a look that could not reach UPLINKO, after the owner opens an update file (PKG, a file signed with the
// real update key, made for the run and deleted after it), the chip at the top, and the same in the dark.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PKG = process.env.PKG || '/pkg/update.uplinko';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2', SLUG = 'qa-upd';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ROASTERY', name: 'محمصة الخديو', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'محمد', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${BASE}/login?store=${SLUG}`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(1500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);

  await page.goto(`${BASE}/settings/updates`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2000);
  const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]');
  if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); say('the owner’s password box asked first'); }
  const hasTab = await page.evaluate(() => document.body.innerText.includes('تحديث البرنامج'));
  say(`updates panel shown: ${hasTab}`);
  await page.screenshot({ path: `${OUT}/1-updates.png`, fullPage: true });

  const btn = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('دوّر على تحديث')));
  if (btn && btn.asElement()) { await btn.asElement().click(); await wait(3000); }
  say(`after looking: ${(await page.evaluate(() => document.querySelector('.upd-now-text')?.textContent || '')).trim().replace(/\s+/g, ' ')}`);
  await page.screenshot({ path: `${OUT}/2-check-failed.png`, fullPage: true });

  const input = await page.$('input[type=file][accept=".uplinko"]');
  if (input && fs.existsSync(PKG)) { await input.uploadFile(PKG); await wait(9000); }
  const staged = await page.evaluate(() => document.querySelector('.upd-card.ready')?.textContent?.replace(/\s+/g, ' ').trim() || '');
  say(`staged card: ${staged.slice(0, 200)}`);
  await page.screenshot({ path: `${OUT}/3-staged.png`, fullPage: true });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500);
  say(`chip at the top: ${await page.evaluate(() => !!document.querySelector('.upd-chip'))}`);
  await page.screenshot({ path: `${OUT}/4-chip.png` });

  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.goto(`${BASE}/settings/updates`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500);
  const box2 = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]');
  if (box2) { await box2.type(PW2); await page.keyboard.press('Enter'); await wait(2000); }
  await page.screenshot({ path: `${OUT}/5-staged-dark.png`, fullPage: true });
  say(errs.length ? `errors:\n${errs.join('\n')}` : 'no page errors');
  await browser.close();
  process.exit(0);
})().catch((e) => { console.error(e); say('FAILED ' + e.message); process.exit(1); });
