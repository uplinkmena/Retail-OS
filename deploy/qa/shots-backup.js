// «النسخ الاحتياطي» in the Windows program's settings (run the candidate with EDITION=desktop on a THROWAWAY database): the screen
// before any backup, after «اعمل نسخة دلوقتي», after choosing a place, and in the dark. Every API refusal and page error is written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2', SLUG = 'qa-bkp';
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
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ELECTRONICS', name: 'موبايلات النور', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'محمد', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 980 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500); };
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); } };
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.replace(/\s+/g, ' ').trim() || '', sel);
  const btn = async (label) => { const h = await page.evaluateHandle((l) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(l) && !b.disabled), label); return h && h.asElement(); };

  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);

  await go('/settings/backup'); await unlock();
  say(`tab shown: ${await page.evaluate(() => document.body.innerText.includes('مكان النسخة على الجهاز ده'))}`);
  say(`drives listed: ${await page.evaluate(() => document.querySelectorAll('.bk-drive').length)}`);
  await page.screenshot({ path: `${OUT}/1-backup-first.png`, fullPage: true });

  const run = await btn('اعمل نسخة دلوقتي');
  if (run) { await run.click(); await wait(12000); }
  say(`after a backup: ${await text('.ui-alert')}`);
  await page.screenshot({ path: `${OUT}/2-backup-done.png`, fullPage: true });

  // choose the (only) drive and a folder name, save
  const chip = await page.$('.bk-drive');
  if (chip) await chip.click();
  const folder = await page.$('.panel:nth-of-type(2) input[type=text], .panel:nth-of-type(2) input:not([type])');
  if (folder) { await folder.click({ clickCount: 3 }); await folder.type('tmp/qa-backups-2'); await wait(400); }
  say(`preview: ${await page.evaluate(() => [...document.querySelectorAll('.caption')].map((c) => c.textContent.trim()).find((t) => t.startsWith('هتتحفظ في')) || '')}`);
  const save = await btn('احفظ المكان');
  if (save) { await save.click(); await wait(2500); }
  say(`place now: ${await text('.bk-now')}`);
  await page.screenshot({ path: `${OUT}/3-place-saved.png`, fullPage: true });

  const again = await btn('اعمل نسخة دلوقتي');
  if (again) { await again.click(); await wait(12000); }
  say(`after the second backup: ${await text('.ui-alert')}`);
  const back = await btn('رجّع المكان الأساسي');
  if (back) { await back.click(); await wait(2000); }
  say(`place after going back: ${await text('.bk-now')}`);

  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await go('/settings/backup'); await unlock();
  await page.screenshot({ path: `${OUT}/4-backup-dark.png`, fullPage: true });
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await go('/settings/backup'); await unlock();
  say(`phone width 390: page is ${await page.evaluate(() => document.documentElement.scrollWidth)}px wide`);
  await page.screenshot({ path: `${OUT}/5-backup-phone.png`, fullPage: true });
  say(errs.length ? `errors:\n${errs.join('\n')}` : 'no page errors');
  await browser.close();
  process.exit(0);
})().catch((e) => { console.error(e); say('FAILED ' + e.message); process.exit(1); });
