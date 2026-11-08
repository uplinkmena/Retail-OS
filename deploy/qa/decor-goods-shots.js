// The goods pictures of «شكل نشاطك» beyond the first screen (run after decor-seed.js, on a THROWAWAY instance): the login and the
// till of the roastery (light and dark) and of the supermarket, the first screen of the roastery in dark, and a phone-width first
// screen. The decor is switched the way an owner switches it. Page errors, refused calls and sideways scroll are written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2', SLUG = 'boutique-noor';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror :: ${e.message.slice(0, 200)}`));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$|pos\/scan|pos\/search|images|auth\/logout/.test(r.url())) errors.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  await page.setViewport({ width: 1440, height: 900 });
  const go = async (path, ms = 2600) => { await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(ms); };
  const login = async () => {
    await go(`/login?store=${SLUG}`, 2200);
    await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);
  };
  const logout = async () => { await page.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined)).catch(() => undefined); };
  const branding = async (b) => {
    const st = await page.evaluate(async (x) => (await fetch('/api/v1/settings/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(x) })).status, b);
    if (st !== 200) errors.push(`branding ${JSON.stringify(b)} -> ${st}`);
  };
  const shot = async (name) => {
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    await wait(400);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name}: ${wide}px`);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  };

  await login();
  for (const [k, mode, brand] of [['roastery', 'light', '#8B4513'], ['roastery', 'dark', '#8B4513'], ['market', 'light', '#15803D']]) {
    await branding({ look: 'nashat', mode, brand, side: 'dark', decor: k });
    await go('/pos', 3200);
    await shot(`g-${k}-${mode}-till`);
    if (mode === 'dark') { await go('/', 2600); await shot(`g-${k}-${mode}-home`); }
    await logout();
    await go(`/login?store=${SLUG}`, 3000);
    await shot(`g-${k}-${mode}-login`);
    await login();
  }
  // a phone: the first screen of the roastery
  await branding({ look: 'nashat', mode: 'light', brand: '#8B4513', side: 'dark', decor: 'roastery' });
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await go('/', 3000);
  await shot('g-roastery-phone-home');
  await page.setViewport({ width: 1440, height: 900 });
  await go('/', 2600);
  await shot('g-roastery-light-home');
  await branding({ look: 'nashat', mode: 'light', brand: '#B0174F', side: 'dark', decor: null });

  fs.writeFileSync(`${OUT}/report-goods.txt`, errors.length ? errors.join('\n') : 'no errors');
  console.log(errors.length ? errors.join('\n') : 'goods shots: no errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
