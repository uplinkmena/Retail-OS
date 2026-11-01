// Screenshots of the new dashboard and shell on the throwaway instance seeded by dash-seed.js (after its sales were back-dated):
// light, dark, phone, English, and the sidebar folded to its rail; plus a couple of list pages to see the breadcrumb and stat tiles.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'yasmin-market';
const errors = [], notes = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, h = 900) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 300)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.setViewport({ width: w, height: h });
    await page.evaluateOnNewDocument((en, rail) => { try { if (en) localStorage.setItem('ros.locale', 'en'); if (rail) localStorage.setItem('ros.nav.rail', '1'); } catch {} }, !!ctx.__en, !!ctx.__rail);
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await wait(2600);
    return page;
  }
  async function shot(ctx, path, w, name, act, full = true, h = 900) {
    const page = await open(ctx, path, w, h);
    if (act) { try { await act(page); } catch (e) { errors.push(`action ${name}: ${e.message}`); } await wait(900); }
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 4);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full && tall });
    await page.close();
  }
  async function staff(opts = {}) {
    const ctx = await browser.createBrowserContext(); Object.assign(ctx, { __en: opts.en, __rail: opts.rail });
    const lp = await open(ctx, `/login?store=${SLUG}`, 1440);
    await lp.type('input[autocomplete=username]', 'owner'); await lp.type('input[type=password]', PW2); await lp.click('button[type=submit]');
    await lp.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);
    await lp.close();
    return ctx;
  }
  const dark = async (p) => { for (let i = 0; i < 3; i++) { if ((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark') break; await p.click('button[aria-label="تبديل الوضع الفاتح والداكن"]'); await wait(300); } };
  const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };
  const codes = [1, 2, 6].map((n) => gtin('62213' + String(n).padStart(7, '0')));
  const till = async (p) => {
    const pick = await p.$('.pos-picks .pick'); if (pick) { await pick.click(); await wait(1500); }
    const box = await p.$('#pos-scan'); if (!box) return;
    for (const c of codes) { await box.type(c); await p.keyboard.press('Enter'); await wait(600); }
    const m = await p.$('.pay-method'); if (m) await m.click();
  };
  const light = await staff();
  await shot(light, '/', 1440, 'd01_overview');
  await shot(light, '/', 390, 'd03_overview_phone');
  await shot(light, '/', 1100, 'd04_overview_1100');
  await shot(light, '/products', 1440, 'd05_products');
  await shot(light, '/customers', 1440, 'd06_customers');
  await shot(light, '/', 1440, 'd07_menu_open_phone', async (p) => { await p.setViewport({ width: 390, height: 844 }); await wait(300); await p.click('button.menu-btn'); await wait(500); }, false);
  await shot(light, '/pos', 1440, 'd10_pos', till, false);
  await shot(light, '/pos', 390, 'd11_pos_phone', till, true, 844);
  await light.close();
  const railed = await staff({ rail: true });
  await shot(railed, '/', 1440, 'd08_overview_rail');
  await railed.close();
  const en = await staff({ en: true });
  await shot(en, '/', 1440, 'd09_overview_en');
  await en.close();
  // the same store with the light sidebar (a store setting), switched through the real settings door
  const ls = await staff();
  const sp = await open(ls, '/settings/branding', 1440);
  await shot(ls, '/settings/branding', 1440, 'd15_settings_side', null, true);
  const done = await sp.evaluate(async () => { const r = await fetch('/api/v1/settings/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: 'pro', mode: 'light', brand: '#F2B233', side: 'light' }) }); return r.status; });
  notes.push('branding side=light -> ' + done);
  await sp.close();
  await shot(ls, '/', 1440, 'd13_overview_light_side');
  await shot(ls, '/products', 1440, 'd14_products_light_side', null, false);
  await shot(ls, '/pos', 1440, 'd16_pos_light_side', till, false);
  await ls.close();
  const dk = await staff();
  await shot(dk, '/', 1440, 'd02_overview_dark', dark);
  await shot(dk, '/pos', 1440, 'd12_pos_dark', till, false);
  await dk.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
