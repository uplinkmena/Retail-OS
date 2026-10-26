// Visual QA for free trials against a THROWAWAY instance (never live). Two steps, run by the shell runner:
//   node trial-shots.js seed   → makes a store for the welcome link and prints {tenant, owner, slug}
//   node trial-shots.js shots  → (after the runner wrote a welcome link into the test database) captures the
//                                welcome page, the trial chip, the closed-trial screen and the console's trials page.
// The chip and the closed screen are shown by answering /me with a trial in the browser: a real trial needs Control.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const SLUG = 'trial-qa-market';
const PW = 'Qa-Owner-Pass-9';
const errors = [], notes = [];
async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}

async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const r = await api(p, 'POST', '/api/v1/platform/tenants', { template: 'SUPERMARKET', name: 'سوبر ماركت النور', slug: SLUG, phone: '+201011112222',
    branch: { name: 'الفرع الرئيسي', city: 'الإسكندرية' }, owner: { name: 'أحمد محمد', username: '01011112222', phone: '+201011112222' } });
  console.log(JSON.stringify({ tenant: r.tenant.id, owner: r.owner.id, slug: r.tenant.slug }));
}

async function shots() {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, me) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED|favicon|status of 410/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 300)}`); });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900 });
    if (me) {
      await page.setRequestInterception(true);
      page.on('request', async (req) => {
        if (!/\/api\/v1\/me$/.test(req.url())) return req.continue();
        try {
          const r = await fetch(req.url(), { headers: { cookie: (await page.cookies()).map((c) => `${c.name}=${c.value}`).join('; '), origin: BASE } });
          const j = await r.json(); j.trial = me;
          req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(j) });
        } catch { req.continue(); }
      });
    }
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2600));
    return page;
  }
  async function shot(page, name, w) {
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }).catch(() => undefined);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, textarea')].filter((e) => {
      if (e.closest('[aria-hidden="true"]') || e.type === 'hidden' || e.offsetParent === null) return false;
      return !(e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent.trim() || (e.id && document.querySelector(`label[for="${e.id}"]`)) || e.closest('label') || e.getAttribute('placeholder'));
    }).length);
    if (unnamed) notes.push(`unnamed controls ${name}: ${unnamed}`);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png` });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = process.env.TOKEN;
  // the welcome link, on a phone — as it arrives from WhatsApp
  const c1 = await browser.createBrowserContext();
  let p = await open(c1, `/welcome?t=${T}`, 390);
  await shot(p, 't01_welcome', 390);
  await p.type('input[autocomplete="new-password"]', PW);
  const ins = await p.$$('input[autocomplete="new-password"]'); await ins[1].type(PW);
  await shot(p, 't02_welcome_filled', 390);
  await Promise.all([p.waitForNavigation({ timeout: 15000 }).catch(() => undefined), p.click('button[type=submit]')]);
  await wait(2500);
  notes.push(`after welcome: ${await p.evaluate(() => location.pathname)}`);
  await p.close();
  // the same link again: used
  p = await open(c1, `/welcome?t=${T}`, 390); await shot(p, 't03_welcome_used', 390); await p.close();
  // signed in (the welcome set the cookie): the chip near the end, then the closed screen
  const soon = { trial: true, locked: false, days_left: 2, expires_at: new Date(Date.now() + 2 * 86400000).toISOString(), mode: 'full', subscribe_url: 'https://wa.me/201000000000?text=x' };
  p = await open(c1, '/', 1440, soon); await shot(p, 't04_trial_chip', 1440); await p.close();
  p = await open(c1, '/', 390, soon); await shot(p, 't05_trial_chip', 390); await p.close();
  const ended = { ...soon, locked: true, days_left: -1, mode: 'suspended' };
  p = await open(c1, '/', 1440, ended); await shot(p, 't06_trial_ended', 1440); await p.close();
  p = await open(c1, '/', 390, ended); await shot(p, 't07_trial_ended', 390); await p.close();
  await c1.close();
  // the console's trials page
  const c2 = await browser.createBrowserContext();
  p = await open(c2, '/platform/login', 1440);
  await p.type('input[type=email]', process.env.QA_EMAIL); await p.type('input[type=password]', process.env.QA_PASSWORD);
  await Promise.all([p.waitForNavigation({ timeout: 15000 }).catch(() => undefined), p.click('button[type=submit]')]); await wait(1500); await p.close();
  p = await open(c2, '/platform/trials', 1440); await shot(p, 't08_console_trials', 1440); await p.close();
  await c2.close();
  await browser.close();
  const report = [...notes, '', `errors: ${errors.length}`, ...errors].join('\n');
  fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
}

(process.argv[2] === 'seed' ? seed() : shots()).catch((e) => { console.error(e); process.exit(1); });
