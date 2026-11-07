// «تصفير البيانات» in the Windows program's settings (run the candidate with EDITION=desktop on a THROWAWAY database): the panel, a
// wrong confirmation word, and the reset itself, with the shop's data gone after it and its owner still signed in. Every API refusal
// and page error is written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2', SLUG = 'qa-reset';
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
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'GROCERY', name: 'بقالة النور', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'محمد', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }
  // something tried at the shop: three customers
  for (const [name, phone] of [['زبون تجربة ١', '01011111111'], ['زبون تجربة ٢', '01022222222'], ['زبون تجربة ٣', '01033333333']]) {
    await api(o, 'POST', '/api/v1/customers', { name, phone }).catch((e) => say(`customer: ${e.message}`));
  }
  const before = await api(o, 'GET', '/api/v1/customers').catch(() => null);
  say(`customers before: ${Array.isArray(before) ? before.length : before?.items?.length ?? before?.total ?? '?'}`);

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$|reset-data/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500); };
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); } };
  const btn = async (label, scope = 'body') => { const h = await page.evaluateHandle((l, s) => [...document.querySelector(s).querySelectorAll('button')].find((b) => b.textContent.includes(l) && !b.disabled), label, scope); return h && h.asElement(); };

  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);

  await go('/settings/reset'); await unlock();
  say(`tab shown: ${await page.evaluate(() => document.body.innerText.includes('اللي هيتمسح') && document.body.innerText.includes('اللي هيفضل'))}`);
  await page.screenshot({ path: `${OUT}/reset-1-panel.png` });

  const open = await btn('صفّر البيانات');
  if (open) { await open.click(); await wait(800); }
  const dlg = '.ui-modal';
  const inputs = await page.$$(`${dlg} input`);
  say(`dialog fields: ${inputs.length}`);
  if (inputs.length >= 2) {
    await inputs[0].type(PW2); await inputs[1].type('نعم');
    const go1 = await btn('صفّر دلوقتي', '.ui-modal-foot'); if (go1) { await go1.click(); await wait(1500); }
    say(`wrong word says: ${await page.evaluate(() => document.querySelector('.ui-modal')?.innerText.replace(/\s+/g, ' ').match(/اكتب كلمة «صفّر» في الخانة[^.]*/)?.[0] || '(nothing)')}`);
    await page.screenshot({ path: `${OUT}/reset-2-wrong-word.png` });
    await inputs[1].click({ clickCount: 3 }); await inputs[1].type('صفّر');
    const go2 = await btn('صفّر دلوقتي', '.ui-modal-foot'); if (go2) await go2.click();
    await wait(1200);
    await page.screenshot({ path: `${OUT}/reset-3-working.png` });
    await page.waitForFunction(() => !document.querySelector('.ui-modal'), { timeout: 60000 }).catch(() => undefined);
    await wait(500);
    await page.screenshot({ path: `${OUT}/reset-4-done.png` });
    await wait(4000);
  }
  say(`after the reset the page is at: ${await page.evaluate(() => location.pathname)}`);
  await page.screenshot({ path: `${OUT}/reset-5-after.png` });
  const after = await api(o, 'GET', '/api/v1/customers').catch((e) => e.message);
  say(`customers after: ${Array.isArray(after) ? after.length : after?.items?.length ?? after?.total ?? JSON.stringify(after).slice(0, 120)}`);
  const me = await api(o, 'GET', '/api/v1/me').catch((e) => e.message);
  say(`owner still signed in: ${!!me?.user}`);

  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await go('/settings/reset'); await unlock();
  await page.screenshot({ path: `${OUT}/reset-6-dark.png` });
  say(errs.length ? `ERRORS:\n${errs.join('\n')}` : 'no page errors, no refused API calls');
  await browser.close();
})().catch((e) => { say('SCRIPT ERROR ' + e.message); process.exit(1); });
