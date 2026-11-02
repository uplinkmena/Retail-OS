// The five 2026 looks (web/src/ui/looks-2026.css) on the real screens of the throwaway store seeded by dash-seed.js: for each look,
// light and dark, the store overview, the till with three items in the basket and the products list. The look is switched the
// way an owner switches it, through PUT /api/v1/settings/branding. Page errors, sideways scroll and refused calls are written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'yasmin-market';
const LOOKS = (process.env.LOOKS || 'ballour,ghroub,neon,bento,anbar').split(',');
const BRAND = { ballour: '#4F46E5', ghroub: '#E11D48', neon: '#00E5FF', bento: '#0F766E', anbar: '#D4A944', pro: '#F2B233' };
const errors = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror :: ${e.message.slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon/.test(m.text())) errors.push(`console :: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$/.test(r.url())) errors.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.setViewport({ width: 1440, height: 900 });
  const go = async (path) => { await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2800); };
  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);

  const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };
  const codes = [1, 2, 6].map((n) => gtin('62213' + String(n).padStart(7, '0')));
  const till = async () => {
    const pick = await page.$('.pos-picks .pick'); if (pick) { await pick.click(); await wait(1500); }
    const box = await page.$('#pos-scan');
    if (box) for (const c of codes) { await box.type(c); await page.keyboard.press('Enter'); await wait(600); }
    else {
      // a grid till: tap three products
      const tiles = await page.$$('.pos-grid button, .grid-tile, .pg-tile');
      for (const t of tiles.slice(0, 3)) { await t.click(); await wait(400); }
    }
  };
  const shot = async (name) => {
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name}: ${wide}px`);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  };
  const brand = async (look, mode) => {
    const st = await page.evaluate(async (b) => { const r = await fetch('/api/v1/settings/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return r.status; }, { look, mode, brand: BRAND[look], side: 'dark' });
    if (st !== 200) errors.push(`branding ${look}/${mode} -> ${st}`);
  };

  for (const look of LOOKS) {
    for (const mode of ['light', 'dark']) {
      await brand(look, mode);
      await go('/');
      const seen = await page.evaluate(() => `${document.documentElement.dataset.look}/${document.documentElement.dataset.theme}`);
      if (seen !== `${look}/${mode}`) errors.push(`asked ${look}/${mode}, the page shows ${seen}`);
      await shot(`${look}-${mode}-1-overview`);
      await go('/pos'); await till(); await wait(800);
      await shot(`${look}-${mode}-2-pos`);
      await go('/products'); await wait(600);
      await shot(`${look}-${mode}-3-products`);
    }
  }
  // the owner's picker, with every look in it
  await brand('ballour', 'light');
  await go('/settings/branding');
  const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]');
  if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); }
  await page.evaluate(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent.includes('شكل النظام')); h?.closest('.panel')?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -80); });
  await wait(600);
  await page.screenshot({ path: `${OUT}/picker.png` });
  // one person's own look, over the store's: picked in «حسابي», kept after a reload, and given back with «زي المحل»
  await go('/account'); await wait(600);
  await page.evaluate(() => { const h = [...document.querySelectorAll('.label')].find((x) => x.textContent.includes('شكل النظام عندي')); h?.scrollIntoView({ block: 'center' }); });
  await wait(400);
  await page.screenshot({ path: `${OUT}/account-looks.png` });
  const clickLook = (name) => page.evaluate((n) => { const b = [...document.querySelectorAll('.acc-look')].find((x) => x.textContent.includes(n)); b?.click(); return !!b; }, name);
  if (!(await clickLook('نيون'))) errors.push('no «نيون» card on the account page');
  await wait(1200);
  let mine = await page.evaluate(() => document.documentElement.dataset.look);
  if (mine !== 'neon') errors.push(`after picking «نيون» the page shows ${mine}`);
  await go('/'); mine = await page.evaluate(() => document.documentElement.dataset.look);
  if (mine !== 'neon') errors.push(`after a reload the page shows ${mine}, not the person's own neon`);
  await page.screenshot({ path: `${OUT}/account-own-neon-home.png` });
  await go('/account'); await clickLook('زي المحل'); await wait(1200);
  mine = await page.evaluate(() => document.documentElement.dataset.look);
  if (mine !== 'ballour') errors.push(`«زي المحل» shows ${mine}, not the store's ballour`);
  await brand('pro', 'light');
  await browser.close();
  fs.writeFileSync(`${OUT}/report.txt`, [`errors: ${errors.length}`, ...errors].join('\n'));
  console.log(`errors: ${errors.length}`); errors.slice(0, 20).forEach((e) => console.log(e));
})().catch((e) => { console.error(e); process.exit(1); });
