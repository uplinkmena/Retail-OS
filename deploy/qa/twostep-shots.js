// Visual QA for the platform's two-step sign-in against a THROWAWAY instance (never live).
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const errors = [];
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const dec = (s) => { let bits = 0, v = 0; const o = []; for (const ch of s.replace(/[^A-Z2-7]/g, '')) { v = (v << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (secret, plus = 0) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + plus)); const h = crypto.createHmac('sha1', dec(secret)).update(m).digest(); const o = h[19] & 15; return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0'); };
(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const ctx = await browser.createBrowserContext();
  const open = async (path, w = 1440) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/favicon|401|403|400/.test(m.text())) errors.push(`console ${path} :: ${m.text().slice(0, 200)}`); });
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await p.setViewport({ width: w, height: w < 500 ? 844 : 900 });
    await p.goto(BASE + path, { waitUntil: 'domcontentloaded' }); await new Promise((r) => setTimeout(r, 2200));
    return p;
  };
  const shot = async (p, name) => { await new Promise((r) => setTimeout(r, 700)); await p.screenshot({ path: `${OUT}/${name}.png` }); };
  const click = (p, sel, text) => p.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text)); if (el) el.click(); return !!el; }, sel, text);
  // sign in (no two-step yet), see the reminder, set it up
  let p = await open('/platform/login');
  await p.type('input[type=email]', process.env.QA_EMAIL); await p.type('input[type=password]', process.env.QA_PASSWORD); await p.click('button[type=submit]');
  await new Promise((r) => setTimeout(r, 2500)); await shot(p, 't1_overview_reminder');
  await click(p, 'a', 'شغّله دلوقتي'); await new Promise((r) => setTimeout(r, 2000)); await shot(p, 't2_security_off');
  await p.type('input[type=password]', process.env.QA_PASSWORD); await click(p, 'button', 'ابدأ'); await new Promise((r) => setTimeout(r, 1800));
  await shot(p, 't3_security_qr');
  const secret = (await p.$eval('.ps-secret', (e) => e.textContent)).replace(/\s/g, '');
  await p.type('.ps-setup input', totp(secret)); await click(p, 'button', 'شغّل'); await new Promise((r) => setTimeout(r, 2000));
  await shot(p, 't4_recovery_codes'); await p.close();
  // sign in again: the code step
  await ctx.deleteCookie?.({ name: 'ros_platform' }).catch?.(() => undefined);
  const ctx2 = await browser.createBrowserContext();
  p = await ctx2.newPage(); await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]); await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', (e) => errors.push(`pageerror login2 :: ${e.message}`));
  await p.goto(BASE + '/platform/login', { waitUntil: 'domcontentloaded' }); await new Promise((r) => setTimeout(r, 2000));
  await p.type('input[type=email]', process.env.QA_EMAIL); await p.type('input[type=password]', process.env.QA_PASSWORD); await p.click('button[type=submit]');
  await new Promise((r) => setTimeout(r, 1500)); await shot(p, 't5_login_code');
  await p.type('input[autocomplete=one-time-code]', totp(secret, 1)); await p.click('button[type=submit]');
  await new Promise((r) => setTimeout(r, 2500)); await shot(p, 't6_signed_in');
  await click(p, 'a', 'الأمان'); await new Promise((r) => setTimeout(r, 2000)); await shot(p, 't7_security_on');
  await browser.close();
  const report = `errors: ${errors.length}\n${errors.join('\n')}`; fs.writeFileSync(`${OUT}/report.txt`, report); console.log(report);
})().catch((e) => { console.error(e); process.exit(1); });
