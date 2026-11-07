// Printing with no dialog, checked in a browser that pretends to be the Windows program: the page gets a stand-in for the
// program's door (window.__TAURI_INTERNALS__) that lists two printers and writes down every call. Claims: Settings › الطابعة
// lists the PC's printers and fixes one for receipts and one for A4, guessing a thermal printer from its name; the test pages go
// to the right one with the right paper; a quick sale prints with no dialog — as dots on a thermal printer, as its receipt page on
// any other; the program's off-screen copy of a page prints itself with its height, and a copy that cannot load says so.
// Runs on the boutique seeded by decor-seed.js (the TEST database only).
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const lines = [];
const say = (s) => { console.log(s); lines.push(s); };
const check = (ok, what) => { if (!ok) failed++; say(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

/** the program's door, as the page sees it: two printers, and every call written down */
function door() {
  window.__calls = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    invoke: async (cmd, args) => {
      window.__calls.push({ cmd, args: JSON.parse(JSON.stringify(args || {}, (k, v) => (k === 'data' && Array.isArray(v) ? v.length : v))) });
      if (cmd === 'printers') return [
        { name: 'XP-80C', port: 'USB001', driver: 'XP-80C', default: false, offline: false, paper: false, problem: false, paused: false, jobs: 0 },
        { name: 'HP LaserJet Pro M404', port: 'USB002', driver: 'HP Universal Printing PCL 6', default: true, offline: false, paper: false, problem: false, paused: false, jobs: 0 },
      ];
      return null;
    },
  };
}

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 200)); });
  await page.evaluateOnNewDocument(door);
  const go = async (u, ms = 2400) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(ms); };
  const calls = () => page.evaluate(() => window.__calls);
  const clear = () => page.evaluate(() => { window.__calls.length = 0; });
  const api = (method, path, body) => page.evaluate(async (m, p, b) => { const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; }, method, path, body);
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(1600); } };
  const pickIn = async (label, value) => page.evaluate((l, v) => {
    const f = [...document.querySelectorAll('.ui-field')].find((x) => x.querySelector('label')?.textContent.trim() === l && x.closest('.panel')?.querySelector('h2')?.textContent.includes(v.panel));
    const s = f?.querySelector('select'); if (!s) return false;
    s.value = v.value; s.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }, label, value);

  await go('/login?store=boutique-noor');
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1200);
  if (/login/.test(page.url())) { await page.screenshot({ path: `${OUT}/p0-login-failed.png` }); say('LOGIN FAILED: ' + (await page.evaluate(() => document.body.innerText.slice(0, 300)))); }

  /* ---------- Settings › الطابعة ---------- */
  await go('/settings/printing'); await unlock(); await wait(800);
  check((await calls()).some((c) => c.cmd === 'printers'), 'the tab asked the program for this PC\'s printers');
  const opts = await page.evaluate(() => [...document.querySelectorAll('select option')].map((o) => o.textContent));
  check(opts.some((o) => o.includes('XP-80C')) && opts.some((o) => o.includes('HP LaserJet Pro M404') && o.includes('الأساسية')), 'both printers listed, the Windows default marked');
  await page.screenshot({ path: `${OUT}/p1-printing-empty.png` });
  check(await pickIn('الطابعة', { panel: 'طابعة الفواتير', value: 'XP-80C' }), 'chose XP-80C for receipts'); await wait(500);
  check(await pickIn('الطابعة', { panel: 'A4', value: 'HP LaserJet Pro M404' }), 'chose the LaserJet for A4'); await wait(500);
  let dev = await page.evaluate(() => JSON.parse(localStorage.getItem('ros.devices') || '{}'));
  check(dev.printer === 'windows' && dev.windows === 'XP-80C' && dev.receipt_via === 'escpos' && dev.doc_printer === 'HP LaserJet Pro M404', `a thermal printer is guessed from its name and both are kept (${dev.receipt_via})`);
  await page.screenshot({ path: `${OUT}/p2-printing-set.png` });

  await clear();
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('اطبع ورقة تجربة'))?.click()); await wait(1500);
  let c = await calls();
  check(c.some((x) => x.cmd === 'escpos' && x.args.printer === 'XP-80C' && x.args.data > 500), 'the receipt test page went to XP-80C as dots');
  await clear();
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('اطبع صفحة تجربة'))?.click()); await wait(1200);
  c = await calls();
  const a4 = c.find((x) => x.cmd === 'print_url');
  check(!!a4 && a4.args.printer === 'HP LaserJet Pro M404' && a4.args.path === '/print-test?paper=a4&silent=1' && a4.args.paper.widthMm === 210 && a4.args.paper.heightMm === 297, `the A4 test page went to the LaserJet on A4 (${JSON.stringify(a4 && a4.args)})`);

  /* ---------- a quick sale prints with no dialog ---------- */
  const on = await api('PUT', '/api/v1/pos/quick', { enabled: true, start: true, departments: [{ code: '1', name: 'مشتريات' }] });
  check(on.status === 200, 'quick sale on');
  const sell = async (amount) => {
    await go('/pos', 2600);
    const pick = await page.$('.pos-picks .pick'); if (pick) { await pick.click(); await wait(1500); }
    await page.focus('#pos-scan').catch(() => undefined);
    await page.keyboard.type(amount, { delay: 50 }); await page.keyboard.press('Enter'); await wait(900);
    await clear();
    await page.keyboard.press('Enter'); await wait(2600);
  };
  await sell('300');
  c = await calls();
  check(c.some((x) => x.cmd === 'escpos' && x.args.printer === 'XP-80C' && x.args.data > 500) && !c.some((x) => x.cmd === 'print_url'), 'quick sale on a thermal printer: the receipt went as dots, no dialog');
  const popups = (await browser.pages()).filter((p) => /receipt/.test(p.url()));
  check(popups.length === 0, `no print window opened (${popups.length})`);

  // the same till with the LaserJet for receipts: its own driver, A4
  await go('/settings/printing'); await unlock(); await wait(600);
  await pickIn('الطابعة', { panel: 'طابعة الفواتير', value: 'HP LaserJet Pro M404' }); await wait(500);
  dev = await page.evaluate(() => JSON.parse(localStorage.getItem('ros.devices') || '{}'));
  check(dev.windows === 'HP LaserJet Pro M404' && dev.receipt_via === 'driver' && dev.receipt_paper === 'a4', `any other printer prints through its driver on A4 (${dev.receipt_via}/${dev.receipt_paper})`);
  await page.screenshot({ path: `${OUT}/p3-printing-laser.png` });
  await sell('125');
  c = await calls();
  const q = c.find((x) => x.cmd === 'print_url');
  check(!!q && /^\/receipt\/[0-9a-f-]{36}\?silent=1$/.test(q.args.path) && q.args.printer === 'HP LaserJet Pro M404' && q.args.paper.widthMm === 210 && q.args.copies === 1, `quick sale on the LaserJet: its receipt page, silently, on A4 (${JSON.stringify(q && q.args)})`);
  const saleId = q ? q.args.path.split('/')[2].split('?')[0] : null;

  /* ---------- the program's off-screen copy prints itself ---------- */
  const copy = await browser.newPage();
  await copy.evaluateOnNewDocument(door);
  await copy.setViewport({ width: 820, height: 1160 });
  const copyCalls = async (path) => { await copy.goto(BASE + path, { waitUntil: 'domcontentloaded' }).catch(() => undefined); await wait(3200); return copy.evaluate(() => window.__calls); };
  if (saleId) {
    c = await copyCalls(`/receipt/${saleId}?silent=1`);
    const r = c.find((x) => x.cmd === 'print_ready');
    check(!!r && r.args.heightMm > 60 && r.args.failed === null, `the receipt copy printed itself, ${r && r.args.heightMm} mm long`);
  }
  c = await copyCalls('/print-test?paper=r80&silent=1');
  const t = c.find((x) => x.cmd === 'print_ready');
  check(!!t && t.args.heightMm > 50 && t.args.failed === null, `the test page copy printed itself (${t && t.args.heightMm} mm)`);
  c = await copyCalls('/receipt/00000000-0000-4000-8000-000000000000?silent=1');
  const bad = c.find((x) => x.cmd === 'print_ready');
  check(!!bad && typeof bad.args.failed === 'string' && bad.args.failed.length > 0, `a copy that cannot load says so at once (${bad && bad.args.failed})`);
  // a page opened normally never prints by itself
  c = await copyCalls('/print-test?paper=a4');
  check(!c.some((x) => x.cmd === 'print_ready' || x.cmd === 'print_url'), 'a page opened by a person waits for its button');

  await api('PUT', '/api/v1/pos/quick', { enabled: false, start: true, departments: [{ code: '1', name: 'مشتريات' }] });
  say(errs.length ? errs.join('\n') : 'no page errors');
  say(`failed=${failed}`);
  fs.writeFileSync(`${OUT}/print-report.txt`, lines.join('\n'));
  await browser.close();
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(1); });
