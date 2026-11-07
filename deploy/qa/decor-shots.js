// «شكل نشاطك» on the two stores seeded by decor-seed.js: the boutique and the gym, each on its first screen, the till, the
// products and the login, light and dark; the settings with the decor picker; then every decor in turn on the boutique's first
// screen (the gallery). The look is switched the way an owner switches it (PUT /api/v1/settings/branding). Page errors, refused
// calls, sideways scroll and a page that does not show the decor it was asked for are written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW2 = 'Qa-Owner-Pass-2';
const ONLY = process.env.ONLY || '';
const seed = JSON.parse(fs.readFileSync(`${OUT}/seed.json`, 'utf8'));
// key, the side it starts on, its colour (web/src/ui/decor/decors.ts)
const DECORS = [['boutique', 'light', '#B0174F'], ['gym', 'dark', '#FF6A13'], ['market', 'light', '#15803D'], ['roastery', 'light', '#8B4513'], ['tech', 'light', '#2563EB'],
  ['beauty', 'light', '#9D3D74'], ['barber', 'light', '#B3261E'], ['diner', 'light', '#C2410C'], ['sweets', 'light', '#C2255C'], ['kids', 'light', '#FFB020'], ['wedding', 'light', '#7A1E48'],
  ['laundry', 'light', '#0E7490'], ['bakery', 'light', '#B45309'], ['oud', 'dark', '#D4A944'], ['garage', 'dark', '#FACC15'], ['library', 'light', '#1E3A8A'], ['pets', 'light', '#0F766E'],
  ['blueprint', 'light', '#EA580C'], ['atelier', 'light', '#7F1D1D'], ['press', 'light', '#D6006F'], ['shop', 'light', '#4F46E5'], ['mall', 'light', '#1F4E8C']];
