// The Windows program's first run, in a browser on the PC itself (run with --network container:<the candidate>, BASE=127.0.0.1, on a
// THROWAWAY database with no shop, the candidate started with LICENSE_PUBLIC_KEY = a throwaway key whose private half is
// /key/priv.pem): activation from a licence file, the shop's form, «ابدأ» going on to the shop (it stayed on the form in 0.41.0),
// the till ready, a new item with its quantity, and the settings tabs at 1366 px. Every API refusal and page error is written down.
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = process.env.OUT || '/out';
// the Windows program takes any password (Ibrahim: «ميبقاش في شرط»): a short one proves it
const PW = '1234';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };

/** A licence signed by the throwaway key, the way a hand-cut one is (EdDSA JWS for retail-os). */
function licence() {
  const key = crypto.createPrivateKey(fs.readFileSync('/key/priv.pem'));
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'EdDSA', typ: 'JWT' });
  const body = b64({ iss: 'qa', sub: 'LIC-QA-FIRSTRUN', aud: 'retail-os', iat: now, exp: now + 30 * 86400, customer: { name: 'تجربة أول تشغيل' }, plan: 'trial' });
  return `${head}.${body}.${crypto.sign(null, Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/\/me$|admin-lock|\/auth\/me/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const toasts = [];
  await page.exposeFunction('noteToast', (t) => toasts.push(t));
  await page.evaluateOnNewDocument(() => {
    new MutationObserver(() => document.querySelectorAll('.ui-toast, [role=status]').forEach((el) => { if (!el.dataset.seen && el.textContent.trim()) { el.dataset.seen = '1'; window.noteToast(el.textContent.trim().slice(0, 160)); } }))
      .observe(document, { childList: true, subtree: true });
  });
  // «قفل الإدارة»: a screen of the shop's setup may ask for the owner's password first
  const unlock = async () => { const box = await page.$('.ui-modal input[type=password]'); if (box) { await box.type(PW); await page.keyboard.press('Enter'); await wait(2000); } };
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500); await unlock(); };
  const btn = async (label, scope = 'body') => { const h = await page.evaluateHandle((l, s) => [...document.querySelector(s).querySelectorAll('button')].find((b) => b.textContent.trim().includes(l) && !b.disabled), label, scope); return h && h.asElement(); };
  const field = async (label) => { const h = await page.evaluateHandle((l) => { const lab = [...document.querySelectorAll('label.ui-field-label')].find((x) => x.textContent.trim().startsWith(l)); return lab ? document.getElementById(lab.htmlFor) : null; }, label); return h && h.asElement(); };

  // 1. the program opens on its first-run screen
  await go('/');
  say(`opened on: ${await page.evaluate(() => location.pathname)}`);
  await page.screenshot({ path: `${OUT}/fr-1-setup.png` });

  // 2. activation from a licence (the «من غير نت» way: the code pasted)
  const off = await btn('من غير نت'); if (off) { await off.click(); await wait(1200); }
  const token = licence();
  await page.evaluate((t) => { const ta = document.querySelector('textarea'); ta.value = t; ta.dispatchEvent(new Event('input', { bubbles: true })); }, token);
  await wait(300);
  const act = await btn('فعّل'); if (act) { await act.click(); await wait(3000); }
  say(`after activation, step 2 shown: ${await page.evaluate(() => document.body.innerText.includes('نوع النشاط'))}`);
  await page.screenshot({ path: `${OUT}/fr-2-shop-form.png` });

  // 3. the shop: kind, name, owner, phone, password; then «ابدأ»
  const types = await page.$$('.su-type');
  if (types.length) await types[0].click();
  const boxes = await page.$$('.form-grid input');
  // first the way Ibrahim typed it: a mobile of 10 digits. «ابدأ» stays grey, and now says why
  const values = ['بقالة أول يوم', 'إبراهيم', '0101111001', PW, PW];
  for (let i = 0; i < Math.min(boxes.length, values.length); i++) await boxes[i].type(values[i]);
  await wait(400);
  const why = await page.evaluate(() => ({ missing: document.querySelector('.su-missing')?.textContent?.trim() || '', phone: [...document.querySelectorAll('.ui-field-msg.error')].map((e) => e.textContent.trim()).join(' | '), grey: !![...document.querySelectorAll('button')].find((b) => b.textContent.includes('ابدأ'))?.disabled }));
  say(`10-digit mobile: «ابدأ» grey ${why.grey}; under it: «${why.missing}»; under the phone: «${why.phone}»`);
  await page.screenshot({ path: `${OUT}/fr-2b-short-phone.png` });
  await boxes[2].click({ clickCount: 3 }); await page.keyboard.press('Backspace'); await boxes[2].type('01012345678');
  await wait(400);
  say(`with 11 digits and the password «${PW}»: «ابدأ» works ${await page.evaluate(() => !([...document.querySelectorAll('button')].find((b) => b.textContent.includes('ابدأ'))?.disabled))}`);
  const start = await btn('ابدأ'); if (start) await start.click();
  await page.waitForFunction(() => location.pathname !== '/setup', { timeout: 20000 }).catch(() => undefined);
  await wait(3000);
  const after = await page.evaluate(() => location.pathname);
  say(`after «ابدأ»: ${after} ${after === '/setup' ? 'STUCK ON THE FORM' : 'went on to the shop'}`);
  say(`said «البرنامج متظبط خلاص»: ${toasts.some((t) => t.includes('متظبط خلاص'))}`);
  await page.screenshot({ path: `${OUT}/fr-3-after-start.png` });

  // 4. the till is there already
  await go('/pos');
  const pos = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300));
  say(`till screen: ${pos}`);
  await page.screenshot({ path: `${OUT}/fr-4-till.png` });

  // 5. a new item with the quantity on the shelf
  await go('/products/new');
  const qtyBox = await field('الكمية اللي عندك دلوقتي');
  say(`quantity asked on a new item: ${!!qtyBox}`);
  const name = await field('الاسم'); if (name) await name.type('شاي العروسة');
  const price = await field('سعر البيع'); if (price) await price.type('25');
  const cost = await field('التكلفة'); if (cost) await cost.type('15');
  if (qtyBox) await qtyBox.type('10');
  await page.screenshot({ path: `${OUT}/fr-5-new-item.png` });
  const save = await btn('حفظ الصنف'); if (save) { await save.click(); await wait(3500); }
  say(`after saving: ${await page.evaluate(() => location.pathname)}; said: ${toasts.filter((t) => t.includes('الصنف')).join(' | ') || '(nothing)'}`);
  await page.screenshot({ path: `${OUT}/fr-6-item-saved.png` });

  // 6. the settings tabs on a 1366 screen: the row is longer than the screen, an arrow says so and moves it
  await go('/settings');
  const arrows = await page.evaluate(() => ({ start: !!document.querySelector('.ui-tabs-more.start'), end: !!document.querySelector('.ui-tabs-more.end') }));
  say(`settings tab arrows: ${JSON.stringify(arrows)}`);
  await page.screenshot({ path: `${OUT}/fr-7-settings-tabs.png` });
  const more = await page.$('.ui-tabs-more.end');
  if (more) { await more.click(); await wait(900); }
  const lastSeen = await page.evaluate(() => { const row = document.querySelector('.ui-tabs'); const tabs = [...row.querySelectorAll('.ui-tab')]; const last = tabs[tabs.length - 1]; const a = row.getBoundingClientRect(), b = last.getBoundingClientRect(); return { last: last.textContent.trim(), fully: b.left >= a.left - 1 && b.right <= a.right + 1 }; });
  say(`after the arrow, last tab: ${JSON.stringify(lastSeen)}`);
  await page.screenshot({ path: `${OUT}/fr-8-settings-tabs-moved.png` });

  say(errs.length ? `PROBLEMS:\n${errs.join('\n')}` : 'no page errors, no refused calls');
  await browser.close();
})().catch((e) => { say('SCRIPT FAILED ' + e.message); process.exit(1); });
