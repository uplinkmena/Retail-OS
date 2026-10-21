// Visual QA for the UPLINKO rebrand + platform logo, against a THROWAWAY instance (never live).
// Sets the platform logo, makes one store with its own logo and one without, then captures every place the
// platform brand shows next to the places a store's own logo must still win.
// docker run --rm --network retail-qa -e BASE=http://retail-cand:3000 -e QA_EMAIL=… -e QA_PASSWORD=… \
//   -v $PWD/deploy/qa:/qa:ro -v /path/logo.webp:/logo.webp:ro -v $PWD/qa-shots:/out \
//   --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/brand-shots.js
const fs = require('fs');
const zlib = require('zlib');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const errors = [], notes = [];

function png(rgb1, rgb2, size = 256) {
  const row = (y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => (y < size * 0.62 ? rgb1 : rgb2)).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, (_, y) => row(y)));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function api(jar, method, path, body, raw) {
  const headers = { Origin: BASE, Cookie: jar.c || '' };
  if (raw) headers['Content-Type'] = raw.type; else headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: raw ? raw.data : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`);
  return d;
}

async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const b = await api(p, 'POST', '/api/v1/platform/settings/branding/logo', null, { data: fs.readFileSync('/logo.webp'), type: 'image/webp' });
  notes.push(`platform logo set: ${b.logo_url}`);
  const stores = [
    { template: 'SUPERMARKET', name: 'ماركت الياسمين', slug: 'yasmin-market', look: 'wardiya', logo: true },
    { template: 'ROASTERY', name: 'محمصة البركة', slug: 'baraka-roastery', look: 'souq', logo: false },
  ];
  for (const s of stores) {
    const free = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${s.slug}`);
    if (free.ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: s.template, name: s.name, slug: s.slug, look: s.look, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'إبراهيم ناجي', username: 'owner', phone: '01000000001', password: PW1 } });
    const o = {};
    try { await api(o, 'POST', '/api/v1/auth/login', { store: s.slug, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
    catch { await api(o, 'POST', '/api/v1/auth/login', { store: s.slug, username: 'owner', password: PW2 }); }
    // the store's own logo: a two-band square that is obviously not the platform's
    if (s.logo) await api(o, 'POST', '/api/v1/settings/branding/logo', null, { data: png([220, 38, 38], [250, 204, 21]), type: 'image/png' });
    for (const m of ['crm', 'whatsapp', 'online_store', 'pickup', 'kiosk']) await api(o, 'PUT', `/api/v1/modules/${m}`, { enabled: true }).catch(() => undefined);
  }
  return stores;
}

(async () => {
  const stores = await seed();
  const brand = await (await fetch(BASE + '/api/v1/brand')).json();
  notes.push(`/api/v1/brand -> ${JSON.stringify(brand)}`);
  for (const u of ['/brand/icon/sm.webp', '/brand/icon/md.webp', '/app.webmanifest', '/api/v1/shop/yasmin-market/manifest.webmanifest', '/api/v1/shop/baraka-roastery/manifest.webmanifest']) {
    const r = await fetch(BASE + u, { redirect: 'manual' });
    const body = /manifest/.test(u) ? JSON.stringify((await r.json()).icons) : `${(await r.arrayBuffer()).byteLength} bytes`;
    notes.push(`${u} -> ${r.status} ${r.headers.get('content-type')} ${body}`);
  }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 300)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900 });
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined);
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 15000 }).catch(() => undefined);
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1500));
    await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined);
    return page;
  }
  async function shot(ctx, path, w, name, full = false) {
    const page = await open(ctx, path, w);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const icon = await page.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute('href'));
    const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
    if (broken.length) errors.push(`broken image on ${name}: ${broken.join(', ')}`);
    const text = await page.evaluate(() => document.body.innerText);
    if (/UPLINK(?!O)/.test(text)) errors.push(`old name still on ${name}: ${(text.match(/.{0,40}UPLINK(?!O).{0,40}/) || [''])[0]}`);
    notes.push(`${name}: favicon=${icon}`);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: full });
    await page.close();
  }
  async function login(ctx, path, fill) {
    const page = await open(ctx, path, 1440);
    await fill(page);
    await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 });
    await page.close();
  }

  const pc = await browser.createBrowserContext();
  await shot(pc, '/platform/login', 1440, '01_platform_login');
  await login(pc, '/platform/login', async (pg) => { await pg.type('input[type=email]', process.env.QA_EMAIL); await pg.type('input[type=password]', process.env.QA_PASSWORD); });
  await shot(pc, '/platform', 1440, '02_platform_overview');
  await shot(pc, '/platform/settings', 1440, '03_platform_settings');
  await shot(pc, '/platform/global-catalog', 1440, '04_platform_catalog');
  await pc.close();

  const anon = await browser.createBrowserContext();
  await shot(anon, '/login', 1440, '05_staff_login');
  await shot(anon, '/login', 390, '05_staff_login');
  await shot(anon, '/login?store=yasmin-market', 1440, '06_staff_login_store_logo');
  await shot(anon, '/kiosk', 1024, '07_kiosk_setup');
  await shot(anon, '/s/yasmin-market', 390, '08_shop_with_store_logo');
  await shot(anon, '/s/baraka-roastery', 390, '09_shop_without_logo');
  await anon.close();

  for (const s of stores) {
    const ctx = await browser.createBrowserContext();
    await login(ctx, `/login?store=${s.slug}`, async (pg) => { await pg.type('input[autocomplete=username]', 'owner'); await pg.type('input[type=password]', PW2); });
    const tag = s.logo ? 'store_logo' : 'no_logo';
    await shot(ctx, '/', 1440, `10_backoffice_${tag}`);
    if (s.logo) {
      await shot(ctx, '/', 390, `10_backoffice_${tag}`);
      await shot(ctx, '/whatsapp', 1440, '11_whatsapp_uplinko_wa');
      await shot(ctx, '/settings/catalog', 1440, '12_settings_catalog');
      await shot(ctx, '/pos', 1440, '13_pos');
      await shot(ctx, '/settings/branding', 1440, '14_store_branding_untouched');
    }
    await ctx.close();
  }

  // the same console in English
  const en = await browser.createBrowserContext();
  const lp = await en.newPage(); await lp.goto(BASE + '/platform/login', { waitUntil: 'domcontentloaded' }); await lp.evaluate(() => localStorage.setItem('ros.locale', 'en')); await lp.close();
  await login(en, '/platform/login', async (pg) => { await pg.type('input[type=email]', process.env.QA_EMAIL); await pg.type('input[type=password]', process.env.QA_PASSWORD); });
  await shot(en, '/platform/settings', 1440, '15_platform_settings_en');
  await en.close();

  await browser.close();
  fs.writeFileSync(`${OUT}/report.txt`, [...notes, '', `errors: ${errors.length}`, ...errors].join('\n'));
  console.log([...notes, '', `errors: ${errors.length}`, ...errors].join('\n'));
})().catch((e) => { console.error(e); process.exit(1); });
