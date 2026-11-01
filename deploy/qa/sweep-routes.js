// Visits every page an owner sees in the sidebar, for a few kinds of shop, on a THROWAWAY instance (run it with EDITION=desktop to see
// the Windows program), and writes down every page that broke: a request the server refused or failed, an error in the page, a screen
// that showed its error box. Opening the administration section goes through the owner's-password box like a person would.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const STORES = [['ROASTERY', 'محمصة الخديو', 'qa-roast'], ['ELECTRONICS', 'موبايلات النور', 'qa-mobiles'], ['SUPERMARKET', 'ماركت الياسمين', 'qa-market']];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];
const say = (s) => { report.push(s); console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
setTimeout(() => { say('TIME UP: stopped after 22 minutes'); process.exit(2); }, 22 * 60000).unref();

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
  for (const [template, name, slug] of STORES) {
    if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${slug}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template, name, slug, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'محمد', username: 'owner', phone: '01000000001', password: PW1 } });
    const o = {};
    try { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
    catch { await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); }
  }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  let total = 0, broken = 0;
  for (const [template, , slug] of STORES) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    let seen = [];
    page.on('response', async (r) => {
      const u = r.url(); if (!u.includes('/api/') || r.status() < 400) return;
      let t = ''; try { t = (await r.text()).slice(0, 300); } catch {}
      seen.push(`${r.request().method()} ${u.replace(BASE, '')} -> ${r.status()} ${t}`);
    });
    page.on('pageerror', (e) => seen.push('PAGE ERROR: ' + e.message.slice(0, 300)));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) seen.push('console.error: ' + m.text().slice(0, 240)); });

    await page.goto(`${BASE}/login?store=${slug}`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(1500);
    await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);

    // every group of the sidebar open, then every link in it
    for (let i = 0; i < 12; i++) { const b = await page.$('.side-group[aria-expanded="false"]'); if (!b) break; await b.click(); await wait(150); }
    const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('aside a[href^="/"], nav a[href^="/"]')].map((a) => a.getAttribute('href')).filter((h) => h && !h.startsWith('/s/') && !h.startsWith('/platform')))]);
    say(`\n== ${template} (${slug}): ${links.length} pages`);
    for (const href of links) {
      seen = [];
      const clicked = await page.evaluate((h) => { const a = [...document.querySelectorAll('aside a[href], nav a[href]')].find((x) => x.getAttribute('href') === h); if (a) { a.click(); return true; } return false; }, href);
      if (!clicked) await page.goto(BASE + href, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined);
      await wait(1900);
      // the owner's-password box, the way a person meets it
      const locked = await page.evaluate(() => [...document.querySelectorAll('.ui-modal, [role=dialog]')].some((m) => m.textContent.includes('الإدارة مقفولة')));
      if (locked) {
        const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]');
        if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(1800); }
        say(`   ${href}: the owner's-password box asked${(await page.evaluate(() => location.pathname)) === href.split('?')[0] ? ' and opened it' : ' and did NOT open it'}`);
      }
      const shown = await page.evaluate(() => {
        const err = document.querySelector('.ui-error');
        const alerts = [...document.querySelectorAll('.ui-alert.danger, .ui-alert[class*="danger"]')].map((a) => a.textContent.trim().replace(/\s+/g, ' ').slice(0, 160));
        return { err: err ? err.textContent.trim().replace(/\s+/g, ' ').slice(0, 160) : '', alerts };
      });
      const bad = seen.filter((s) => !/-> 401 /.test(s));
      total++;
      if (bad.length || shown.err || shown.alerts.length) {
        broken++;
        say(`   BROKEN ${href}`);
        if (shown.err) say(`      error box: ${shown.err}`);
        for (const a of shown.alerts) say(`      alert: ${a}`);
        for (const s of bad.slice(0, 6)) say(`      ${s}`);
        await page.screenshot({ path: `${OUT}/${slug}${href.replace(/\W+/g, '_')}.png` }).catch(() => undefined);
      }
    }
    await ctx.close();
  }
  await browser.close();
  say(`\npages: ${total}, broken: ${broken}`);
  process.exit(0);
})().catch((e) => { console.error(e); say('FAILED ' + e.message); process.exit(1); });
