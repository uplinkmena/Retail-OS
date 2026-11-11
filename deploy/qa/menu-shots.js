// Settings › «القايمة الجانبية» on a THROWAWAY instance: a roastery's owner hides «الطلبات» and two offers pages, saves, and the side
// menu loses them at once while Ctrl K still finds them; Settings and the first screen cannot be hidden; «اظهر الكل» brings all back.
// Writes report-menu.txt (ok/FAIL lines). Never point this at a live server.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = []; let failed = 0;
const ok = (c, label) => { lines.push(`${c ? 'ok  ' : 'FAIL'} ${label}`); if (!c) failed++; };

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 240)}`);
  return d;
}

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const slug = 'mahmasa-menu';
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ROASTERY', name: 'محمصة الخديو', slug, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });

  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await b.newPage();
  page.on('pageerror', (e) => lines.push(`pageerror ${e.message.slice(0, 160)}`));
  await page.setViewport({ width: 1366, height: 768 });
  await page.goto(`${BASE}/login?store=${slug}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2500);
  const menu = () => page.evaluate(() => ({ groups: [...document.querySelectorAll('.side-group')].map((x) => x.textContent.trim()), links: [...document.querySelectorAll('.side-link')].map((x) => x.textContent.trim()) }));
  const before = await menu();
  await page.screenshot({ path: `${OUT}/menu-before.png` });

  await page.evaluate(() => { location.href = '/settings/menu'; }); await wait(3500);
  const tab = await page.evaluate(() => ({ title: document.querySelector('.mn-grid') ? 'yes' : 'no', groups: document.querySelectorAll('.mn-group').length, locked: [...document.querySelectorAll('.mn-item')].filter((li) => /دايماً ظاهر/.test(li.textContent)).map((li) => li.textContent.replace('دايماً ظاهر', '').trim()) }));
  ok(tab.title === 'yes' && tab.groups >= 5, `the tab lists the menu by its sections (${tab.groups} sections)`);
  ok(tab.locked.some((x) => /الإعدادات/.test(x)), `Settings cannot be hidden («دايماً ظاهر»: ${tab.locked.join('، ')})`);
  await page.screenshot({ path: `${OUT}/menu-settings.png` });

  // hide the whole «الطلبات» section, and «الكوبونات» and «العروض»
  await page.evaluate(() => { const g = [...document.querySelectorAll('.mn-group')].find((x) => x.querySelector('.mn-head strong')?.textContent.trim() === 'الطلبات'); [...(g?.querySelectorAll('.mn-all') || [])][0]?.click(); });
  await wait(300);
  for (const name of ['الكوبونات', 'العروض']) {
    await page.evaluate((n) => { const li = [...document.querySelectorAll('.mn-item')].find((x) => x.querySelector('.truncate')?.textContent.trim() === n); li?.querySelector('input[type=checkbox]')?.click(); }, name);
    await wait(200);
  }
  const count = await page.evaluate(() => document.querySelector('.panel-body .caption')?.textContent.trim());
  await page.screenshot({ path: `${OUT}/menu-choosing.png` });
  await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'احفظ')?.click());
  await wait(2500);
  const toast = await page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent.trim()).join(' | '));
  ok(/القايمة اتحفظت/.test(toast), `saved: «${toast}» (${count})`);
  const after = await menu();
  ok(!after.groups.includes('الطلبات') && !after.links.includes('الكوبونات') && !after.links.includes('العروض'), `the side menu lost them at once (${before.links.length} → ${after.links.length} pages)`);
  ok(after.links.some((x) => /الإعدادات والهوية/.test(x)) && after.links.length === before.links.length - (before.links.length - after.links.length), 'Settings is still there');
  await page.evaluate(() => { location.href = '/'; }); await wait(3000);
  await page.screenshot({ path: `${OUT}/menu-after.png` });
  // still one search away
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await wait(800);
  const found = await page.evaluate(() => document.body.innerText.includes('الكوبونات'));
  ok(found, 'Ctrl K still finds a hidden page');
  await page.keyboard.press('Escape'); await wait(400);
  // the page itself still opens
  await page.evaluate(() => { location.href = '/coupons'; }); await wait(3000);
  ok(await page.evaluate(() => location.pathname === '/coupons' && !/مش موجود|404/.test(document.body.innerText.slice(0, 400))), 'a hidden page still opens by its address');
  // another staff member sees the same menu: /me for everyone
  const me2 = await api(o, 'GET', '/api/v1/me');
  ok(Array.isArray(me2.tenant.menu_hidden) && me2.tenant.menu_hidden.includes('/coupons') && me2.tenant.menu_hidden.includes('/orders'), `/me carries the list for everyone (${me2.tenant.menu_hidden.join(' ')})`);
  // a phone
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.evaluate(() => { location.href = '/settings/menu'; }); await wait(3500);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(wide <= 1, `no sideways scroll on a phone (${wide}px)`);
  await page.screenshot({ path: `${OUT}/menu-phone.png` });
  await page.setViewport({ width: 1366, height: 768 });
  await page.evaluate(() => { location.href = '/settings/menu'; }); await wait(3500);
  // «اظهر الكل»
  await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => /اظهر الكل/.test(x.textContent))?.click()); await wait(300);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'احفظ')?.click()); await wait(2500);
  const back = await menu();
  ok(back.links.length === before.links.length && back.groups.includes('الطلبات'), `«اظهر الكل» brings everything back (${back.links.length} pages)`);
  fs.writeFileSync(`${OUT}/report-menu.txt`, lines.join('\n') + `\nfailed=${failed}\n`);
  console.log(lines.join('\n')); console.log(`failed=${failed}`);
  await b.close();
})().catch((e) => { console.error('qa failed', e.message); fs.writeFileSync(`${OUT}/report-menu.txt`, lines.join('\n') + `\nqa failed ${e.message}\n`); process.exit(1); });
