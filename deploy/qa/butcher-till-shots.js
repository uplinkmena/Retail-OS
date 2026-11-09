// The butcher's till and breakdown after Windows test 3, on a THROWAWAY instance at 1366×768 (the usual shop screen):
// a tap on a cut asks its weight (1.250 typed), the basket says «لكل كجم» and takes a typed weight, the total and «ادفع الآن»
// stay on the screen, a cut with no price or none on the shelf is stopped at the tap with words that say what to do, «زي ما هي»
// gives way to «مفرومة», and the breakdown lets a cut with no price be priced in place (or asks before saving without one).
// Writes report-butcher.txt (ok/FAIL lines). Never point this at a live server.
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
  const slug = 'gezara-till';
  await api(p, 'POST', '/api/v1/platform/tenants', { template: 'BUTCHER', name: 'جزارة الأمانة', slug, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'طنطا' }, owner: { name: 'حسن', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  // a till with an open shift (a store made from the platform has no till yet on a server)
  const inv = await api(o, 'GET', '/api/v1/inventory/meta').catch(() => null);
  const branches = await api(o, 'GET', '/api/v1/branches');
  const boot = await api(o, 'GET', '/api/v1/pos/boot').catch(() => ({ registers: [] }));
  let reg = boot.registers?.[0];
  if (!reg) reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branches.branches[0].id, warehouse_id: inv?.warehouses?.[0]?.id, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 }).catch(() => null);
  await api(o, 'POST', '/api/v1/butchery/starter', { kinds: ['beef', 'poultry'] });
  const pr = (await api(o, 'GET', '/api/v1/butchery/prices')).items;
  // كندوز and أجنحة left with no price on purpose; صدور فراخ priced but never broken down (nothing on the shelf)
  const price = { 'بفتيك': 480, 'موزة': 440, 'فخدة': 450, 'ريش بتلو': 460, 'عرق فلتو': 620, 'لحمة مفرومة': 400, 'كبدة': 380, 'عكاوي': 300, 'عظم ودهن': 60, 'صدور فراخ': 210, 'أوراك فراخ': 150 };
  await api(o, 'PUT', '/api/v1/butchery/prices', { items: pr.filter((x) => price[x.name]).map((x) => ({ variant_id: x.variant_id, price: price[x.name] })) });
  const setup = await api(o, 'GET', '/api/v1/butchery/setup');
  const beef = setup.plans.find((x) => x.name === 'عجل بلدي');
  const idOf = (n) => pr.find((x) => x.name === n).variant_id;
  // a breakdown through the door the screen uses, pricing كندوز in place
  const bd = await api(o, 'POST', '/api/v1/butchery/breakdowns', { plan_id: beef.id, source: 'عجل — اختبار', weight: 220, cost: 66000,
    outputs: [{ variant_id: idOf('كندوز'), weight: 40, price: 500 }, { variant_id: idOf('بفتيك'), weight: 18 }, { variant_id: idOf('موزة'), weight: 20 }] });
  const kd = bd.outputs.find((o2) => o2.variant_id === idOf('كندوز'));
  ok(kd.price === 500 && kd.cost > 0, `a cut priced in the breakdown takes its share of the cost (كندوز: ${kd.price} a kilo, ${Math.round(kd.cost_kg)} cost a kilo)`);
  const after = (await api(o, 'GET', '/api/v1/butchery/prices')).items.find((x) => x.name === 'كندوز');
  ok(after.price === 500, 'and it is today\'s price now');

  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  const page = await b.newPage();
  page.on('pageerror', (e) => lines.push(`pageerror ${e.message.slice(0, 160)}`));
  await page.setViewport({ width: 1366, height: 768 });
  await page.goto(`${BASE}/login?store=${slug}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(2500);
  await page.type('input[autocomplete=username]', 'owner'); await page.type('input[type=password]', PW2); await page.click('button[type=submit]');
  await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 }).catch(() => undefined); await wait(2000);
  await page.goto(`${BASE}/pos`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined); await wait(3000);
  // open a shift if the till asks
  await page.evaluate(() => { const b2 = [...document.querySelectorAll('button')].find((x) => /ابدأ الوردية/.test(x.textContent || '')); b2?.click(); });
  await wait(3000);
  const toastText = async () => (await page.evaluate(() => [...document.querySelectorAll('.ui-toast, [role=status], [role=alert]')].map((x) => x.textContent.trim()).join(' | '))) || '';
  const tapCard = (name) => page.evaluate((n) => { const c = [...document.querySelectorAll('.touch-card')].find((x) => x.querySelector('strong')?.textContent.trim() === n); c?.click(); return !!c; }, name);

  ok(await page.evaluate(() => !!document.querySelector('.touch-card')), 'the butcher\'s till shows the cuts as cards');
  const perRow = await page.evaluate(() => { const cs = [...document.querySelectorAll('.touch-card')]; if (!cs.length) return 0; const top = cs[0].getBoundingClientRect().top; return cs.filter((c) => Math.abs(c.getBoundingClientRect().top - top) < 4).length; });
  ok(perRow >= 4, `four or more cuts in a row at 1366 (${perRow})`);
  await page.screenshot({ path: `${OUT}/till-cards.png` });

  // a cut with no price
  await tapCard('أجنحة'); await wait(600);
  let tt = await toastText();
  ok(/مالوش سعر النهارده/.test(tt) && !(await page.evaluate(() => !!document.querySelector('.ui-modal'))), `a cut with no price is stopped at the tap: «${tt.slice(0, 80)}»`);
  // a priced cut with none on the shelf
  await wait(5200);
  await tapCard('صدور فراخ'); await wait(600);
  tt = await toastText();
  ok(/مفيش «صدور فراخ» في المخزن/.test(tt) && /تشفية/.test(tt), `a cut with none on the shelf says to record a breakdown: «${tt.slice(0, 90)}»`);
  await wait(5200);

  // بفتيك: the weight is asked
  await tapCard('بفتيك'); await wait(900);
  const dlg = await page.evaluate(() => { const m = document.querySelector('.ui-modal'); return m ? { weight: !!m.querySelector('.mp-weight input'), chips: m.querySelectorAll('.mp-chips .mp-opt').length, note: m.querySelector('input[placeholder*="ملاحظة"]')?.getAttribute('placeholder') || '' } : null; });
  ok(!!dlg?.weight && dlg.chips === 6, 'a tap on a cut asks its weight, with ¼ ½ ¾ 1 1½ 2 one press away');
  ok(/للتجهيز/.test(dlg?.note || ''), `the note says «${dlg?.note}» at a butcher's`);
  // «مفرومة» drops «زي ما هي»
  await page.evaluate(() => [...document.querySelectorAll('.ui-modal .mp-opt')].find((x) => /مفرومة/.test(x.textContent || ''))?.click());
  await wait(300);
  const on = await page.evaluate(() => [...document.querySelectorAll('.ui-modal .mp-opts .mp-opt.on')].map((x) => x.textContent.trim().split(/\s/)[0]));
  ok(on.length === 1 && /مفرومة/.test(on[0]), `«مفرومة» replaces «زي ما هي» (${on.join('، ')})`);
  const focused = await page.evaluate(() => document.activeElement?.closest?.('.mp-weight') != null);
  await page.click('.ui-modal .mp-weight input');
  await page.keyboard.type('1.25'); await wait(400);
  const btn = await page.evaluate(() => [...document.querySelectorAll('.ui-modal button')].find((x) => /ضيف/.test(x.textContent || ''))?.textContent.trim());
  ok(/612\.50|612٫50|612.5/.test(btn || ''), `1.25 kg of minced at 490 adds 612.50 (${btn}); the weight box had the focus at once: ${focused}`);
  await page.screenshot({ path: `${OUT}/till-weight.png` });
  await page.keyboard.press('Enter'); await wait(900);

  const basket = await page.evaluate(() => { const l = document.querySelector('.touch-line'); return l ? { caption: l.querySelector('.caption')?.textContent.trim(), qty: l.querySelector('.touch-qty-in')?.value } : null; });
  ok(/لكل/.test(basket?.caption || '') && basket?.qty === '1.25', `the basket line says «${basket?.caption}» and holds ${basket?.qty}`);
  // the whole pay panel on the screen without scrolling
  const vis = await page.evaluate(() => { const r = [...document.querySelectorAll('.touch-pay-btn')][0]?.getBoundingClientRect(); const t = document.querySelector('.touch-total')?.getBoundingClientRect();
    return { pay: r ? r.bottom <= innerHeight && r.top >= 0 : false, total: t ? t.bottom <= innerHeight : false, scroll: document.documentElement.scrollHeight - innerHeight }; });
  ok(vis.pay && vis.total && vis.scroll <= 1, `«ادفع الآن» and the total are on the screen at 1366×768 (page scroll ${vis.scroll}px)`);
  // a weight typed over in the basket
  await page.click('.touch-line .touch-qty-in', { clickCount: 3 }); await page.keyboard.type('1.4'); await page.keyboard.press('Enter'); await wait(700);
  const tot = await page.evaluate(() => document.querySelector('.touch-total-num')?.textContent.replace(/\s+/g, ' ').trim());
  ok(/686/.test(tot || ''), `typing 1.4 in the basket makes it 686.00 (${tot})`);
  await page.screenshot({ path: `${OUT}/till-basket.png` });
  // pay
  await page.click('.touch-pay-btn'); await wait(2500);
  const done = await page.evaluate(() => document.querySelector('.ui-modal')?.textContent.replace(/\s+/g, ' ').trim() || '');
  ok(/تمت الفاتورة/.test(done) && /686/.test(done), `the sale went through at 686 («${done.slice(0, 60)}»)`);
  await page.screenshot({ path: `${OUT}/till-paid.png` });

  // the breakdown form: كندوز now has a price; take أجنحة's plan (poultry) where أجنحة has none
  // (the old test Chrome sometimes misses the load of a second goto: plain navigation instead)
  await page.evaluate(() => { location.href = '/butcher/breakdowns'; }); await wait(4000);
  lines.push(`     at ${await page.evaluate(() => location.pathname)}`);
  // the window under «تمت الفاتورة» first
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => /تشفية جديدة/.test(x.textContent || ''))?.click());
  await page.waitForSelector('.ui-modal select', { timeout: 10000 }).catch(() => undefined); await wait(800);
  const plans = await page.evaluate(() => [...document.querySelectorAll('.ui-modal select option')].map((x) => x.textContent.trim()));
  const pick = plans.find((x) => /فراخ/.test(x));
  await page.evaluate((label) => { const s = document.querySelector('.ui-modal select'); const opt = [...s.options].find((x) => x.textContent.trim() === label); s.value = opt.value; s.dispatchEvent(new Event('change', { bubbles: true })); }, pick);
  await wait(800);
  // source, weight, heads, cost are the first boxes; then a weight per cut
  await page.evaluate(() => {
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; d.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    const boxes = [...document.querySelectorAll('.ui-modal .ui-field input, .ui-modal input.ui-control')];
    const byLabel = (re) => [...document.querySelectorAll('.ui-modal .ui-field')].find((f) => re.test(f.textContent || ''))?.querySelector('input');
    set(byLabel(/الوزن اللي دخل/), '120'); set(byLabel(/اتشترت بكام/), '11000');
    const src = byLabel(/الذبيحة أو الدفعة/); if (src && !src.value) set(src, 'فراخ — اختبار');
    const rows = [...document.querySelectorAll('.ui-modal tbody tr')];
    for (const r of rows) { const w = r.querySelector('td:nth-child(3) input'); if (w) set(w, '10'); }
  });
  await wait(700);
  const priceBox = await page.evaluate(() => [...document.querySelectorAll('.ui-modal tbody tr')].filter((r) => r.querySelector('td:nth-child(4) input')).map((r) => r.querySelector('td')?.textContent.trim()));
  ok(priceBox.includes('أجنحة'), `cuts with no price get a kilo-price box in the breakdown (${priceBox.join('، ')})`);
  await page.screenshot({ path: `${OUT}/breakdown-price.png` });
  await page.evaluate(() => [...document.querySelectorAll('.ui-modal button')].find((x) => /سجّل التشفية/.test(x.textContent || ''))?.click()); await wait(1000);
  // the question must be ON TOP of the breakdown window (a dialog opened from inside another one)
  const ask = await page.evaluate(() => { const m = [...document.querySelectorAll('.ui-modal')].find((x) => x.textContent.includes('فيه قطعيات من غير سعر')); if (!m) return 'none';
    const r = m.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + 20); return m.contains(top) ? 'on top' : 'hidden behind'; });
  ok(ask === 'on top', `saving with a weighed cut and no price asks first, on top of the breakdown window (${ask})`);
  await page.screenshot({ path: `${OUT}/breakdown-ask.png` });
  fs.writeFileSync(`${OUT}/report-butcher.txt`, lines.join('\n') + `\nfailed=${failed}\n`);
  console.log(lines.join('\n')); console.log(`failed=${failed}`);
  await b.close();
})().catch((e) => { console.error('qa failed', e.message); fs.writeFileSync(`${OUT}/report-butcher.txt`, lines.join('\n') + `\nqa failed ${e.message}\n`); process.exit(1); });
