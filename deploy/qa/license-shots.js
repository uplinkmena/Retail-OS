// Pictures of the licence screens, for the owner's review (run by activation-int.sh with SHOTS=<dir>, on its throwaway systems):
// the PC's «الترخيص» page and the banner, and UPLINKO Control's licence page with its PCs. NAME says which moment it is.
const fs = require('fs');
const puppeteer = require('puppeteer');
const ROS = process.env.ROS || 'http://act-ros:3000', UCC = process.env.UCC || 'http://act-ucc:3000';
const OUT = process.env.OUT || '/out', NAME = process.env.NAME || 'x', LID = process.env.LID || '';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const errs = [];
  // the PC: the owner signs in, the first screen (banner) and Settings › الترخيص
  {
    const ctx = await b.createBrowserContext(); const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('ros ' + e.message.slice(0, 160)));
    await p.setViewport({ width: 1366, height: 860 });
    await p.goto(`${ROS}/login?store=shop`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(2500);
    await p.type('input[autocomplete=username]', '01011112222').catch(() => undefined);
    await p.type('input[type=password]', 'Owner-Pass-2026').catch(() => undefined);
    await p.click('button[type=submit]').catch(() => undefined);
    await p.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2500);
    await p.screenshot({ path: `${OUT}/${NAME}-pc-home.png` });
    await p.goto(`${ROS}/settings/license`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(3000);
    // «الإدارة مقفولة»: the owner's password opens Settings for a quarter of an hour
    if (await p.$('.ui-modal input[type=password]')) {
      await p.type('.ui-modal input[type=password]', 'Owner-Pass-2026');
      await p.evaluate(() => { const b = [...document.querySelectorAll('.ui-modal button')].find((x) => /افتح/.test(x.textContent || '')); b?.click(); });
      await wait(2500);
    }
    await p.screenshot({ path: `${OUT}/${NAME}-pc-license.png`, fullPage: true });
    await ctx.close();
  }
  // UPLINKO Control: the licence, its PCs tab
  if (LID) {
    const ctx = await b.createBrowserContext(); const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('ucc ' + e.message.slice(0, 160)));
    await p.setViewport({ width: 1440, height: 900 });
    await p.goto(`${UCC}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(2000);
    await p.type('input[type=email], input[autocomplete=username]', 'admin@uplink.local').catch(() => undefined);
    await p.type('input[type=password]', process.env.APW || '').catch(() => undefined);
    await p.click('button[type=submit]').catch(() => undefined); await wait(3000);
    await p.goto(`${UCC}/licenses/${LID}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(2500);
    // the PCs tab
    await p.evaluate(() => { const t = [...document.querySelectorAll('[role=tab], .ui-tab')].find((x) => /الأجهزة|التنصيبات|أجهزة/.test(x.textContent || '')); t?.click(); });
    // the rows come in with a short animation; the picture is the screen as the operator sees it, scrolled to the PCs
    await wait(3500);
    await p.evaluate(() => { document.querySelector('.panel-head h2')?.closest('section')?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90); });
    await wait(800);
    await p.screenshot({ path: `${OUT}/${NAME}-control-pcs.png` });
    await ctx.close();
  }
  console.log(`shots ${NAME}: ${errs.length ? errs.join(' | ') : 'no page errors'}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
