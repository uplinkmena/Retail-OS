// Used goods on a THROWAWAY instance: optional photos at purchase (the seller's ID card from a fake camera, a device photo from a file),
// where they show (the purchase invoice screen, the device page, one more added later), then the label dialog (size typed, name and
// number edited, text under the bars, choices kept) and the label page it prints. Writes report-photos.txt. Never point this at a live server.
const fs = require('fs');
const zlib = require('zlib');
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://ros-imei:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = []; let failed = 0;
const ok = (c, label) => { lines.push(`${c ? 'ok  ' : 'FAIL'} ${label}`); if (!c) failed++; };
async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, Cookie: jar.c || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return d;
}
function imei(body14) { let s = 0; for (let i = 0; i < 14; i++) { let d = Number(body14[i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } s += d; } return body14 + ((10 - (s % 10)) % 10); }
const IM1 = imei('35693803200001');
/** A small real PNG (a coloured block with a stripe), so the server decodes and re-encodes a true picture. */
function png(w, h, rgb) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; const s = Math.abs(x - y) < 6; raw[o] = s ? 255 : rgb[0]; raw[o + 1] = s ? 255 : rgb[1]; raw[o + 2] = s ? 255 : rgb[2]; }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  fs.writeFileSync('/tmp/device-a.png', png(320, 240, [30, 90, 160]));
  fs.writeFileSync('/tmp/device-b.png', png(320, 240, [160, 60, 40]));
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'ELECTRONICS', name: 'موبايلات السعد', slug: 'ph-qa', phone: '01000000000', branch: { name: 'الرئيسي', city: 'القاهرة' }, owner: { name: 'إبراهيم', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: 'ph-qa', username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  await api(o, 'PUT', '/api/v1/modules/used_goods', { enabled: true });
  const br = (await api(o, 'GET', '/api/v1/branches')).branches[0].id;
  await api(o, 'POST', '/api/v1/used/cash', { branch_id: br, kind: 'opening', amount: 20000, reason: 'بداية' });

  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--unsafely-treat-insecure-origin-as-secure=${BASE}`], defaultViewport: { width: 1366, height: 900 } });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.url().includes('/api/v1/used') && r.status() >= 400 && !r.url().includes('/find')) errs.push(`${r.request().method()} ${r.url().replace(BASE, '')} -> ${r.status()}`); });
  const toasts = [];
  const grab = async (ms) => { for (let i = 0; i < ms / 200; i++) { (await page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent.trim()))).forEach((x) => { if (!toasts.includes(x)) toasts.push(x); }); await wait(200); } };
  await page.goto(`${BASE}/login?store=ph-qa`, { waitUntil: 'domcontentloaded' }); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);
  const unlock = async () => { const box = await page.$('.ui-modal input[type=password]'); if (box) { await box.type(PW2); await page.keyboard.press('Enter'); await wait(1500); } };
  const go = async (u, ms = 3000) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded' }).catch(() => undefined); await wait(ms); await unlock(); };
  const body = () => page.evaluate(() => document.body.innerText);
  const click = (re, scope = 'body') => page.evaluate((r, s) => { const b = [...document.querySelectorAll(`${s} button, ${s} a, ${s} label.ui-btn`)].find((x) => new RegExp(r).test(x.textContent.trim()) && !x.disabled); b?.click(); return !!b; }, re, scope);
  const fill = async (label, value, scope = 'body', nth = 0) => {
    const id = await page.evaluate((l, s, n) => { const labs = [...document.querySelectorAll(`${s} label`)].filter((x) => x.textContent.trim().replace(/\s*\*$/, '').trim() === l); return labs[n]?.getAttribute('for') || null; }, label, scope, nth);
    if (!id) return false;
    await page.evaluate((i) => { const el = document.getElementById(i); if (el) { el.focus(); el.select?.(); } }, id);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
    await page.keyboard.type(String(value), { delay: 5 });
    return true;
  };
  const choose = (label, value, scope = '.ui-modal') => page.evaluate((l, v, s) => { const lab = [...document.querySelectorAll(`${s} label`)].find((x) => x.textContent.trim() === l); const el = lab && document.getElementById(lab.getAttribute('for')); if (!el) return false; el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); return true; }, label, value, scope);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const imgsLoaded = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((i) => i.complete && i.naturalWidth > 0), sel);

  // ---- buying: the photo blocks are there and say they are optional
  await go('/used/buy', 3500);
  let t = await body();
  ok(/صورة البطاقة/.test(t) && /صور الجهاز/.test(t) && (t.match(/\(اختياري\)/g) || []).length >= 2, 'the purchase page offers the ID card and device photos, both marked optional');
  await fill('اسم البائع', 'محمود البائع'); await fill('موبايل البائع', '01077778888');
  await fill('الماركة', 'Samsung'); await fill('الموديل', 'A55'); await fill('IMEI 1', IM1); await fill('اشتريته بكام', 4000);
  await wait(500);
  ok(!(await page.$('.ui-alert')), 'nothing asks for a photo: the purchase can be saved without one');

  // the seller's ID card from the camera (Chrome's fake camera here)
  await page.evaluate(() => { const blk = [...document.querySelectorAll('.ug-photos')][0]; [...blk.querySelectorAll('button')].find((b) => /صوّر/.test(b.textContent))?.click(); });
  await wait(3000);
  const live = await page.evaluate(() => { const v = document.querySelector('.cs-video'); return v ? v.videoWidth : -1; });
  ok(live > 0, `the camera opens inside the program (video ${live}px wide)`);
  await page.screenshot({ path: `${OUT}/ph-1-camera.png` });
  await click('^صوّر$', '.ui-modal-foot'); await grab(3500);
  ok((await page.evaluate(() => [...document.querySelectorAll('.ug-photos')][0].querySelectorAll('.ps-thumb').length)) === 1, 'the ID card photo shows as a thumbnail under the seller');
  // a device photo from a file
  const fileInput = await page.evaluateHandle(() => [...document.querySelectorAll('.ug-photos')][1].querySelector('input[type=file]'));
  await fileInput.asElement().uploadFile('/tmp/device-a.png'); await grab(3500);
  ok((await page.evaluate(() => [...document.querySelectorAll('.ug-photos')][1].querySelectorAll('.ps-thumb').length)) === 1, 'a device photo chosen from a file shows under the device');
  ok((await imgsLoaded('.ps-thumb img')).every(Boolean), 'both thumbnails load from the private photo door');
  await page.screenshot({ path: `${OUT}/ph-2-buy.png`, fullPage: true });
  ok(await click('^سجّل فاتورة الشراء$'), 'save the purchase');
  await page.waitForFunction(() => /\/used\/print\/purchase\//.test(location.pathname), { timeout: 15000 }).catch(() => undefined); await wait(3500);

  // ---- the purchase invoice: the ID card is kept, not printed
  t = await body();
  ok(/محفوظة في البرنامج/.test(t), 'the A4 invoice says the ID card photo is kept');
  ok(/صورة بطاقة البائع/.test(t) && /مبتطبعش، محفوظة هنا بس/.test(t), 'the screen shows the ID card above the invoice, marked «not printed»');
  ok(/صور الأجهزة وقت الشراء/.test(t), 'and the device photos taken at purchase');
  ok((await imgsLoaded('.no-print .ps-thumb img')).length === 2 && (await imgsLoaded('.no-print .ps-thumb img')).every(Boolean), 'both pictures load there');
  ok(await page.evaluate(() => [...document.querySelectorAll('.no-print .panel')].every((x) => getComputedStyle(x).display !== 'none')), 'the panels show on screen');
  await page.emulateMediaType('print');
  ok(await page.evaluate(() => [...document.querySelectorAll('.no-print')].filter((x) => x.closest('.panel') || x.classList.contains('panel')).every((x) => getComputedStyle(x).display === 'none')), 'printed, the photos are not on the paper');
  await page.emulateMediaType('screen');
  await page.screenshot({ path: `${OUT}/ph-3-invoice.png`, fullPage: true });
  const purchaseUrl = await page.evaluate(() => location.pathname);

  // ---- the label dialog
  ok(await click('^اطبع ملصقات الأجهزة$'), 'the purchase invoice opens the label dialog');
  await wait(1200);
  t = await page.evaluate(() => document.querySelector('.ui-modal')?.innerText || '');
  ok(/مقاس الملصق/.test(t) && /الباركود يقرا/.test(t) && /اسم الجهاز/.test(t) && /الـ IMEI \/ السيريال/.test(t), 'the dialog has the size, what the bars read and what shows');
  const row0 = await page.evaluate(() => [...document.querySelectorAll('.ul-rows tbody tr')[0].querySelectorAll('input')].map((i) => i.value));
  ok(row0[0] === 'Samsung A55' && row0[1] === IM1 && row0[2] === '1', `each device's name and IMEI are filled in to edit (${row0.join(' | ')})`);
  ok(await page.evaluate(() => !!document.querySelector('.ul-face svg rect')), 'a live preview of the label with its barcode');
  await page.evaluate(() => { const i = document.querySelectorAll('.ul-rows tbody tr')[0].querySelector('input'); i.focus(); i.select(); });
  await page.keyboard.type('سامسونج A55 كسر زيرو');
  await choose('مقاس الملصق', 'custom'); await wait(400);
  await fill('العرض (مم)', 58, '.ui-modal'); await fill('الطول (مم)', 30, '.ui-modal');
  await fill('نص تحت الباركود', 'ضمان 14 يوم', '.ui-modal'); await wait(600);
  ok(await page.evaluate(() => /سامسونج A55 كسر زيرو/.test(document.querySelector('.ul-face').innerText) && /ضمان 14 يوم/.test(document.querySelector('.ul-face').innerText)), 'the preview follows the edits');
  const face = await page.evaluate(() => getComputedStyle(document.querySelector('.ul-face')).width);
  ok(Math.abs(parseFloat(face) - 58 * 96 / 25.4) < 2, `the preview takes the typed size (${face})`);
  await page.screenshot({ path: `${OUT}/ph-4-label-dialog.png` });
  await page.evaluate(() => { window.open = (u) => { window.__opened = u; return null; }; });
  ok(await click('^اطبع 1 ملصق$', '.ui-modal'), 'print one label');
  await wait(800);
  const job = await page.evaluate(() => ({ opened: window.__opened, job: JSON.parse(localStorage.getItem('ros.labels.print') || 'null'), kept: JSON.parse(localStorage.getItem('ros.used.labels') || 'null') }));
  ok(job.opened === '/labels/print', 'the label page opens');
  ok(job.job?.opts.template === 'custom' && job.job.opts.w === 58 && job.job.opts.h === 30 && job.job.opts.under === 'ضمان 14 يوم' && job.job.opts.used === true, 'the job carries the typed size and text');
  ok(job.job?.items[0].name === 'سامسونج A55 كسر زيرو' && job.job.items[0].line === IM1 && /^UG-/.test(job.job.items[0].barcode), 'the edited name, the IMEI line and the device code as the barcode');
  ok(job.kept?.size === 'custom' && job.kept.w === 58, 'the choices are kept on this PC');

  // ---- the label page
  await go('/labels/print', 2500);
  const lp = await page.evaluate(() => { const l = document.querySelector('.lp-label'); return { w: getComputedStyle(l).width, h: getComputedStyle(l).height, name: l.querySelector('.lp-name')?.innerText, line: l.querySelector('.lp-line')?.innerText, under: l.querySelector('.lp-under')?.innerText, svg: !!l.querySelector('svg rect'), text: !!l.querySelector('svg text'), mark: [...document.querySelectorAll('.lp-bar button')].map((b) => b.textContent.trim()) }; });
  ok(Math.abs(parseFloat(lp.w) - 58 * 96 / 25.4) < 2 && Math.abs(parseFloat(lp.h) - 30 * 96 / 25.4) < 2, `the label is 58 × 30 mm (${lp.w} × ${lp.h})`);
  ok(lp.name === 'سامسونج A55 كسر زيرو' && lp.line === IM1 && lp.under === 'ضمان 14 يوم' && lp.svg && lp.text, 'name, IMEI line, barcode with its numbers, and the text under it');
  ok(!lp.mark.some((x) => /سجّل إنها اتطبعت/.test(x)), 'no «mark printed» button for used devices (that is for shop price tags)');
  const pageRule = await page.evaluate(() => [...document.querySelectorAll('style')].map((s) => s.textContent).find((x) => /@page/.test(x) && /58mm 30mm/.test(x)) || '');
  ok(!!pageRule, 'the printer page is 58 × 30 mm');
  await page.screenshot({ path: `${OUT}/ph-5-label-page.png` });
  await page.emulateMediaType('print');
  const pr = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.lp-sheet')); const l = getComputedStyle(document.querySelector('.lp-label')); return { d: s.display, pad: s.paddingTop, br: l.breakAfter }; });
  ok(pr.d === 'block' && pr.pad === '0px' && pr.br === 'page', `printed: one label per page, no sheet padding (${JSON.stringify(pr)})`);
  await page.emulateMediaType('screen');
  // numbers under the bars off, the barcode reads the IMEI, nudged 2 mm
  await page.evaluate((im) => { const j = JSON.parse(localStorage.getItem('ros.labels.print')); j.opts.code_text = false; j.opts.dx = 2; j.items[0].barcode = im; localStorage.setItem('ros.labels.print', JSON.stringify(j)); }, IM1);
  await go('/labels/print', 2000);
  const lp2 = await page.evaluate(() => { const l = document.querySelector('.lp-label'); return { text: !!l.querySelector('svg text'), tr: l.querySelector('.lp-in').style.transform }; });
  ok(!lp2.text && /translate\(2mm/.test(lp2.tr), `the numbers can be left off and the face moved (${lp2.tr})`);

  // ---- the device page: its photo, and one more from the bench
  const pur = await api(o, 'GET', `/api/v1/used/purchases/${purchaseUrl.split('/').pop()}`);
  const dev = pur.devices[0];
  ok(pur.purchase.id_photos.length === 1 && dev.photos.length === 1, 'the server kept one ID card and one device photo');
  await go(`/used/devices/${dev.id}`, 3000);
  t = await body();
  ok(/صور الجهاز/.test(t) && /1 من 8/.test(t), 'the device page shows its photos (1 of 8)');
  const devInput = await page.$('.panel input[type=file]');
  await devInput.uploadFile('/tmp/device-b.png'); await grab(4000);
  t = await body();
  ok(/2 من 8/.test(t) && toasts.some((x) => /الصورة اتحفظت/.test(x)), 'a photo taken later is added and saved');
  ok(!(await page.$('.panel .ps-x')), 'photos on a bought device cannot be removed from the page');
  await page.evaluate(() => document.querySelector('.ps-open')?.click()); await wait(1500);
  ok((await imgsLoaded('.ps-big')).every(Boolean) && (await imgsLoaded('.ps-big')).length === 1, 'a thumbnail opens the large picture inside the program');
  await page.screenshot({ path: `${OUT}/ph-6-device.png` });
  await page.keyboard.press('Escape'); await wait(600);
  await click('^اطبع ملصقه$'); await wait(1200);
  ok(await page.evaluate(() => { const s = [...document.querySelectorAll('.ui-modal select')].find((x) => [...x.options].some((o) => o.value === 'custom')); return s?.value === 'custom'; }), 'the next time, the dialog opens with the same choices');
  await click('^رجّع الإعدادات الأصلية$', '.ui-modal'); await wait(500);
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('ros.used.labels')).size === 'serial'), '«back to defaults» resets them');

  // ---- phone width
  await page.setViewport({ width: 390, height: 844 });
  await go('/used/buy', 3000);
  ok((await wide()) <= 1, `the purchase page fits a phone (${await wide()} px extra)`);
  await page.screenshot({ path: `${OUT}/ph-7-buy-phone.png`, fullPage: true });
  await go(`/used/devices/${dev.id}`, 3000);
  await click('^اطبع ملصقه$'); await wait(1200);
  ok((await page.evaluate(() => { const m = document.querySelector('.ui-modal'); return m.scrollWidth - m.clientWidth; })) <= 1, 'the label dialog fits a phone');
  await page.screenshot({ path: `${OUT}/ph-8-dialog-phone.png` });

  ok(!errs.length, 'no page errors or refused calls: ' + errs.join(' | '));
  ok(true, 'toasts seen: ' + toasts.slice(-8).join(' / '));
  await browser.close();
  fs.writeFileSync(`${OUT}/report-photos.txt`, lines.join('\n') + `\n${failed ? failed + ' FAILED' : 'all passed'}\n`);
  console.log(lines.join('\n')); console.log(failed ? `${failed} FAILED` : 'all passed');
})().catch((e) => { console.log(lines.join('\n')); console.log('CRASH', e.stack || e); process.exit(1); });