const PICS = {
  shirt: '<path d="M15 4l6 2v5h-3v8a1 1 0 0 1 -1 1h-10a1 1 0 0 1 -1 -1v-8h-3v-5l6 -2a3 3 0 0 0 6 0"/>',
  dress: '<path d="M9.5 3l.6 4.2"/><path d="M14.5 3l-.6 4.2"/><path d="M10.1 7.2l-.6 3.8l-3.5 9h12l-3.5 -9l-.6 -3.8z"/><path d="M9.5 11h5"/>',
  jacket: '<path d="M16 3l-4 5l-4 -5"/><path d="M12 19a2 2 0 0 1 -2 2h-4a2 2 0 0 1 -2 -2v-8.172a2 2 0 0 1 .586 -1.414l.828 -.828a2 2 0 0 0 .586 -1.414v-2.172a1 1 0 0 1 1 -1h10a1 1 0 0 1 1 1v2.172a2 2 0 0 0 .586 1.414l.828 .828a2 2 0 0 1 .586 1.414v8.172a2 2 0 0 1 -2 2h-4a2 2 0 0 1 -2 -2"/><path d="M20 13h-3a1 1 0 0 0 -1 1v2a1 1 0 0 0 1 1h3"/><path d="M4 17h3a1 1 0 0 0 1 -1v-2a1 1 0 0 0 -1 -1h-3"/><path d="M12 19v-11"/>',
  shoe: '<path d="M4 6h5.426a1 1 0 0 1 .863 .496l1.064 1.823a3 3 0 0 0 1.896 1.407l4.677 1.114a4 4 0 0 1 3.074 3.89v2.27a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10a1 1 0 0 1 1 -1"/><path d="M14 13l1 -2"/><path d="M8 18v-1a4 4 0 0 0 -4 -4h-1"/><path d="M10 12l1.5 -3"/>',
  handbag: '<path d="M5.5 9h13l-1.2 10.2a1 1 0 0 1 -1 .8h-8.6a1 1 0 0 1 -1 -.8z"/><path d="M9 9v-1.5a3 3 0 0 1 6 0v1.5"/><path d="M9.5 13h5"/>',
  tie: '<path d="M12 22l4 -4l-2.5 -11l.993 -2.979a.79 .79 0 0 0 -.25 -.837a3.5 3.5 0 0 0 -4.486 0a.79 .79 0 0 0 -.25 .837l.993 2.979l-2.5 11z"/><path d="M10.5 7h3l5 5.5"/>',
  sunglasses: '<path d="M8 4h-2l-3 10"/><path d="M16 4h2l3 10"/><path d="M10 16h4"/><path d="M21 16.5a3.5 3.5 0 0 1 -7 0v-2.5h7v2.5"/><path d="M10 16.5a3.5 3.5 0 0 1 -7 0v-2.5h7v2.5"/>',
};
const errors = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror :: ${e.message.slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon|404/.test(m.text())) errors.push(`console :: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$|pos\/scan|pos\/search|images/.test(r.url())) errors.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.setViewport({ width: 1440, height: 900 });
  const go = async (path, ms = 2600) => { await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(ms); };
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(1800); } };
  const login = async (slug) => {
    await page.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined)).catch(() => undefined);
    await go(`/login?store=${slug}`, 2200);
    await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);
  };
  const branding = async (b) => {
    const st = await page.evaluate(async (x) => { const r = await fetch('/api/v1/settings/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(x) }); return r.status; }, b);
    if (st !== 200) errors.push(`branding ${JSON.stringify(b)} -> ${st}`);
  };
  const shot = async (name, want) => {
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    await wait(300);
    const seen = await page.evaluate(() => `${document.documentElement.dataset.look}/${document.documentElement.dataset.decor || '-'}/${document.documentElement.dataset.theme}`);
    if (want && seen !== want) errors.push(`${name}: asked ${want}, the page shows ${seen}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name}: ${wide}px`);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  };
  const openTill = async (codes) => {
    await go('/pos', 2400);
    const pick = await page.$('.pos-picks .pick'); if (pick) { await pick.click(); await wait(1600); }
    const cards = await page.$$('.grid-card');
    if (cards.length) { for (const c of cards.slice(0, 3)) { await c.click(); await wait(350); } return; }
    const box = await page.$('#pos-scan');
    if (box) for (const c of codes) { await box.type(c); await page.keyboard.press('Enter'); await wait(700); }
  };

  /* ---------- the boutique ---------- */
  if (!ONLY || ONLY.includes('boutique')) {
    await login('boutique-noor');
    // its clothes get pictures, drawn here and sent as PNG
    const sent = await page.evaluate(async (pics, PICS) => {
      let ok = 0;
      for (const p of pics) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="${p.bg}"/><ellipse cx="300" cy="640" rx="170" ry="22" fill="#000" fill-opacity=".06"/><circle cx="300" cy="380" r="215" fill="#FFFFFF" fill-opacity=".5"/><g transform="translate(300 380) scale(14) translate(-12 -12)" fill="none" stroke="#2A2320" stroke-width=".8" stroke-linecap="round" stroke-linejoin="round">${PICS[p.kind]}</g></svg>`;
        const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
        const c = document.createElement('canvas'); c.width = 600; c.height = 800; c.getContext('2d').drawImage(img, 0, 0);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const r = await fetch(`/api/v1/products/${p.id}/images?primary=1`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob });
        if (r.ok) ok++;
      }
      return ok;
    }, seed['boutique-noor'].pics, PICS);
    if (sent !== seed['boutique-noor'].pics.length) errors.push(`pictures: ${sent} of ${seed['boutique-noor'].pics.length}`);
    const codes = [1, 2, 3].map((n) => gtin('62219' + String(n).padStart(7, '0')));
    await branding({ look: 'nashat', mode: 'light', brand: '#B0174F', side: 'dark', decor: null });
    await go('/'); await shot('b1-home-light', 'nashat/boutique/light');
    await openTill(codes); await shot('b2-till-light', 'nashat/boutique/light');
    await go('/products'); await shot('b3-products-light', 'nashat/boutique/light');
    await go('/settings/branding'); await unlock(); await wait(600); await shot('b4-settings-light', 'nashat/boutique/light');
    await page.evaluate(() => { const h = [...document.querySelectorAll('h3')].find((x) => x.textContent.includes('الديكور')); h?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90); });
    await wait(500); await page.screenshot({ path: `${OUT}/b5-settings-decors.png` });
    await branding({ look: 'nashat', mode: 'dark', brand: '#B0174F', side: 'dark', decor: null });
    await go('/'); await shot('b6-home-dark', 'nashat/boutique/dark');
    await openTill(codes); await shot('b7-till-dark', 'nashat/boutique/dark');
    await branding({ look: 'nashat', mode: 'light', brand: '#B0174F', side: 'dark', decor: null });
    await page.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST' })).catch(() => undefined);
    await go('/login?store=boutique-noor', 2600); await shot('b8-login-light', 'nashat/boutique/light');
  }

  /* ---------- the gym ---------- */
  if (!ONLY || ONLY.includes('gym')) {
    await login('power-gym');
    const codes = [1, 2, 6].map((n) => gtin('62218' + String(n).padStart(7, '0')));
    await branding({ look: 'nashat', mode: 'dark', brand: '#FF6A13', side: 'dark', decor: null });
    await go('/'); await shot('g1-home-dark', 'nashat/gym/dark');
    await openTill(codes); await shot('g2-till-dark', 'nashat/gym/dark');
    await go('/products'); await shot('g3-products-dark', 'nashat/gym/dark');
    await branding({ look: 'nashat', mode: 'light', brand: '#FF6A13', side: 'dark', decor: null });
    await go('/'); await shot('g4-home-light', 'nashat/gym/light');
    await openTill(codes); await shot('g5-till-light', 'nashat/gym/light');
    await branding({ look: 'nashat', mode: 'dark', brand: '#FF6A13', side: 'dark', decor: null });
    await page.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST' })).catch(() => undefined);
    await go('/login?store=power-gym', 2600); await shot('g6-login-dark', 'nashat/gym/dark');
  }

  /* ---------- every decor, on the boutique's first screen ---------- */
  if (!ONLY || ONLY.includes('gallery')) {
    await login('boutique-noor');
    let i = 0;
    for (const [k, mode, brand] of DECORS) {
      i++;
      await branding({ look: 'nashat', mode, brand, side: 'dark', decor: k === 'boutique' ? null : k });
      await go('/', 2200);
      await shot(`z${String(i).padStart(2, '0')}-${k}`, `nashat/${k}/${mode}`);
    }
    await branding({ look: 'nashat', mode: 'light', brand: '#B0174F', side: 'dark', decor: null });
  }

  fs.writeFileSync(`${OUT}/report.txt`, errors.length ? errors.join('\n') : 'no errors');
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
