// Drives the new-product screen the way a shop owner does, on a THROWAWAY instance, and writes down what the server answered to every
// save — including the details the screen hides behind «بيانات الطلب غير صحيحة». One roastery (the store type of the first desktop tester).
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const SLUG = 'qa-roastery', PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];
const say = (s) => { report.push(s); console.log(s); };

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
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  say(`roastery meta: units=${meta.units.map((u) => u.code).join(',')} categories=${meta.categories.map((c) => c.name).join('|')} modules=${meta.modules.join(',')}`);

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  let seen = [];
  page.on('response', async (r) => {
    const u = r.url();
    if (!u.includes('/api/')) return;
    if (r.request().method() !== 'GET' || r.status() >= 400) { let t = ''; try { t = (await r.text()).slice(0, 700); } catch {} seen.push(`${r.request().method()} ${u.replace(BASE, '')} -> ${r.status()} ${r.status() >= 400 ? t : ''}`); }
  });
  page.on('pageerror', (e) => seen.push('PAGE ERROR: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) seen.push('console.error: ' + m.text().slice(0, 240)); });

  await page.goto(`${BASE}/login?store=${SLUG}`, { waitUntil: 'domcontentloaded' }); await wait(1500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);

  const field = (label) => page.evaluateHandle((l) => {
    const lab = [...document.querySelectorAll('label')].find((x) => x.textContent.replace('*', '').trim() === l);
    return lab ? document.getElementById(lab.htmlFor) : null;
  }, label);
  async function fill(label, value) { const h = (await field(label)).asElement(); if (!h) { say(`  !! no field called «${label}»`); return; } await h.click({ clickCount: 3 }); await h.type(String(value)); }
  async function clickText(text) { const ok = await page.evaluate((t) => { const b = [...document.querySelectorAll('button, a.ui-btn')].find((x) => x.textContent.trim() === t); if (b) { b.click(); return true; } return false; }, text); if (!ok) say(`  !! no button «${text}»`); }

  async function toggle(label) {   // a UiSwitch, found by the label of its field or by its own text
    const ok = await page.evaluate((l) => {
      const f = [...document.querySelectorAll('.ui-field')].find((x) => x.querySelector('.ui-field-label')?.textContent.replace('*', '').trim() === l);
      const sw = f ? f.querySelector('.ui-switch input') : [...document.querySelectorAll('.ui-switch')].find((x) => x.querySelector('.ui-switch-label')?.textContent.trim() === l)?.querySelector('input');
      if (sw) { sw.click(); return true; } return false;
    }, label);
    if (!ok) say(`  !! no switch called «${label}»`);
  }
  const selectByOptionText = (optText, value) => page.evaluate((t, v) => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent.trim() === t)); if (!s) return false; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); return true; }, optText, value);

  async function attempt(name, steps) {
    seen = [];
    await page.goto(`${BASE}/products/new`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500);   // a goto after the SPA login can time out in headless Chrome; harmless
    await steps();
    await clickText('حفظ الصنف'); await wait(3500);
    const alert = await page.evaluate(() => [...document.querySelectorAll('.ui-alert')].map((a) => a.textContent.trim().replace(/\s+/g, ' ')).join(' | '));
    const url = await page.evaluate(() => location.pathname);
    const saved = /^\/products\/[0-9a-f-]{36}$/.test(url);
    say(`${saved ? 'OK  ' : 'FAIL'} ${name}  ->  ${saved ? url : alert || '(no message)'}`);
    for (const s of seen.filter((x) => /-> [45]\d\d|ERROR|console/.test(x))) say('       ' + s);
    await page.screenshot({ path: `${OUT}/product-${name.replace(/\W+/g, '_')}.png` });
  }
  const pickCategory = () => page.evaluate(() => { const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim() === 'التصنيف'); const s = document.getElementById(l.htmlFor); const o = [...s.options].find((x) => x.value); if (o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } return !!o; });

  await attempt('barcode 123, name, category, price (the owner\'s path)', async () => {
    const box = await page.$('input[placeholder*="امسح"]'); await box.type('123'); await page.keyboard.press('Enter'); await wait(1500);
    await fill('الاسم', 'لبن'); await pickCategory(); await fill('سعر البيع', '50');
  });
  await attempt('name and price only', async () => { await fill('الاسم', 'قهوة تركي'); await fill('سعر البيع', '120'); });
  await attempt('name, price and cost', async () => { await fill('الاسم', 'بن برازيلي'); await fill('سعر البيع', '300'); await fill('التكلفة', '210'); });
  await attempt('a real EAN-13', async () => {
    const box = await page.$('input[placeholder*="امسح"]'); await box.type('6221031100017'); await page.keyboard.press('Enter'); await wait(1500);
    await fill('الاسم', 'عصير مانجو'); await fill('سعر البيع', '15.5');
  });
  await attempt('no price (must say so in plain words)', async () => { await fill('الاسم', 'لوز'); });
  await attempt('Arabic digits in the price', async () => { await fill('الاسم', 'كاجو'); await fill('سعر البيع', '٣٥٠'); });

  await attempt('sold by weight, no scale code', async () => { await fill('الاسم', 'بن محوج'); await toggle('بيع بالوزن'); await fill('السعر لكل كجم', '280'); });
  await attempt('sold by weight with a scale code', async () => { await fill('الاسم', 'لوز ني'); await toggle('بيع بالوزن'); await fill('كود الميزان (PLU)', '12'); await fill('السعر لكل كجم', '400'); });
  await attempt('track expiry on', async () => { await fill('الاسم', 'لبن زبادي'); await fill('سعر البيع', '18'); await toggle('تتبع الصلاحية والتشغيلات'); });
  await attempt('a pack unit with its defaults', async () => { await fill('الاسم', 'شاي كرتونة'); await fill('سعر البيع', '45'); await clickText('وحدة تعبئة'); await wait(300); });
  await attempt('saved as a draft', async () => { await fill('الاسم', 'منتج مسودة'); await fill('سعر البيع', '10'); await selectByOptionText('مسودة، مش ظاهر', 'draft'); });
  await attempt('SKU, English name and description', async () => { await fill('الاسم', 'قرفة'); await fill('الاسم بالإنجليزي', 'Cinnamon'); await fill('كود الصنف (SKU)', 'CIN-1'); await fill('سعر البيع', '25'); await fill('الوصف', 'قرفة سيلاني'); });
  await attempt('wholesale price and a cost with a comma', async () => { await fill('الاسم', 'هيل'); await fill('سعر البيع', '900'); await fill('سعر الجملة', '850'); await fill('التكلفة', '700,5'); });
  await attempt('the same name twice', async () => { await fill('الاسم', 'لبن'); await fill('سعر البيع', '50'); });
  await attempt('a long name and big price', async () => { await fill('الاسم', 'ا'.repeat(150)); await fill('سعر البيع', '99999999'); });
  await attempt('variants: two sizes', async () => {
    await fill('الاسم', 'بن برازيلي مطحون'); await toggle('مقاسات أو ألوان'); await wait(400);
    const chips = await page.$('.opt-row input.ui-control:not(.mono), .opt-row .ui-chips input'); const inputs = await page.$$('.opt-row input'); say(`  (option inputs found: ${inputs.length})`);
    if (inputs.length > 1) { await inputs[1].type('250 جم'); await page.keyboard.press('Enter'); await inputs[1].type('500 جم'); await page.keyboard.press('Enter'); }
    await clickText('توليد النسخ (2)'); await wait(500);
    const prices = await page.$$('.vtable input[aria-label="السعر"]'); for (const [i, pr] of prices.entries()) await pr.type(String(100 + i * 90));
  });

  await browser.close();
  fs.writeFileSync(`${OUT}/report.txt`, report.join('\n'));
})().catch((e) => { console.error(e); process.exit(1); });
