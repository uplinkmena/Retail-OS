// «معالج الطابعة والدرج» on the Windows program, walked in a browser on a THROWAWAY desktop-edition candidate. The program's window
// is played by a stand-in for window.__TAURI_INTERNALS__ (the same two commands desktop/shell answers: printers, escpos) with a
// thermal printer, an A4 laser and «Microsoft Print to PDF». Every screen is photographed, every page sent to the "printer" is
// turned back into the picture the paper would get, and what the wizard saved is checked. API refusals and page errors are written down.
const fs = require('fs');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2', SLUG = 'qa-print';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const say = (s) => { console.log(s); try { fs.appendFileSync(`${OUT}/report.txt`, s + '\n'); } catch {} };
const check = (ok, what) => { if (!ok) failed++; say(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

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
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ELECTRONICS', name: 'موبايلات النور', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'محمد', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  try { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 }); await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 }); }
  catch { await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW2 }); }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  // the program's window: two commands, as desktop/shell/src/main.rs answers them
  await page.evaluateOnNewDocument(() => {
    const printers = [
      { name: 'XP-80C', port: 'USB001', driver: 'XP-80C', default: false, offline: false, paper: false, problem: false, paused: false, jobs: 0 },
      { name: 'HP LaserJet Pro M404', port: 'USB002', driver: 'HP LaserJet Pro M404-M405 PCL-6 (V4)', default: true, offline: false, paper: false, problem: false, paused: false, jobs: 0 },
      { name: 'Microsoft Print to PDF', port: 'PORTPROMPT:', driver: 'Microsoft Print To PDF', default: false, offline: false, paper: false, problem: false, paused: false, jobs: 0 },
    ];
    window.__prints = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        await new Promise((r) => setTimeout(r, 250));
        if (cmd === 'printers') return JSON.parse(JSON.stringify(printers));
        if (cmd === 'escpos') { if (!printers.some((x) => x.name === args.printer)) throw 'open:1801'; window.__prints.push({ printer: args.printer, data: args.data, title: args.title }); return null; }
        throw 'unknown:0';
      },
    };
  });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/admin-lock|\/me$/.test(r.url())) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined); await wait(2500); };
  const unlock = async () => { const box = await page.$('[role=dialog] input[type=password], .ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(2000); } };
  const click = async (label, scope = 'button') => {
    const ok = await page.evaluate((l, s) => { const b = [...document.querySelectorAll(s)].find((x) => x.textContent.replace(/\s+/g, ' ').includes(l) && !x.disabled); if (b) { b.click(); return true; } return false; }, label, scope);
    if (!ok) { failed++; say(`FAIL no button «${label}»`); }
    await wait(700); return ok;
  };
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
  const modalShot = async (name) => { const m = await page.$('.ui-modal'); if (m) await m.screenshot({ path: `${OUT}/${name}.png` }); else await shot(name); };
  const prints = () => page.evaluate(() => window.__prints.map((x) => ({ printer: x.printer, n: x.data.length, head: x.data.slice(0, 12) })));
  // the last page the "printer" got, drawn back from its GS v 0 strips
  const paper = async (name) => {
    const r = await page.evaluate(() => {
      const d = window.__prints[window.__prints.length - 1].data; const strips = []; let i = 0, W = 0, H = 0;
      while (i < d.length) {
        if (d[i] === 0x1d && d[i + 1] === 0x76 && d[i + 2] === 0x30) { const bw = d[i + 4] + (d[i + 5] << 8), rows = d[i + 6] + (d[i + 7] << 8); strips.push({ at: i + 8, bw, rows }); W = bw * 8; H += rows; i += 8 + bw * rows; } else i++;
      }
      if (!W) return null;
      const c = document.createElement('canvas'); c.width = W + 40; c.height = H + 40; const x = c.getContext('2d'); x.fillStyle = '#d9d4c7'; x.fillRect(0, 0, c.width, c.height);
      const img = x.createImageData(W, H); let y0 = 0;
      for (const s of strips) { for (let r = 0; r < s.rows; r++) for (let b = 0; b < s.bw; b++) { const byte = d[s.at + r * s.bw + b]; for (let k = 0; k < 8; k++) { const q = ((y0 + r) * W + b * 8 + k) * 4; const v = byte & (0x80 >> k) ? 20 : 252; img.data[q] = img.data[q + 1] = img.data[q + 2] = v; img.data[q + 3] = 255; } } y0 += s.rows; }
      x.putImageData(img, 20, 20); return { url: c.toDataURL('image/png'), W, H };
    });
    if (r) fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.url.split(',')[1], 'base64'));
    return r;
  };

  await go(`/login?store=${SLUG}`);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);

  await go('/devices'); await unlock(); await wait(1000);
  check(await page.evaluate(() => document.body.innerText.includes('اطبع على طول من غير شاشة ويندوز')), 'the printer page offers the wizard on the program');
  check(await page.evaluate(() => [...document.querySelectorAll('.dv-pick')].length === 2), 'two ways shown in the program: the thermal printer, the print screen');
  await shot('01-devices-before');

  await click('ابدأ المعالج'); await wait(1200);
  const listed = await page.evaluate(() => [...document.querySelectorAll('.pw-printer')].map((b) => b.querySelector('strong').textContent.trim()));
  check(listed.join('|') === 'XP-80C|HP LaserJet Pro M404', `the receipt printer first, the A4 after it, the PDF one hidden: ${listed.join(' | ')}`);
  check(await page.evaluate(() => document.querySelector('.pw-printer.on strong')?.textContent.trim() === 'XP-80C'), 'the only receipt printer is picked by itself');
  await modalShot('02-pick');
  await click('HP LaserJet', '.pw-printer');
  check(await page.evaluate(() => document.body.innerText.includes('شكلها مش طابعة إيصالات')), 'picking the A4 printer warns');
  await modalShot('03-pick-a4-warning');
  await click('XP-80C', '.pw-printer');
  await click('التالي'); await modalShot('04-paper');
  await click('التالي'); await modalShot('05-test');
  await click('اطبع ورقة التجربة'); await wait(1200);
  let pr = await prints();
  check(pr.length === 1 && pr[0].printer === 'XP-80C', `the test page went to XP-80C (${pr.length} job, ${pr[0]?.n} bytes)`);
  const p1 = await paper('20-paper-test-576');
  check(p1 && p1.W === 576, `80 mm: the page is 576 dots wide (${p1 && p1.W}×${p1 && p1.H})`);
  await modalShot('06-test-asked');
  await click('أيوه طلعت'); await modalShot('07-look');
  await click('مقطوعة من الجنب'); await wait(1500);
  const p2 = await paper('21-paper-test-narrow');
  check(p2 && p2.W === 512, `«cut off at the side» prints again narrower: ${p2 && p2.W} dots`);
  check(await page.evaluate(() => document.body.innerText.includes('صغّرنا عرض الطباعة')), 'and says what it changed');
  await modalShot('08-look-fixed');
  await click('واضحة وكاملة'); await modalShot('09-cut');
  await click('أيوه قطعتها'); await modalShot('10-drawer');
  await click('أيوه فيه درج'); await modalShot('11-kick');
  await click('افتح الدرج'); await wait(800);
  await click('لا، ماتفتحش');
  check(await page.evaluate(() => document.body.innerText.includes('دي الطريقة 2 من 3')), 'the second way is offered');
  await click('افتح الدرج'); await wait(800);
  await modalShot('12-kick-second');
  await click('أيوه اتفتح'); await modalShot('13-finish');
  pr = await prints();
  const kicks = pr.slice(-2).map((x) => x.head.slice(2, 7).join(','));
  check(kicks[0] === '27,112,0,25,250' && kicks[1] === '27,112,1,25,250', `the drawer: pin 2 first, then pin 5 (${kicks.join(' / ')})`);
  await click('احفظ وخلّصنا'); await wait(1500);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ros.devices') || '{}'));
  check(saved.printer === 'windows' && saved.windows === 'XP-80C' && saved.narrow === true && saved.drawer === 'printer' && saved.drawer_pin === 5 && saved.cut === true && saved.auto_print === true,
    `saved on this PC: ${JSON.stringify({ printer: saved.printer, windows: saved.windows, width: saved.width, narrow: saved.narrow, cut: saved.cut, drawer: saved.drawer, pin: saved.drawer_pin, auto: saved.auto_print })}`);
  await wait(1200);
  check(await page.evaluate(() => document.querySelector('.dv-conn')?.textContent.includes('XP-80C') && document.body.innerText.includes('جاهزة')), 'the page shows the printer, ready');
  await shot('14-devices-after');

  // the receipt itself, the way a sale prints it now
  const before = (await prints()).length;
  await click('اطبع إيصال تجربة'); await wait(2500);
  pr = await prints();
  check(pr.length === before + 1, 'the sample receipt goes straight to the printer, no dialog');
  const p3 = await paper('22-paper-receipt');
  check(p3 && p3.W === 512 && p3.H > 400, `the receipt as the paper gets it: ${p3 && p3.W}×${p3 && p3.H}`);
  await click('افتح الدرج تجربة'); await wait(1200);
  pr = await prints();
  check(pr[pr.length - 1].head.slice(2, 7).join(',') === '27,112,1,25,250', 'the drawer button uses the pin the wizard found');

  // a printer that is gone: said in the owner's words
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ros.devices')); s.windows = 'Old-POS-58'; localStorage.setItem('ros.devices', JSON.stringify(s)); });
  await go('/devices'); await unlock(); await wait(1200);
  check(await page.evaluate(() => document.body.innerText.includes('مش موجودة على الجهاز دلوقتي')), 'a printer that is no longer there is shown as such');
  await click('اطبع إيصال تجربة'); await wait(2500);
  const toastText = await page.evaluate(() => document.body.innerText.match(/الطابعة «Old-POS-58» مش موجودة[^\n]*/)?.[0] || '');
  check(!!toastText, `printing to it says so: ${toastText}`);
  await shot('15-devices-printer-gone');

  // the same wizard at phone width and in the dark
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); });
  await click('شغّل المعالج'); await wait(1200);
  await shot('16-wizard-phone-dark');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, `no sideways scroll at phone width (${overflow}px)`);

  say(errs.length ? errs.join('\n') : 'no page errors, no refused calls');
  say(`failed=${failed}`);
  await browser.close();
})().catch((e) => { say('SCRIPT ERROR ' + (e.stack || e)); process.exit(1); });
