// «نسيت كلمة السر؟» on the Windows program's login page (candidate with EDITION=desktop on a THROWAWAY database): the link under the
// form, the code box, a wrong code refused with its reason, the right code (the licence text the candidate was activated with,
// handed in through LIC) opening the password step, and a login with the new password.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const LIC = process.env.LIC || '';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500); };
  const btn = async (label) => { const h = await page.evaluateHandle((l) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === l && !b.disabled), label); return h && h.asElement(); };
  const modalText = () => page.evaluate(() => document.querySelector('.ui-modal, [role=dialog]')?.textContent?.replace(/\s+/g, ' ').trim() || '');

  await go('/login');
  say(`single shop: ${await page.evaluate(() => !document.querySelector('input[autocomplete=organization]'))}`);
  say(`forgot link: ${await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('نسيت كلمة السر')))}`);
  await page.screenshot({ path: `${OUT}/1-login.png` });

  const link = await btn('نسيت كلمة السر؟');
  if (link) { await link.click(); await wait(800); }
  await page.screenshot({ path: `${OUT}/2-code-box.png` });

  const box = await page.$('.ui-modal textarea, [role=dialog] textarea');
  if (box) { await box.type('ABCDE-12345-NOPE'); }
  const ok = await btn('تأكيد');
  if (ok) { await ok.click(); await wait(2000); }
  say(`wrong code: ${(await modalText()).slice(0, 220)}`);
  await page.screenshot({ path: `${OUT}/3-wrong-code.png` });

  if (LIC && box) {
    await box.click({ clickCount: 3 }); await page.keyboard.press('Backspace');
    await box.type(LIC); await wait(300);
    const ok2 = await btn('تأكيد');
    if (ok2) { await ok2.click(); await wait(2500); }
    say(`right code: ${(await modalText()).slice(0, 220)}`);
    await page.screenshot({ path: `${OUT}/4-password-step.png` });
    const pw = await page.$$('.ui-modal input[type=password], [role=dialog] input[type=password]');
    if (pw.length >= 2) { await pw[0].type('New-Pass-2026'); await pw[1].type('New-Pass-2026'); await wait(300); }
    const change = await btn('غيّر كلمة السر');
    if (change) { await change.click(); await wait(2500); }
    say(`after change: toast=${await page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((t) => t.textContent.trim()).join(' | '))} username=${await page.$eval('input[autocomplete=username]', (i) => i.value).catch(() => '')}`);
    await page.screenshot({ path: `${OUT}/5-changed.png` });
    await page.type('input[type=password]', 'New-Pass-2026');
    await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);
    say(`signed in with the new password: ${await page.evaluate(() => !/login/.test(location.pathname))}`);
    await page.screenshot({ path: `${OUT}/6-signed-in.png` });
  } else say('no LIC given: the right-code path was not tried');
  say(errs.length ? `errors:\n${errs.join('\n')}` : 'no page errors');
  await browser.close();
  process.exit(0);
})().catch((e) => { console.error(e); say('FAILED ' + e.message); process.exit(1); });
