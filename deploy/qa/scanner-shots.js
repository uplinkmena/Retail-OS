// «معالج الباركود والميزان» and the till, with a scanner played by puppeteer: keys a few milliseconds apart (as a USB scanner types
// them), with an Enter at the end and without one, through the Arabic layout (a receipt «INV-…» arrives as «÷آ{-…»), and a scale label
// for a weighed product. Runs on the throwaway store seeded by dash-seed.js (a supermarket with barcoded products). Every screen is
// photographed and every claim checked; page errors and refused calls are written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'yasmin-market';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
const check = (ok, what) => { if (!ok) failed++; say(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };
const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };
// a scale label: prefix 21, PLU 00123, 0.750 kg, the way the shop's scale prints it
const LABEL = gtin('210012300750');
// the Arabic layout's version of a code: what a scanner types into Windows set to Arabic (101)
const AR = {
  q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح', a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م',
  z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة',
  Q: '\u064E', W: '\u064B', E: '\u064F', R: '\u064C', T: 'لإ', Y: 'إ', U: '\u2018', I: '÷', O: '×', P: '؛', A: '\u0650', S: '\u064D', D: ']', F: '[', G: 'لأ', H: 'أ',
  J: 'ـ', K: '،', L: '/', Z: '~', X: '\u0652', C: '}', V: '{', B: 'لآ', N: 'آ', M: '\u2019',
};
const arabicTyped = (code) => [...code].map((c) => AR[c] ?? c).join('');

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errs.push('CONSOLE ' + m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$|catalog\/scan|pos\/scan|pos\/search|sales\/lookup/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2600); };
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); } };
  const click = async (label, scope = 'button') => {
    const ok = await page.evaluate((l, s) => { const b = [...document.querySelectorAll(s)].find((x) => x.textContent.replace(/\s+/g, ' ').includes(l) && !x.disabled); if (b) { b.click(); return true; } return false; }, label, scope);
    if (!ok) { failed++; say(`FAIL no button «${label}»`); }
    await wait(700); return ok;
  };
  const text = () => page.evaluate(() => document.querySelector('.ui-modal')?.innerText.replace(/\s+/g, ' ') || '');
  const modalShot = async (name) => { const m = await page.$('.ui-modal'); if (m) await m.screenshot({ path: `${OUT}/${name}.png` }); };
  /** a scanner: a few ms a key, Enter at the end or not */
  const scan = async (code, enter = true) => { await page.keyboard.type(code, { delay: 6 }); if (enter) await page.keyboard.press('Enter'); await wait(1400); };
  const api = (method, path, body) => page.evaluate(async (m, p, b) => { const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; }, method, path, body);

  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);

  // a product sold by the kilo, with no scale code yet; a known barcode from the seed
  const meta = (await api('GET', '/api/v1/catalog/meta')).body;
  const kg = meta.units.find((u) => u.code === 'kg');
  const made = await api('POST', '/api/v1/products', { kind: 'product', name: 'طماطم بلدي', base_unit_id: kg.id, sold_by_weight: false, variants: [{ price: 15 }] });
  check(made.status === 201 || made.status === 200, `a product sold by the kilo to weigh (${made.status})`);
  const known = gtin('62213' + String(1).padStart(7, '0'));
  const knownName = (await api('GET', `/api/v1/catalog/scan?code=${known}`)).body?.name;
  check(!!knownName, `a seeded product with a barcode: ${knownName}`);
  const receipt = (await api('GET', '/api/v1/sales?limit=1')).body?.items?.[0]?.code || 'INV-000001';

  await go('/devices'); await unlock(); await wait(800);
  check(await page.evaluate(() => document.body.innerText.includes('قارئ الباركود والميزان')), 'the devices page has the scanner and scale section');
  await page.evaluate(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent.includes('قارئ الباركود')); h?.scrollIntoView({ block: 'center' }); });
  await wait(400); await page.screenshot({ path: `${OUT}/01-devices-scanner-section.png` });

  // 1. a scanner that sends Enter
  await click('ابدأ المعالج', '.dv-wiz.soft button'); await wait(900);
  await modalShot('02-scan-waiting');
  await scan(known, true);
  let t = await text();
  check(t.includes('ده القارئ') && t.includes('بيبعت Enter') && t.includes(knownName), 'a scanner with Enter: seen as a scanner, Enter seen, the product named');
  await modalShot('03-scan-with-enter');
  // 2. one that sends none
  await click('امسح تاني'); await wait(400);
  await scan(known, false);
  t = await text();
  check(t.includes('مابيبعتش Enter') && t.includes(knownName), 'a scanner with no Enter: finished by itself, and said so');
  await modalShot('04-scan-no-enter');
  // 3. a receipt through the Arabic layout
  await click('التالي'); await wait(500);
  await scan(arabicTyped(receipt), true);
  t = await text();
  check(t.includes(receipt), `a receipt typed through the Arabic layout reads as «${receipt}»`);
  await modalShot('05-letters-arabic-layout');
  await click('أيوه نفسه');
  // 4. the scale: read, not understood with the store's layout (the scale is off), worked out from the weight, tied to the product
  await modalShot('06-scale-ask');
  await click('أيوه عندي ميزان'); await wait(500);
  await scan(LABEL, true);
  t = await text();
  check(t.includes('اكتب اللي مكتوب على الورقة'), 'a label the store cannot read yet: asks what is printed on it');
  await page.focus('.sw-say input'); await page.keyboard.type('0.750'); await click('افهم الورقة'); await wait(900);
  t = await text();
  check(t.includes('بتبدأ بـ 21') && t.includes('5 أرقام'), 'the label explained: starts with 21, PLU of 5 digits');
  await modalShot('07-scale-worked-out');
  await click('استخدم الإعداد ده'); await wait(1200);
  t = await text();
  check(t.includes('الصنف ده يبقى إيه عندك'), 'the layout is saved; now which product the PLU is');
  await page.focus('.ui-modal .ui-input-wrap input'); await page.keyboard.type('طماطم'); await wait(1200);
  await modalShot('08-scale-pick-product');
  await click('طماطم بلدي', '.sw-item'); await wait(1500);
  t = await text();
  check(t.includes('الميزان متظبط') && t.includes('طماطم بلدي') && t.includes('0.750'), 'tied: the label now reads as tomatoes, 0.750 kg');
  await modalShot('09-scale-done');
  await click('التالي'); await wait(500);
  await modalShot('10-finish');
  await click('تمام'); await wait(500);

  // the till: the label, a code with no Enter, a receipt-style SKU through the Arabic layout
  await go('/pos'); await wait(800);
  const pick = await page.$('.pos-picks .pick'); if (pick) { await pick.click(); await wait(1500); }
  await page.focus('#pos-scan');
  const lines = () => page.evaluate(() => [...document.querySelectorAll('.scan-row:not(.head), .cart-line, .pos-line')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
  await scan(LABEL, true);
  let l = await lines();
  // the line being edited keeps its quantity in a box, so the line's total says it: 0.75 kg × 15.00 = 11.25
  check(l.some((x) => x.includes('طماطم بلدي') && x.includes('11.25')), `the till: the scale label adds 0.75 kg of tomatoes, 11.25 (${l.length} lines)`);
  await page.focus('#pos-scan');
  await scan(known, false);
  l = await lines();
  check(l.some((x) => x.includes(knownName)), 'the till: a scanner with no Enter still adds the product');
  await page.screenshot({ path: `${OUT}/11-till.png` });

  say(errs.length ? errs.join('\n') : 'no page errors, no refused calls');
  say(`failed=${failed}`);
  await browser.close();
})().catch((e) => { say('SCRIPT ERROR ' + (e.stack || e)); process.exit(1); });
