// «صورة احترافية» for every trade (run after decor-seed.js, on a THROWAWAY instance): the gym store dressed in each of the 22 decors
// with its first professional photo — the first screen of each, a login per kind of trade, the phone, and Settings › الشكل والهوية
// with the picker and one picture of the owner's own uploaded the way Settings does it.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const SLUG = 'power-gym', PW = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
(async () => {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const p = await b.newPage();
  p.on('pageerror', (e) => errors.push(`pageerror ${e.message.slice(0, 160)}`));
  p.on('response', (r) => { if (/\.webp/.test(r.url()) && r.status() >= 400) errors.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
  await p.setViewport({ width: 1440, height: 900 });
  const go = async (path, ms = 2800) => { await p.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(ms); };
  const login = async () => {
    await go(`/login?store=${SLUG}`, 2200);
    await p.type('input[autocomplete=username]', 'owner'); await p.type('input[type=password]', PW); await p.click('button[type=submit]');
    await p.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(1500);
  };
  const branding = async (x) => {
    const st = await p.evaluate(async (y) => (await fetch('/api/v1/settings/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(y) })).status, x);
    if (st !== 200) errors.push(`branding ${JSON.stringify(x)} -> ${st}`);
  };
  await login();
  const s = await p.evaluate(async () => (await fetch('/api/v1/settings')).json());
  const decors = Array.isArray(s.decors) ? s.decors.map((d) => [d.key, d]) : Object.entries(s.decors || {});
  const logins = new Set(['gym', 'roastery', 'market', 'kids', 'oud', 'wedding']);
  for (const [k, d] of decors) {
    await branding({ look: 'nashat', mode: d.mode, brand: d.brand, side: 'dark', decor: k, hero: 'photo', hero_pick: 0 });
    await go('/', 3200);
    await p.evaluate(() => window.scrollTo(0, 0));
    const shown = await p.evaluate(() => !!document.querySelector('.page-head.hero-photo .hero-photo-img'));
    if (!shown) errors.push(`no photo on the first screen: ${k}`);
    await p.screenshot({ path: `${OUT}/home-${k}.png`, clip: { x: 0, y: 0, width: 1440, height: 470 } });
    if (logins.has(k)) {
      await p.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined));
      await go(`/login?store=${SLUG}`, 3200);
      await p.screenshot({ path: `${OUT}/login-${k}.png` });
      await login();
    }
  }
  // the phone, on the roastery's second photo
  const ro = (decors.find(([k]) => k === 'roastery') || [])[1] || { mode: 'light', brand: '#8B4513' };
  await branding({ look: 'nashat', mode: ro.mode, brand: ro.brand, side: 'dark', decor: 'roastery', hero: 'photo', hero_pick: 1 });
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await go('/', 3200);
  await p.screenshot({ path: `${OUT}/phone-roastery.png` });
  await p.setViewport({ width: 1440, height: 900 });
  // the owner's own picture: uploaded the way Settings uploads it (a photo taken from the program itself), then Settings
  const up = await p.evaluate(async () => {
    // a picture made here, the size of a phone photo: a warm gradient with the shop's name on it
    const c = document.createElement('canvas'); c.width = 1600; c.height = 900;
    const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 1600, 900);
    gr.addColorStop(0, '#3b1d0e'); gr.addColorStop(0.55, '#a0522d'); gr.addColorStop(1, '#f4c27a'); g.fillStyle = gr; g.fillRect(0, 0, 1600, 900);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${0.04 + (i % 5) * 0.02})`; g.beginPath(); g.arc((i * 211) % 1600, (i * 137) % 900, 30 + (i % 7) * 18, 0, 7); g.fill(); }
    g.fillStyle = '#fff'; g.font = 'bold 120px sans-serif'; g.fillText('PHOTO', 520, 500);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85)); const src = 'canvas';
    const r = await fetch('/api/v1/settings/branding/hero-photos', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-File-Name': 'my-shop.jpg' }, body: blob });
    return { status: r.status, src, type: blob.type, size: blob.size, body: r.status === 200 ? '' : (await r.text()).slice(0, 200) };
  });
  if (up.status !== 200) errors.push(`own picture upload -> ${JSON.stringify(up)}`);
  await go('/settings/branding', 3500);
  await p.evaluate(() => document.querySelector('.hero-pick')?.scrollIntoView({ block: 'start' }));
  await p.evaluate(() => window.scrollBy(0, -80));
  await wait(1200);
  await p.screenshot({ path: `${OUT}/settings-picker.png` });
  await go('/', 3200);
  await p.screenshot({ path: `${OUT}/home-own.png`, clip: { x: 0, y: 0, width: 1440, height: 470 } });
  fs.writeFileSync(`${OUT}/report-hero.txt`, errors.length ? errors.join('\n') : 'no errors');
  console.log(`hero shots: ${decors.length} decors; ${errors.length ? errors.join(' | ') : 'no errors'}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
