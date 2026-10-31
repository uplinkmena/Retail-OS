// Visual QA (M1–M11) against a THROWAWAY instance: seeds three stores (one per look) through the API, then screenshots
// the platform console and each store's back office at desktop and phone widths, collecting console errors and overflow.
// docker run --rm --network retail-qa -e BASE=http://retail-qa:3000 -e QA_EMAIL=… -e QA_PASSWORD=… \
//   -v $PWD/deploy/qa:/qa:ro -v $PWD/qa-shots:/out --entrypoint node zenika/alpine-chrome:with-puppeteer /qa/shots.js
const puppeteer = require('puppeteer');
const BASE = process.env.BASE || 'http://retail-qa:3000';
const WA_STUB = process.env.WA_STUB || 'http://retail-qa-wa:3000';
const OUT = process.env.OUT || '/out';
const errors = [];
/* ---------------------------------------------------------------- the automatic UI audit (runs inside the page) */
const AUDIT_FN = () => {
  const out = { contrast: [], small: [], unnamed: 0, noalt: 0, theme: document.documentElement.dataset.theme || '' };
  const parse = (c) => {
    let m = c.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = c.match(/^color\(srgb ([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s\/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    return null;
  };
  const over = (t, b) => { const a = t.a + b.a * (1 - t.a); return a === 0 ? { r: 0, g: 0, b: 0, a: 0 } : { r: (t.r * t.a + b.r * b.a * (1 - t.a)) / a, g: (t.g * t.a + b.g * b.a * (1 - t.a)) / a, b: (t.b * t.a + b.b * b.a * (1 - t.a)) / a, a }; };
  function bgOf(el) {
    const layers = []; let n = el; let opaque = false;
    while (n && n.nodeType === 1) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.999) { opaque = true; break; } }
      n = n.parentElement;
    }
    let base = opaque ? layers.pop() : { r: 255, g: 255, b: 255, a: 1 };
    for (const l of layers.reverse()) base = over(l, base);
    return base;
  }
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const opacityOf = (el) => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const visible = (el) => {
    const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    if (el.closest('[aria-hidden="true"], .sr-only, [hidden]')) return false;
    return opacityOf(el) > 0.05;
  };
  const sel = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
  const bump = (map, key, make) => { const e = map.get(key); if (e) e.count++; else map.set(key, { ...make(), count: 1 }); };

  /* 1. contrast of every piece of text, with the opacity of every ancestor folded in */
  const cmap = new Map();
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE'].includes(el.tagName.toUpperCase()) || el.closest('svg')) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!own.length || !visible(el)) continue;
    if (el.closest('button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled="true"], label:has(input:disabled)')) continue;
    const cs = getComputedStyle(el); const fg = parse(cs.color); if (!fg) continue;
    const bg = bgOf(el); if (!bg) continue;
    const a = fg.a * opacityOf(el);
    const eff = a < 0.999 ? over({ ...fg, a }, bg) : fg;
    const r = ratio(eff, bg);
    const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (r < need - 0.01) bump(cmap, `${sel(el)}|${cs.color}|${bg.r | 0},${bg.g | 0},${bg.b | 0}|${a.toFixed(2)}`, () => ({ sel: sel(el), ratio: Math.round(r * 100) / 100, need, size, fg: cs.color, bg: `rgb(${bg.r | 0},${bg.g | 0},${bg.b | 0})`, alpha: Number(a.toFixed(2)), sample: own[0].textContent.trim().slice(0, 40) }));
  }
  out.contrast = [...cmap.values()].sort((x, y) => y.count - x.count).slice(0, 25);

  /* 2. touch targets: buttons, links, fields, chips — under 44px on the short side (inline text links are exempt) */
  const smap = new Map();
  const nodes = document.querySelectorAll('a[href], button, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, [role=button], [role=tab], [role=radio], [role=option], [role=switch], summary, label:has(input[type=checkbox]), label:has(input[type=radio])');
  for (const el of nodes) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el); if (el.tagName === 'A' && cs.display === 'inline') continue;
    if (el.closest('svg')) continue;
    const r = el.getBoundingClientRect(); const min = Math.min(r.width, r.height);
    if (min < 44) bump(smap, `${sel(el)}|${Math.round(r.width)}x${Math.round(r.height)}`, () => ({ sel: sel(el), w: Math.round(r.width), h: Math.round(r.height), sample: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 30) }));
  }
  out.small = [...smap.values()].sort((x, y) => y.count - x.count).slice(0, 25);

  /* 3. a name for every control, an alt for every picture */
  const un = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')].filter((e) => {
    if (e.closest('[aria-hidden="true"]') || e.offsetParent === null) return false;
    return !(e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent.trim() || (e.id && document.querySelector(`label[for="${e.id}"]`)) || e.closest('label') || e.getAttribute('placeholder'));
  });
  out.unnamed = un.length; out.unnamedHtml = un.slice(0, 3).map((e) => e.outerHTML.slice(0, 110));
  out.noalt = [...document.querySelectorAll('img')].filter((i) => i.offsetParent !== null && !i.hasAttribute('alt')).length;
  return out;
};
const audits = [];

const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const zlib = require('zlib');
/** A plain square PNG with two colour bands (stands in for a product photo). */
function png(rgb1, rgb2, size = 96) {
  const row = (y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => (y < size * 0.62 ? rgb1 : rgb2)).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, (_, y) => row(y)));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function gtin(body12) { let s = 0; for (let i = 0; i < 12; i++) s += Number(body12[11 - i]) * (i % 2 === 0 ? 3 : 1); return body12 + ((10 - (s % 10)) % 10); }
const CATALOG = {
  'yasmin-market': [['زيت عباد الشمس 800 مل', 89, [233, 176, 60]], ['أرز مصري فاخر 1 كجم', 38, [236, 228, 212]], ['سكر أبيض 1 كجم', 36.5, [240, 240, 240]], ['شاي ناعم 250 جم', 65, [180, 40, 40]], ['مكرونة قلم 400 جم', 18, null], ['لبن كامل الدسم 1 لتر', 42, [60, 120, 200]], ['مياه معدنية 1.5 لتر', 9, null], ['بيض أحمر كرتونة 30', 190, null]],
  'fashion-house': [['تيشيرت قطن', 250, [30, 60, 110]], ['بنطلون جينز', 650, [50, 80, 140]], ['كوتشي رياضي', 1200, null], ['شنطة جلد', 900, [120, 80, 50]], ['قميص كتان', 480, null]],
  'baraka-roastery': [['بن محوّج', 480, [90, 60, 40]], ['لوز محمص', 620, [210, 170, 120]], ['كاجو', 780, null], ['لب سوري', 160, [230, 220, 200]], ['فستق حلبي', 950, null]],
};

/**
 * QA only: the seeding signs several customers in through the real OTP door, which uses up the per-IP ceiling
 * the browser then needs. Clearing just the rate-limit keys keeps every other ceiling honest.
 */
function redisCmd(...args) {
  const net = require('net');
  const url = new URL(process.env.REDIS_URL || 'redis://retail-qa-redis:6379');
  return new Promise((resolve) => {
    const sock = net.connect(Number(url.port || 6379), url.hostname, () => {
      sock.write(`*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join(''));
    });
    let buf = '';
    sock.on('data', (d) => { buf += d.toString(); if (buf.endsWith('\r\n')) { sock.end(); resolve(buf); } });
    sock.on('error', () => resolve(''));
    sock.setTimeout(3000, () => { sock.destroy(); resolve(''); });
  });
}
async function clearRateLimits() {
  const r = await redisCmd('KEYS', 'rl:*');
  for (const k of r.split('\r\n').filter((l) => l.startsWith('rl:'))) await redisCmd('DEL', k);
}

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`);
  return d;
}
async function seed() {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const stores = [
    { template: 'SUPERMARKET', name: 'ماركت الياسمين', slug: 'yasmin-market', look: 'pro', city: 'القاهرة', warehouses: true, expiry: true },
    { template: 'FASHION', name: 'بيت الموضة', slug: 'fashion-house', look: 'raff', city: 'الإسكندرية', warehouses: true, expiry: false },
    { template: 'ROASTERY', name: 'محمصة البركة', slug: 'baraka-roastery', look: 'souq', city: 'المنصورة', warehouses: false, expiry: true },
  ];
  for (const s of stores) {
    const exists = await api(p, 'GET', `/api/v1/platform/slug-check?slug=${s.slug}`);
    if (!exists.ok) continue;
    await api(p, 'POST', '/api/v1/platform/tenants', { template: s.template, name: s.name, slug: s.slug, look: s.look, phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: s.city, address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'إبراهيم ناجي', username: 'owner', password: PW1 } });
    const o = {};
    await api(o, 'POST', '/api/v1/auth/login', { store: s.slug, username: 'owner', password: PW1 });
    await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
    const roles = await api(o, 'GET', '/api/v1/roles');
    const role = (c) => roles.find((r) => r.code === c)?.id;
    const staff = [['منى عادل', 'mona', 'cashier'], ['كريم سامي', 'karim', 'manager'], ['هالة محمود', 'hala', roles.some((r) => r.code === 'inventory_manager') ? 'inventory_manager' : 'cashier']];
    for (const [name, username, code] of staff) await api(o, 'POST', '/api/v1/users', { name, username, role_ids: [role(code)], all_branches: true });
    if (s.template === 'SUPERMARKET') await api(o, 'POST', '/api/v1/branches', { name: 'فرع المعادي', city: 'القاهرة', address: 'شارع 9، المعادي', phone: '0225551111' });
    const meta = await api(o, 'GET', '/api/v1/catalog/meta');
    const piece = meta.units.find((u) => u.code === 'piece').id;
    const made = [];
    let n = 0;
    for (const [name, price, color] of CATALOG[s.slug]) {
      n++;
      const code = gtin('622' + String(s.slug.length).padStart(2, '0') + String(n).padStart(7, '0'));
      const p = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: meta.categories[n % meta.categories.length].id, variants: [{ price, cost: Math.round(price * 0.78 * 100) / 100, barcodes: [code] }] });
      p.barcode = code;
      if (color) {
        const r = await fetch(`${BASE}/api/v1/products/${p.id}/images`, { method: 'POST', headers: { 'Content-Type': 'image/png', Origin: BASE, Cookie: o.c }, body: png(color, [255, 255, 255]) });
        if (!r.ok) throw new Error('image upload ' + r.status);
      }
      made.push(p);
    }
    await seedStock(o, s, made, piece);
    await seedWhatsApp(o, s);
    await seedLoyalty(o, s);
    s.till = await seedTill(o, s, made);
    s.orders = await seedOrders(o, s, made);
    s.loyalty = await seedFeedback(o, s, made);
    s.supply = await seedSupply(o, s, made);
    s.services = await seedServices(o, s, made);
    s.offline = await seedOffline(o, s, made);
    s.intel = await seedIntel(o, s, made);
  }
  return stores;
}

/** The store's WhatsApp, pointed at the stand-in carrier: linked before the first sale so a receipt really queues. */
async function seedWhatsApp(o, s) {
  const on = await api(o, 'GET', '/api/v1/whatsapp').catch(() => null);
  if (!on) return;
  await api(o, 'PUT', '/api/v1/whatsapp/connection', { api_key: 'sk_test_qa_shots_key', base_url: WA_STUB, sender_phone: '01055500' + String(s.slug.length).padStart(3, '0') });
  await api(o, 'PUT', '/api/v1/whatsapp/settings', {
    owner_phones: ['01011223344'],
    quiet: { enabled: false, from: '22:00', to: '09:00' },
    daily_report: { enabled: true, time: '21:00' },
    alerts: { low_stock: true, expiry: true, shift_variance: true },
  }).catch(() => undefined);
  await api(o, 'POST', '/api/v1/whatsapp/test', { phone: '01011223344' }).catch(() => undefined);
}

/**
 * The points programme, switched on before anything is sold, so the sales that follow really earn points and
 * the loyalty screens are showing arithmetic rather than a seeded number.
 */
async function seedLoyalty(o, s) {
  for (const m of ['crm', 'loyalty', 'promotions', 'referrals', 'reviews', 'customer_requests', 'back_in_stock']) {
    await api(o, 'PUT', `/api/v1/modules/${m}`, { enabled: true }).catch(() => undefined);
  }
  await api(o, 'PUT', '/api/v1/settings/loyalty', {
    enabled: true, earn_per_currency: 1, point_value: 0.1, min_redeem: 100, max_redeem_pct: 50, expiry_months: 12,
    tiers: [
      { key: 'bronze', name: 'برونزي', min_points: 0, earn_multiplier: 1, discount_pct: 0 },
      { key: 'silver', name: 'فضي', min_points: 1000, earn_multiplier: 1.25, discount_pct: 3 },
      { key: 'gold', name: 'ذهبي', min_points: 5000, earn_multiplier: 1.5, discount_pct: 5 },
    ],
    referral: { enabled: true, referrer_points: 200, referee_points: 100, min_first_order: 100 },
  }).catch(() => undefined);
}

/**
 * The part of the shop that only customers can write: reviews, requests and a waiting list. They are seeded
 * through the customer's own app, signing in with the stand-in carrier's code, because that is the only door
 * they have — which also proves that door works.
 */
async function seedFeedback(o, s, products) {
  const on = await api(o, 'GET', '/api/v1/loyalty').catch(() => null);
  if (!on) return null;

  // coupons a shop would really have: one running, one worth a fixed amount, one put on hold
  await api(o, 'POST', '/api/v1/coupons', { code: 'AHLAN10', name: 'خصم الترحيب', kind: 'percent', value: 10, max_discount: 50, min_order: 100, usage_limit: 200, per_customer_limit: 1, channels: ['pos', 'online'], status: 'active' }).catch(() => undefined);
  await api(o, 'POST', '/api/v1/coupons', { code: 'TAWSEEL', name: 'التوصيل علينا', kind: 'amount', value: 20, min_order: 150, per_customer_limit: 2, channels: ['online'], status: 'active' }).catch(() => undefined);
  await api(o, 'POST', '/api/v1/coupons', { code: 'RAMADAN25', name: 'عرض رمضان', kind: 'percent', value: 25, max_discount: 120, min_order: 200, usage_limit: 500, per_customer_limit: 1, channels: ['pos', 'online'], status: 'paused' }).catch(() => undefined);

  if (s.till?.customer) {
    await api(o, 'POST', `/api/v1/customers/${s.till.customer}/points`, { points: 250, reason: 'اعتذار عن تأخير التوصيل', notify: false }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/customers/${s.till.customer}/coupon`, { kind: 'percent', value: 15, days: 30, reason: 'عميل دائم', notify: false }).catch(() => undefined);
  }

  // one order all the way to the customer's hands, so there is something real to rate
  let done = null;
  if (s.orders?.customer && s.till?.register) {
    const meta = await api(o, 'GET', '/api/v1/orders/meta').catch(() => null);
    const branch = meta?.branches?.[0];
    if (branch) {
      const placed = await api(o, 'POST', '/api/v1/orders', { type: 'pickup', branch_id: branch.id, customer_id: s.orders.customer, lines: [{ variant_id: products[0].variants[0].id, qty: 2 }] }).catch(() => null);
      if (placed) {
        await api(o, 'POST', `/api/v1/orders/${placed.order.id}/status`, { status: 'confirmed' }).catch(() => undefined);
        const ready = await api(o, 'POST', `/api/v1/orders/${placed.order.id}/status`, { status: 'ready' }).catch(() => null);
        const paid = await api(o, 'POST', `/api/v1/orders/${placed.order.id}/complete`, {
          register_id: s.till.register, pickup_code: ready?.pickup_code,
          payments: [{ method: 'cash', amount: Math.ceil(Number(placed.order.total) / 10) * 10 }],
        }).catch(() => null);
        if (paid) done = placed.order.id;
      }
    }
  }

  /** Signs a customer in the way a customer does: a code to their own phone, from the stand-in carrier. */
  async function shopper(phone, name) {
    const jar = {};
    const start = await api(jar, 'POST', `/api/v1/shop/${s.slug}/login/start`, { phone, name }).catch(() => null);
    if (!start) return null;
    await api(jar, 'POST', `/api/v1/shop/${s.slug}/login/verify`, { pending_id: start.pending_id, code: '123456' }).catch(() => null);
    return jar;
  }

  const her = await shopper(s.orders?.phone || '01099887766', 'منى العميلة');
  if (her) {
    if (done) await api(her, 'POST', `/api/v1/shop/${s.slug}/reviews`, { subject: 'order', order_id: done, rating: 5, comment: 'الطلب كان مظبوط والتعامل محترم جدًا.' }).catch(() => undefined);
    await api(her, 'POST', `/api/v1/shop/${s.slug}/requests`, { kind: 'product', subject: 'عايزة صنف تاني من نفس النوع', body: 'لو أمكن تجيبوا الحجم الكبير كمان.' }).catch(() => undefined);
    await api(her, 'POST', `/api/v1/shop/${s.slug}/stock-alerts`, { variant_id: products[3].variants[0].id }).catch(() => undefined);
  }
  const others = [['01188776655', 'سارة فتحي', 4, 'الأسعار كويسة والتوصيل سريع.'], ['01244332211', 'طارق عبد الله', 5, 'أحسن مكان في المنطقة.'], ['01566778899', 'نهى إبراهيم', 3, 'الجودة حلوة بس الانتظار طويل شوية.']];
  for (const [phone, name, rating, comment] of others) {
    const jar = await shopper(phone, name);
    if (jar) await api(jar, 'POST', `/api/v1/shop/${s.slug}/reviews`, { subject: 'store', rating, comment }).catch(() => undefined);
  }

  // somebody reads them: two go up, one is answered, and one is left waiting so the queue is not empty
  const queue = await api(o, 'GET', '/api/v1/reviews?limit=20').catch(() => null);
  const items = queue?.items || [];
  for (const r of items.slice(0, 2)) await api(o, 'POST', `/api/v1/reviews/${r.id}/moderate`, { status: 'published' }).catch(() => undefined);
  if (items[0]) await api(o, 'POST', `/api/v1/reviews/${items[0].id}/reply`, { reply: 'شكرًا لكلامك الجميل — نورتنا 🌹' }).catch(() => undefined);

  const asks = await api(o, 'GET', '/api/v1/customer-requests?limit=10').catch(() => null);
  if (asks?.items?.[0]) await api(o, 'POST', `/api/v1/customer-requests/${asks.items[0].id}/status`, { status: 'in_progress' }).catch(() => undefined);
  return { order: done };
}

/** A register, an open drawer, a customer and a few real sales — so the till screens have something to show. */
async function seedTill(o, s, products) {
  const boot = await api(o, 'GET', '/api/v1/pos/boot').catch(() => null);
  if (!boot) return null;
  const branches = await api(o, 'GET', '/api/v1/branches');
  const branch = branches.branches[0];
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch.id, warehouse_id: branch.warehouses?.[0]?.id || null, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  const cust = await api(o, 'POST', '/api/v1/customers', { name: 'أحمد مصطفى', phone: '01012345678', credit_limit: 500, tags: ['دائم'], status: 'active' }).catch(() => null);
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 }).catch(() => undefined);
  const line = (p, qty) => ({ variant_id: p.variants[0].id, qty });
  const sales = [];
  for (const [take, pay, withCustomer] of [[[[0, 2], [2, 1]], 'cash', false], [[[1, 3]], 'card', true], [[[3, 1], [0, 1]], 'cash', false]]) {
    const lines = take.map(([i, qty]) => line(products[i % products.length], qty));
    const priced = await api(o, 'POST', '/api/v1/pos/price', { lines });
    const sale = await api(o, 'POST', '/api/v1/pos/sales', {
      register_id: reg.id, lines, customer_id: withCustomer && cust ? cust.id : null,
      payments: [{ method: pay, amount: pay === 'cash' ? Math.ceil(priced.total / 50) * 50 : priced.total }],
    }).catch(() => null);
    if (sale) sales.push(sale);
  }
  // close the drawer one pound short and open a fresh one: the shift list then shows both states, and the
  // difference is exactly what the owner's alert is for
  const mine = await api(o, 'GET', '/api/v1/pos/boot').catch(() => null);
  if (mine?.shift?.id) {
    const cur = await api(o, 'GET', `/api/v1/pos/shifts/${mine.shift.id}`).catch(() => null);
    const expected = Number(cur?.totals?.expected_cash ?? 0);
    await api(o, 'POST', `/api/v1/pos/shifts/${mine.shift.id}/close`, { counted_cash: Math.max(0, expected - 15), note: 'فرق في العد' }).catch(() => undefined);
    await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 300 }).catch(() => undefined);
  }
  return { register: reg.id, sale: sales[0]?.id || null, customer: cust?.id || null, barcodes: products.map((p) => p.barcode).filter(Boolean) };
}

/**
 * Orders in every state the board can show, so the screens are not empty: one waiting, one being prepared, one
 * ready to collect with its code, and one out with a driver. The customer who placed them is the one the shop
 * screenshots later sign in as.
 */
const SHOPPER_PHONE = '01099887766';
async function seedOrders(o, s, products) {
  const meta = await api(o, 'GET', '/api/v1/orders/meta').catch(() => null);
  if (!meta || !meta.branches.length) return null;
  const branch = meta.branches[0];
  const zone = await api(o, 'POST', '/api/v1/delivery-zones', { name: 'المعادي', fee: 20, min_order: 0, free_over: 500, eta_minutes: 45, sort: 0, status: 'active' }).catch(() => null);
  await api(o, 'PUT', '/api/v1/settings/orders', { accepting: true, min_order: 0, pickup_minutes: 30, delivery_minutes: 45, auto_confirm: false }).catch(() => undefined);

  const cust = await api(o, 'POST', '/api/v1/customers', { name: 'منى العميلة', phone: SHOPPER_PHONE, credit_limit: 0, tags: [], status: 'active' })
    .catch(async () => (await api(o, 'GET', `/api/v1/customers/search?q=${SHOPPER_PHONE}`)).items[0]);
  let addr = null;
  if (zone) addr = await api(o, 'POST', `/api/v1/customers/${cust.id}/addresses`, { street: 'شارع ٩، المعادي', building: '12', floor: '3', landmark: 'جنب الصيدلية', zone_id: zone.id }).catch(() => null);

  const line = (i, qty) => ({ variant_id: products[i % products.length].variants[0].id, qty });
  const made = [];
  const place = async (body) => { const r = await api(o, 'POST', '/api/v1/orders', body).catch(() => null); if (r) made.push(r.order); return r?.order; };

  await place({ type: 'pickup', branch_id: branch.id, customer_id: cust.id, lines: [line(0, 2), line(1, 1)], note: 'من غير أكياس' });
  const prep = await place({ type: 'pickup', branch_id: branch.id, customer_id: cust.id, lines: [line(2, 3)] });
  const ready = await place({ type: 'pickup', branch_id: branch.id, customer_id: cust.id, lines: [line(3, 1), line(0, 1)] });
  const road = addr ? await place({ type: 'delivery', branch_id: branch.id, customer_id: cust.id, address_id: addr.id, lines: [line(1, 2)] }) : null;

  const move = (id, status) => api(o, 'POST', `/api/v1/orders/${id}/status`, { status }).catch(() => undefined);
  if (prep) { await move(prep.id, 'confirmed'); await move(prep.id, 'preparing'); }
  if (ready) { await move(ready.id, 'confirmed'); await move(ready.id, 'ready'); }
  if (road) {
    await move(road.id, 'confirmed'); await move(road.id, 'ready');
    const me = await api(o, 'GET', '/api/v1/me').catch(() => null);
    if (me) { await api(o, 'POST', `/api/v1/orders/${road.id}/assign`, { driver_id: me.user.id }).catch(() => undefined); await move(road.id, 'out_for_delivery'); }
  }
  return { customer: cust.id, phone: SHOPPER_PHONE, order: ready?.id || made[0]?.id || null, zone: zone?.id || null };
}

/** Real stock behind the screens: goods received, a shortage, lots with dates, a transfer on the way and an open count. */
/**
 * The other side of the counter: suppliers with a balance that adds up, purchase orders in every state the
 * board can show, a wholesale list with a shop on it, a rep's round, and offers that come off a basket on
 * their own. Seeded last, so the offers are live by the time the till screenshots are taken.
 */
async function seedSupply(o, s, products) {
  const meta = await api(o, 'GET', '/api/v1/inventory/meta').catch(() => null);
  if (!meta || !meta.warehouses.length) return null;
  for (const m of ['suppliers', 'purchasing', 'wholesale', 'representatives']) {
    await api(o, 'PUT', `/api/v1/modules/${m}`, { enabled: true }).catch(() => undefined);
  }
  if (!(await api(o, 'GET', '/api/v1/suppliers').catch(() => null))) return null;
  const wh = meta.warehouses[0].id;
  const branches = await api(o, 'GET', '/api/v1/branches');
  const branch = branches.branches[0];
  const cost = (p, f = 0.74) => Math.round(Number(p.variants[0].price) * f * 100) / 100;

  const nile = await api(o, 'POST', '/api/v1/suppliers', {
    name: 'شركة النيل للتوزيع', phone: '01099001122', contact_name: 'محمود عبد الله', address: 'المنطقة الصناعية، العبور',
    terms: 'credit', credit_days: 30, credit_limit: 50000, lead_time_days: 2, min_order: 2000, tags: ['جملة'], status: 'active',
  });
  await api(o, 'POST', `/api/v1/suppliers/${nile.id}/reps`, { name: 'محمود المندوب', phone: '01099001133', title: 'مندوب مبيعات', is_primary: true });
  await api(o, 'POST', `/api/v1/suppliers/${nile.id}/reps`, { name: 'سامي حسن', phone: '01099001144', title: 'محاسب' });
  await api(o, 'POST', `/api/v1/suppliers/${nile.id}/entries`, { kind: 'opening', amount: 1200, note: 'رصيد أول المدة' });
  const local = await api(o, 'POST', '/api/v1/suppliers', {
    name: 'مورد البلد', phone: '01055667788', contact_name: 'عم رجب', terms: 'cash', credit_days: 0, lead_time_days: 1, min_order: 0, tags: [], status: 'active',
  });

  // what we normally take from each of them, so "order what is missing" has an answer
  await api(o, 'PUT', `/api/v1/suppliers/${nile.id}/items`, {
    items: products.slice(0, 3).map((p, i) => ({ variant_id: p.variants[0].id, supplier_sku: `NL-${100 + i}`, cost: cost(p), pack_size: 12, lead_time_days: 2, is_preferred: true })),
  });
  await api(o, 'PUT', `/api/v1/suppliers/${local.id}/items`, {
    items: products.slice(3, 5).map((p, i) => ({ variant_id: p.variants[0].id, supplier_sku: `BL-${i + 1}`, cost: cost(p, 0.8), pack_size: 1, is_preferred: true })),
  });

  const poLines = (from, to, qty) => products.slice(from, to).map((p, i) => ({ variant_id: p.variants[0].id, qty: qty[i] ?? 10, unit_cost: cost(p) }));
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

  // one still being written
  const draft = await api(o, 'POST', '/api/v1/purchase-orders', {
    supplier_id: local.id, warehouse_id: wh, expected_on: day(5), note: 'الكمية الأسبوعية', lines: poLines(3, 5, [20, 12]),
  });
  // one waiting for the supplier to answer — the link the supplier opens is the one screenshotted
  const waiting = await api(o, 'POST', '/api/v1/purchase-orders', {
    supplier_id: nile.id, warehouse_id: wh, expected_on: day(2), note: 'محتاجينها الصبح', lines: poLines(0, 3, [60, 40, 24]),
  });
  const sent = await api(o, 'POST', `/api/v1/purchase-orders/${waiting.order.id}/send`, {});
  // and one they answered, that then turned up short
  const arriving = await api(o, 'POST', '/api/v1/purchase-orders', {
    supplier_id: nile.id, warehouse_id: wh, expected_on: day(-1), note: 'طلب الأسبوع اللي فات', lines: poLines(0, 2, [30, 24]),
  });
  const link2 = await api(o, 'POST', `/api/v1/purchase-orders/${arriving.order.id}/send`, {});
  const token2 = String(link2.link).split('/po/')[1];
  const lines2 = (await api(o, 'GET', `/api/v1/purchase-orders/${arriving.order.id}`)).lines;
  await fetch(`${BASE}/api/v1/po/${token2}/respond`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: JSON.stringify({ action: 'amend', by: 'محمود', note: 'الأرز ناقص عندي، هبعت اللي موجود', lines: lines2.map((l, i) => ({ id: l.id, qty_confirmed: i === 1 ? Math.floor(Number(l.qty) / 2) : Number(l.qty) })) }),
  });
  const ready = (await api(o, 'GET', `/api/v1/purchase-orders/${arriving.order.id}`)).lines;
  await api(o, 'POST', `/api/v1/purchase-orders/${arriving.order.id}/receive`, {
    reference: 'INV-88214', note: 'استلام جزئي', bill: true,
    lines: [{ line_id: ready[0].id, qty: Math.floor(Number(ready[0].qty) * 0.6), unit_cost: Number(ready[0].unit_cost) }],
  });
  await api(o, 'POST', `/api/v1/suppliers/${nile.id}/payments`, { amount: 900, method: 'transfer', reference: 'TRF-4471', note: 'دفعة على الحساب' }).catch(() => undefined);

  // wholesale: a list with a quantity step, and a shop that buys at it
  const list = await api(o, 'POST', '/api/v1/price-lists', { code: 'GOMLA', name: 'أسعار الجملة', kind: 'wholesale', discount_pct: 8, min_order: 500, note: 'للمحلات اللي بتاخد بالكرتونة', status: 'active' });
  await api(o, 'PUT', `/api/v1/price-lists/${list.id}/items`, {
    items: products.slice(0, 4).flatMap((p) => [
      { variant_id: p.variants[0].id, min_qty: 1, price: Math.round(Number(p.variants[0].price) * 0.88 * 100) / 100 },
      { variant_id: p.variants[0].id, min_qty: 12, price: Math.round(Number(p.variants[0].price) * 0.82 * 100) / 100 },
    ]),
  });
  const shop = await api(o, 'POST', '/api/v1/customers', {
    name: 'محل النور للجملة', phone: '01066554433', address: 'شارع السوق', tags: ['جملة'], credit_limit: 5000, status: 'active',
    kind: 'wholesale', price_list_id: list.id,
  }).catch(() => null);

  // the rep's round: the shop above belongs to whoever is signed in, and the day has something in it
  const me = await api(o, 'GET', '/api/v1/me').catch(() => null);
  if (shop && me?.user?.id && (await api(o, 'GET', '/api/v1/rep/day').catch(() => null))) {
    await api(o, 'POST', '/api/v1/reps/assign', { rep_id: me.user.id, customer_ids: [shop.id] }).catch(() => undefined);
    await api(o, 'POST', '/api/v1/rep/visits', { customer_id: shop.id, outcome: 'no_order', note: 'قال يعدّي تاني أسبوع' }).catch(() => undefined);
    await api(o, 'POST', '/api/v1/rep/orders', {
      customer_id: shop.id, branch_id: branch.id, type: 'pickup', payment_method: 'credit', note: 'يستلمها بنفسه',
      lines: products.slice(0, 2).map((p) => ({ variant_id: p.variants[0].id, qty: 12 })),
    }).catch(() => undefined);
  }

  // offers the shop wrote once: one off a single item (so the till shows it), one buy-and-get, one bundle, one on hold
  const cats = await api(o, 'GET', '/api/v1/catalog/meta');
  const cat = cats.categories[0]?.id;
  const mk = (body) => api(o, 'POST', '/api/v1/promotions', body).catch(() => undefined);
  await mk({ code: 'AFTTAH', name: 'خصم الافتتاح', kind: 'percent', value: 10, scope: 'variant', scope_ids: [products[0].variants[0].id], channels: ['pos', 'online'], priority: 10, status: 'active' });
  await mk({ code: 'ETNENWWAHED', name: 'اشترِ ٢ خُد ١', kind: 'buy_x_get_y', buy_qty: 2, get_qty: 1, scope: 'variant', scope_ids: [products[2].variants[0].id], channels: ['pos'], priority: 20, status: 'active' });
  if (cat) await mk({ code: 'TALATA', name: '٣ بسعر خاص', kind: 'bundle', bundle_qty: 3, bundle_price: Math.round(Number(products[0].variants[0].price) * 2.5), scope: 'category', scope_ids: [cat], channels: ['pos', 'online'], priority: 30, min_amount: 200, status: 'active' });
  await mk({ code: 'ELGOMAA', name: 'عرض الجمعة', kind: 'percent', value: 15, scope: 'all', days: [5], time_from: '16:00', time_to: '23:00', channels: ['pos'], priority: 40, status: 'paused' });

  return { draft: draft.order.id, sent: waiting.order.id, arriving: arriving.order.id, portal: String(sent.link).split('/po/')[1], supplier: nile.id, list: list.id };
}

/**
 * The service side of a shop, seeded so its screens are showing real work rather than an empty state: a diary
 * with hours in it and bookings in several states, a queue with people standing in it, a package somebody is
 * halfway through, devices on the bench, a warranty, a used phone bought in, an instalment plan being paid,
 * a return on its way back to a supplier, and one weekly basket saved from the customer's own phone.
 */
async function seedServices(o, s, products) {
  for (const m of ['appointments', 'queue', 'memberships', 'repairs', 'warranty', 'trade_in', 'credit_accounts', 'installments', 'recurring_orders']) {
    await api(o, 'PUT', `/api/v1/modules/${m}`, { enabled: true }).catch(() => undefined);
  }
  const meta = await api(o, 'GET', '/api/v1/services/meta').catch(() => null);
  if (!meta || !meta.branches.length) return null;
  const branch = meta.branches[0].id;
  const me = await api(o, 'GET', '/api/v1/me');
  const team = (meta.staff || []).filter((u) => u.id !== me.user.id).slice(0, 2);
  const cat = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = cat.units.find((u) => u.code === 'piece').id;

  await api(o, 'PUT', '/api/v1/settings/services', {
    slot_minutes: 30, lead_minutes: 30, horizon_days: 30, buffer_minutes: 5, reminder_hours: 6,
    online_booking: true, deposit_pct: 20, queue_notify_ahead: 1,
  }).catch(() => undefined);

  // what the shop sells by the hour
  const SERVICES = [['قص وتصفيف', 120, 45], ['صبغة وفرد', 450, 90], ['عناية بالبشرة', 300, 60], ['مناكير', 90, 30]];
  const svc = [];
  for (const [name, price, minutes] of SERVICES) {
    const p = await api(o, 'POST', '/api/v1/products', { name, kind: 'service', base_unit_id: piece, duration_minutes: minutes, variants: [{ price, cost: Math.round(price * 0.25) }] }).catch(() => null);
    if (p) svc.push(p);
  }
  if (!svc.length) return null;

  // when the shop is open, and who does what
  const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, from_time: '10:00', to_time: '22:00' }));
  await api(o, 'PUT', '/api/v1/work-hours', { branch_id: branch, days: hours }).catch(() => undefined);
  if (team[0]) await api(o, 'PUT', '/api/v1/work-hours', { branch_id: branch, user_id: team[0].id, days: hours.map((d) => ({ ...d, to_time: '18:00' })) }).catch(() => undefined);
  const doers = [me.user.id, ...team.map((u) => u.id)];
  for (const p of svc) await api(o, 'PUT', '/api/v1/service-staff', { product_id: p.id, staff: doers.map((id) => ({ user_id: id, commission_pct: 10 })) }).catch(() => undefined);
  // somebody is away tomorrow afternoon, so the free times are not a straight line
  const away = new Date(Date.now() + 86400000); away.setHours(15, 0, 0, 0);
  if (team[0]) await api(o, 'POST', '/api/v1/time-off', { user_id: team[0].id, starts_at: away.toISOString(), ends_at: new Date(away.getTime() + 3 * 3600000).toISOString(), reason: 'ظرف عائلي' }).catch(() => undefined);

  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const slotsFor = async (date, ids, staffId) =>
    (await api(o, 'GET', `/api/v1/appointments/slots?branch_id=${branch}&date=${date}&product_ids=${ids.join(',')}${staffId ? `&staff_id=${staffId}` : ''}`).catch(() => ({ slots: [] }))).slots;

  const book = async (date, ids, staffId, who, pick = 0) => {
    const slots = await slotsFor(date, ids, staffId);
    if (!slots[pick]) return null;
    return api(o, 'POST', '/api/v1/appointments', {
      branch_id: branch, starts_at: slots[pick].at, product_ids: ids, staff_id: staffId || null,
      customer_id: who.id || null, customer_label: who.label || null, phone: who.phone || null, note: who.note || null,
    }).catch(() => null);
  };
  const move = (id, status) => api(o, 'POST', `/api/v1/appointments/${id}/status`, { status }).catch(() => undefined);

  const her = s.till?.customer ? { id: s.till.customer } : { label: 'أحمد مصطفى', phone: '01012345678' };
  const today = day(0);
  // one on the chair now, one already finished and paid, one confirmed for later, one just booked
  const now = await book(today, [svc[0].id], doers[0], her);
  if (now) { await move(now.appointment.id, 'arrived'); await move(now.appointment.id, 'in_progress'); }
  const done = await book(today, [svc[3].id], doers[0], { label: 'هدى كمال', phone: '01233445566' }, 1);
  if (done) {
    await move(done.appointment.id, 'arrived');
    await move(done.appointment.id, 'in_progress');
    await api(o, 'POST', `/api/v1/appointments/${done.appointment.id}/finish`, {
      register_id: s.till?.register || null, payments: [{ method: 'cash', amount: Number(done.appointment.total) }],
    }).catch(() => undefined);
  }
  const later = await book(today, [svc[1].id], doers[1] || doers[0], { label: 'سلمى رأفت', phone: '01099887744' }, 2);
  if (later) await move(later.appointment.id, 'confirmed');
  // tomorrow, one with a deposit already in the drawer
  const deposit = await book(day(1), [svc[2].id], doers[0], { label: 'نرمين فؤاد', phone: '01555667788', note: 'أول مرة تجي' });
  if (deposit) await api(o, 'POST', `/api/v1/appointments/${deposit.appointment.id}/deposit`, { amount: Math.round(Number(deposit.appointment.total) * 0.2), from_drawer: true }).catch(() => undefined);
  await book(day(2), [svc[0].id, svc[3].id], doers[0], { label: 'منال سعيد', phone: '01066554411' });
  // and one that did not turn up, so the board is honest about that too
  const ghost = await book(day(-1), [svc[0].id], doers[0], { label: 'عميلة مجاتش', phone: '01000000123' }).catch(() => null);
  if (ghost) await move(ghost.appointment.id, 'no_show');

  // the queue: three standing, the first one already called and in the chair
  const tickets = [];
  for (const [label, phone, product] of [['عم رجب', '01000000088', svc[0].id], ['أم هاني', '01211223344', svc[3].id], ['سيد عبد الله', '01277889900', null]]) {
    const tk = await api(o, 'POST', '/api/v1/queue', { branch_id: branch, customer_label: label, phone, product_id: product }).catch(() => null);
    if (tk) tickets.push(tk);
  }
  const called = await api(o, 'POST', '/api/v1/queue/call', { branch_id: branch }).catch(() => null);
  if (called) await api(o, 'POST', `/api/v1/queue/${called.id}/status`, { status: 'serving' }).catch(() => undefined);

  // packages: two on the wall, one sold and halfway through
  const plan = await api(o, 'POST', '/api/v1/membership-plans', {
    code: 'QAT8', name: '٨ جلسات قص', kind: 'sessions', sessions: 8, price: 800, validity_days: 180,
    product_ids: [svc[0].id], branch_ids: [], note: 'الجلسة بـ١٠٠ بدل ١٢٠', status: 'active',
  }).catch(() => null);
  await api(o, 'POST', '/api/v1/membership-plans', {
    code: 'QAWALLET', name: 'محفظة ٢٠٠٠', kind: 'credit', credit: 2400, price: 2000, validity_days: 365,
    product_ids: [], branch_ids: [], note: 'بتدفع ٢٠٠٠ وتصرف ٢٤٠٠', status: 'active',
  }).catch(() => undefined);
  let mem = null;
  if (plan && s.till?.customer) {
    mem = await api(o, 'POST', '/api/v1/memberships', { customer_id: s.till.customer, plan_id: plan.id }).catch(() => null);
    if (mem) {
      await api(o, 'POST', `/api/v1/memberships/${mem.membership.id}/use`, { sessions: 1, kind: 'use', note: 'جلسة يوم الخميس' }).catch(() => undefined);
      await api(o, 'POST', `/api/v1/memberships/${mem.membership.id}/use`, { sessions: 1, kind: 'use', note: 'جلسة يوم السبت' }).catch(() => undefined);
    }
  }
  // and the hour on the chair is paid for out of it, so the invoice shows a package covering a service
  if (mem && now) {
    const second = await book(today, [svc[0].id], doers[0], { id: s.till.customer }, 3);
    if (second) {
      await move(second.appointment.id, 'arrived');
      await move(second.appointment.id, 'in_progress');
      await api(o, 'POST', `/api/v1/appointments/${second.appointment.id}/finish`, { register_id: s.till?.register || null, membership_id: mem.membership.id }).catch(() => undefined);
    }
  }

  // the bench: one waiting for the customer's answer, one ready to hand over, one already gone home
  const repairs = [];
  const open1 = await api(o, 'POST', '/api/v1/repairs', {
    branch_id: branch, device: 'iPhone 11 أسود', fault: 'الشاشة مكسورة والبطارية بتخلص بسرعة',
    customer_id: s.till?.customer || null, imei: '356938035643809', unlock_note: 'نقشة L', accessories: 'شاحن وجراب',
    technician_id: doers[1] || doers[0], warranty_days: 30,
  }).catch(() => null);
  if (open1) {
    await api(o, 'POST', `/api/v1/repairs/${open1.repair.id}/quote`, {
      diagnosis: 'الشاشة محتاجة تغيير، والبطارية عدّت ٨٠٠ دورة', quote_amount: 1400, labour_amount: 200,
      warranty_days: 30, technician_id: doers[1] || doers[0],
    }).catch(() => undefined);
    repairs.push(open1.repair.id);
  }
  const ready = await api(o, 'POST', '/api/v1/repairs', {
    branch_id: branch, device: 'Samsung A52', fault: 'مايشحنش', customer_label: 'كريم فؤاد', phone: '01122334455',
    imei: '354789101234567', accessories: 'الجهاز بس', technician_id: doers[0], warranty_days: 60,
  }).catch(() => null);
  if (ready) {
    await api(o, 'POST', `/api/v1/repairs/${ready.repair.id}/quote`, { diagnosis: 'منفذ الشحن محتاج تغيير', quote_amount: 350, labour_amount: 150, warranty_days: 60 }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${ready.repair.id}/answer`, { approved: true, by: 'كريم فؤاد' }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${ready.repair.id}/parts`, { variant_id: products[0].variants[0].id, qty: 1, unit_price: 200, note: 'منفذ شحن' }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${ready.repair.id}/status`, { status: 'repairing' }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${ready.repair.id}/status`, { status: 'ready' }).catch(() => undefined);
    repairs.push(ready.repair.id);
  }
  const gone = await api(o, 'POST', '/api/v1/repairs', {
    branch_id: branch, device: 'Oppo A54', fault: 'الصوت واطي', customer_label: 'هالة عيد', phone: '01566778811', technician_id: doers[0], warranty_days: 14,
  }).catch(() => null);
  if (gone) {
    await api(o, 'POST', `/api/v1/repairs/${gone.repair.id}/quote`, { diagnosis: 'السماعة مسدودة — تنضيف', quote_amount: 100, labour_amount: 100, warranty_days: 14 }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${gone.repair.id}/answer`, { approved: true, by: 'هالة عيد' }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${gone.repair.id}/status`, { status: 'repairing' }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${gone.repair.id}/status`, { status: 'ready' }).catch(() => undefined);
    await api(o, 'POST', `/api/v1/repairs/${gone.repair.id}/deliver`, { register_id: s.till?.register || null, payments: [{ method: 'cash', amount: 100 }] }).catch(() => undefined);
  }

  // a warranty written by hand, for something sold before the system existed
  await api(o, 'POST', '/api/v1/warranties', {
    item_label: 'تلاجة توشيبا 18 قدم', serial: 'TSH-2024-77120', months: 24,
    customer_label: 'مدحت السيد', phone: '01099001177', terms: 'الضمان على الكومبروسر فقط، والنقل على العميل.',
  }).catch(() => undefined);

  // used devices: one priced and waiting for an answer, one accepted, one already on the shelf
  const tins = [
    ['iPhone XR 64 جيجا', '353917102345678', 'good', 4200, 'سامي نبيل', '01000000099', { screen: true, battery: false, camera: true, water: true, box: false }],
    ['Redmi Note 10', '862104563217890', 'fair', 1800, 'ولاء أحمد', '01211224455', { screen: true, battery: true, charging: false, water: true }],
    ['Galaxy S20', '351234098765432', 'excellent', 6500, 'طارق منير', '01277330099', { screen: true, battery: true, camera: true, face_id: true, water: true, box: true }],
  ];
  const made = [];
  for (const [device, imei, grade, offered, label, phone, checks] of tins) {
    const r = await api(o, 'POST', '/api/v1/trade-ins', { branch_id: branch, device, imei, grade, offered, customer_label: label, phone, checks }).catch(() => null);
    if (r) made.push(r);
  }
  // the one that is paid onto an account has to be tied to one: credit is not something a walk-in can hold
  if (made[2] && s.till?.customer) {
    const tied = await api(o, 'POST', '/api/v1/trade-ins', {
      branch_id: branch, device: 'Galaxy S20', imei: '351234098765999', grade: 'excellent', offered: 6500,
      customer_id: s.till.customer, checks: { screen: true, battery: true, box: true },
    }).catch(() => null);
    if (tied) made[2] = tied;
  }
  if (made[1]) await api(o, 'POST', `/api/v1/trade-ins/${made[1].id}/answer`, { accepted: true }).catch(() => undefined);
  if (made[2]) {
    await api(o, 'POST', `/api/v1/trade-ins/${made[2].id}/answer`, { accepted: true }).catch(() => undefined);
    const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0];
    await api(o, 'POST', `/api/v1/trade-ins/${made[2].id}/receive`, { variant_id: products[1].variants[0].id, warehouse_id: wh.id, payout: 'credit' }).catch(() => undefined);
  }

  // instalments: one being paid on time, one already late
  let ins = null;
  if (s.till?.customer) {
    ins = await api(o, 'POST', '/api/v1/installments', {
      customer_id: s.till.customer, total: 12000, down_payment: 3000, months: 6, fee_pct: 5,
      first_due_on: day(-35), guarantor: { name: 'مصطفى مصطفى', phone: '01099887755', id_number: '28801011234567', address: 'المعادي' },
      note: 'تلاجة وغسالة',
    }).catch(() => null);
    if (ins) await api(o, 'POST', `/api/v1/installments/${ins.plan.id}/pay`, { amount: Number(ins.plan.monthly), method: 'cash', from_drawer: true }).catch(() => undefined);
  }
  if (s.orders?.customer) {
    await api(o, 'POST', '/api/v1/installments', {
      customer_id: s.orders.customer, total: 4800, down_payment: 0, months: 4, fee_pct: 0, first_due_on: day(10), note: 'موبايل',
    }).catch(() => undefined);
  }

  // something going back to a supplier: written as a draft, so the screen shows both states
  if (s.supply?.supplier) {
    const wh = (await api(o, 'GET', '/api/v1/inventory/meta')).warehouses[0];
    const back = await api(o, 'POST', '/api/v1/supplier-returns', {
      supplier_id: s.supply.supplier, warehouse_id: wh.id, reason: 'كرتونة مبلولة من الشيلمان',
      lines: [{ variant_id: products[0].variants[0].id, qty: 2 }],
    }).catch(() => null);
    const back2 = await api(o, 'POST', '/api/v1/supplier-returns', {
      supplier_id: s.supply.supplier, warehouse_id: wh.id, reason: 'الصلاحية قربت وهما قبلوا يستبدلوها',
      lines: [{ variant_id: products[1].variants[0].id, qty: 3 }],
    }).catch(() => null);
    if (back2) await api(o, 'POST', `/api/v1/supplier-returns/${back2.doc.id}/send`, {}).catch(() => undefined);
    if (back) s.returns = back.doc.id;
  }

  // the weekly basket, saved the only way a customer can save one: from their own phone
  if (s.orders?.phone) {
    const jar = {};
    const start = await api(jar, 'POST', `/api/v1/shop/${s.slug}/login/start`, { phone: s.orders.phone, name: 'منى العميلة' }).catch(() => null);
    if (start) {
      await api(jar, 'POST', `/api/v1/shop/${s.slug}/login/verify`, { pending_id: start.pending_id, code: '123456' }).catch(() => undefined);
      const front = await api(jar, 'GET', `/api/v1/shop/${s.slug}`).catch(() => null);
      if (front?.branches?.[0]) {
        await api(jar, 'PUT', `/api/v1/shop/${s.slug}/baskets`, {
          branch_id: front.branches[0].id, name: 'طلب الجمعة', type: 'pickup', weekday: 5, at_time: '10:00',
          lines: products.slice(0, 3).map((p) => ({ variant_id: p.variants[0].id, qty: 2 })),
        }).catch(() => undefined);
      }
    }
  }

  return {
    services: svc.map((p) => p.id), repair: repairs[1] || repairs[0] || null,
    membership: mem?.membership?.id || null, plan: plan?.id || null, instalment: ins?.plan?.id || null,
  };
}


/**
 * A till that kept selling with the line down, and the trail it left. Seeded through the same sync door the
 * browser uses, so the screen is showing real rows: two invoices that landed, one refused for trying to sell
 * on credit from a copy, and one whose price the shop's own offers would have made cheaper.
 */
async function seedOffline(o, s, products) {
  if (!s.till?.register) return null;
  await api(o, 'PUT', '/api/v1/modules/offline_pos', { enabled: true }).catch(() => undefined);
  const regs = await api(o, 'GET', '/api/v1/registers').catch(() => []);
  const reg = (regs || []).find((r) => r.id === s.till.register);
  if (!reg) return null;
  await api(o, 'PUT', `/api/v1/registers/${reg.id}`, {
    branch_id: reg.branch_id, warehouse_id: reg.warehouse_id, code: reg.code, name: reg.name,
    layout: reg.layout, status: reg.status, offline_enabled: true,
  }).catch(() => undefined);
  const snap = await api(o, 'GET', `/api/v1/pos/snapshot?register_id=${reg.id}&limit=50`).catch(() => null);
  if (!snap) return null;

  const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
  const line = (i, qty) => ({ variant_id: products[i % products.length].variants[0].id, qty });
  // a till hands over a real note: the sum of what it sold, rounded up to something a drawer holds
  const note = (...pairs) => {
    const due = pairs.reduce((n, [i, qty]) => n + Number(products[i % products.length].variants[0].price) * qty, 0);
    return Math.ceil((due * 1.15) / 50) * 50;
  };
  const stamp = Date.now();
  const actions = [
    { client_id: `seed-${stamp}-1`, kind: 'sale', at: ago(95), data: { lines: [line(0, 2)], payments: [{ method: 'cash', amount: note([0, 2]) }] } },
    { client_id: `seed-${stamp}-2`, kind: 'sale', at: ago(70), data: { lines: [line(2, 1), line(1, 1)], payments: [{ method: 'cash', amount: note([2, 1], [1, 1]) }] } },
    { client_id: `seed-${stamp}-3`, kind: 'sale', at: ago(40), data: { lines: [line(3, 1)], payments: [{ method: 'credit', amount: 100 }] } },
  ];
  const r = await api(o, 'POST', '/api/v1/pos/sync', { register_id: reg.id, actions }).catch(() => null);
  return { register: reg.id, applied: r?.applied || 0, refused: r?.refused || 0, items: snap.total };
}


/**
 * The operational-intelligence screens read what everything else already wrote, so there is almost nothing
 * to seed — only the rules a shop would have written for itself, so the automation screen is showing real
 * ones with a real history rather than an empty table.
 */
async function seedIntel(o, s, products) {
  for (const m of ['analytics', 'smart_alerts', 'automation', 'cashier_risk', 'auto_purchase', 'orchestration', 'endless_aisle']) {
    await api(o, 'PUT', `/api/v1/modules/${m}`, { enabled: true }).catch(() => undefined);
  }
  const meta = await api(o, 'GET', '/api/v1/automation/meta').catch(() => null);
  if (!meta) return null;
  const rules = [
    { code: 'GHAYEB', name: 'رجّع العميل الغايب', trigger: 'customer_quiet', params: { days: 45 },
      action: 'coupon', action_params: { kind: 'percent', value: 15, days: 30 }, cooldown_days: 90, max_per_run: 20, status: 'active' },
    { code: 'RAAY', name: 'اسأله رأيه بعد يومين', trigger: 'after_sale', params: { days: 2 },
      action: 'whatsapp', action_params: { text: 'إزيك يا {اسم} 👋 عاملين إيه في اللي اشتريته؟ رأيك يفرق معانا.' }, cooldown_days: 30, max_per_run: 25, status: 'active' },
    { code: 'NAQS', name: 'نبّهني قبل ما يخلص', trigger: 'stock_cover', params: { days: 7 },
      action: 'notify', action_params: { title: 'أصناف على وشك تخلص', permission: 'inventory.view' }, cooldown_days: 7, max_per_run: 20, status: 'active' },
    { code: 'KEBIRA', name: 'اشكر صاحب الفاتورة الكبيرة', trigger: 'big_basket', params: { amount: 500, days: 7 },
      action: 'points', action_params: { points: 100 }, cooldown_days: 30, max_per_run: 10, status: 'paused' },
  ];
  const made = [];
  for (const r of rules) {
    const one = await api(o, 'POST', '/api/v1/automation', { ...r, branch_ids: [] }).catch(() => null);
    if (one) made.push(one);
  }
  // one of them has actually done something, so the history is not empty either
  const naqs = made.find((r) => r.code === 'NAQS');
  if (naqs) await api(o, 'POST', `/api/v1/automation/${naqs.id}/run`, {}).catch(() => undefined);
  await api(o, 'PUT', '/api/v1/auto-purchase/settings', { enabled: true, horizon_days: 10, send: false, max_value: 0 }).catch(() => undefined);
  return { rules: made.length, rule: naqs?.id || made[0]?.id || null };
}

async function seedStock(o, s, products, piece) {
  const meta = await api(o, 'GET', '/api/v1/inventory/meta');
  const wh = meta.warehouses[0].id;
  const line = (p, qty, cost) => ({ variant_id: p.variants[0].id, qty, unit_cost: cost });
  await api(o, 'POST', '/api/v1/inventory/adjustments', {
    warehouse_id: wh, kind: 'opening', reason: 'رصيد أول المدة',
    lines: products.map((p, i) => line(p, [40, 25, 120, 8, 60, 15, 200, 30][i % 8], Math.round(Number(p.variants[0].price) * 0.78 * 100) / 100)),
  });
  // one item runs low and one is written off, so the alerts on the stock page are real
  await api(o, 'PUT', `/api/v1/inventory/stock/${products[3].variants[0].id}/reorder`, { warehouse_id: wh, reorder_point: 20, reorder_qty: 50 });
  await api(o, 'PUT', `/api/v1/inventory/stock/${products[1].variants[0].id}/reorder`, { warehouse_id: wh, reorder_point: 30, reorder_qty: 60 });
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'damage', reason: 'اتكسر في العرض', lines: [{ variant_id: products[0].variants[0].id, qty: 3 }] });
  await api(o, 'POST', '/api/v1/inventory/reservations', { warehouse_id: wh, variant_id: products[2].variants[0].id, qty: 5, customer_label: 'أم محمد — تليفون 0100' });

  if (s.expiry) {
    const fresh = await api(o, 'POST', '/api/v1/products', { name: 'لبن طازة 1 لتر', base_unit_id: piece, track_expiry: true, variants: [{ price: 42, cost: 33 }] });
    const soon = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 120 * 86400000).toISOString().slice(0, 10);
    await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'فاتورة مورد 1187', lines: [
      { variant_id: fresh.variants[0].id, qty: 24, unit_cost: 33, batch_no: 'L-2411', expires_on: soon },
      { variant_id: fresh.variants[0].id, qty: 36, unit_cost: 33.5, batch_no: 'L-2502', expires_on: later },
    ] });
  }
  if (s.warehouses) {
    const w2 = await api(o, 'POST', '/api/v1/warehouses', { code: 'WH-CENTRAL', name: 'المخزن المركزي', kind: 'central' });
    await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: w2.id, kind: 'opening', reason: 'رصيد المخزن المركزي', lines: products.slice(0, 4).map((p, i) => line(p, [90, 140, 60, 75][i], Math.round(Number(p.variants[0].price) * 0.75 * 100) / 100)) });
    await api(o, 'POST', '/api/v1/inventory/transfers', { from_warehouse_id: w2.id, to_warehouse_id: wh, note: 'تموين الفرع', lines: products.slice(0, 3).map((p, i) => ({ variant_id: p.variants[0].id, qty: [12, 20, 6][i] })), send: true });
  }
  const count = await api(o, 'POST', '/api/v1/inventory/counts', { warehouse_id: wh, name: 'جرد نهاية الشهر', scope: 'full' });
  const sheet = await api(o, 'GET', `/api/v1/inventory/counts/${count.id}?limit=6`);
  await api(o, 'PUT', `/api/v1/inventory/counts/${count.id}/lines`, { lines: sheet.lines.slice(0, 4).map((l, i) => ({ line_id: l.id, counted: Math.max(0, Number(l.on_hand) + [0, -2, 0, 1][i]) })) });
}
/** Latest cookie for a store owner (used to prime the label print page). */
async function ownerJar(slug) { const o = {}; await api(o, 'POST', '/api/v1/auth/login', { store: slug, username: 'owner', password: PW2 }); return o; }

(async () => {
  const stores = await seed();
  await clearRateLimits();
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--lang=ar'] });
  async function open(ctx, path, w, dark) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror ${path} :: ${e.message}`));
    // an Error logged to the console prints as "JSHandle@error"; unwrap it so the message is actually useful
    page.on('console', async (m) => {
      if (m.type() !== 'error') return;
      let text = m.text();
      if (/JSHandle@/.test(text)) {
        try { text = (await Promise.all(m.args().map((a) => a.evaluate((v) => (v && v.stack) || String(v)).catch(() => '?')))).join(' | '); } catch { /* the page may be gone already */ }
      }
      if (!/ERR_NAME_NOT_RESOLVED/.test(text)) errors.push(`console ${path} :: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
    });
    if (dark !== undefined) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
    await page.setViewport({ width: w, height: w < 500 ? 844 : 900, deviceScaleFactor: path.includes('print') ? 2 : 1 });
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined);
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 15000 }).catch(() => undefined);
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1200));
    // finish entrance animations so the capture shows the settled page, not a frame of the fade-in
    await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => undefined);
    return page;
  }
  async function shot(ctx, path, w, name, dark) {
    const page = await open(ctx, path, w, dark);
    const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 4);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 1) errors.push(`overflow-x ${name} @${w}: ${wide}px`);
    await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: tall });
    try {
      const a = await page.evaluate(AUDIT_FN); audits.push({ name, w, dark: !!dark, ...a });
      // the other theme, so a colour that only fails in the dark (or only in the light) is found too
      if (w >= 900) {
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'light' : 'dark' }]);
        await new Promise((r) => setTimeout(r, 700));
        const b = await page.evaluate(AUDIT_FN); if (b.theme !== a.theme || JSON.stringify(b.contrast) !== JSON.stringify(a.contrast)) audits.push({ name, w, dark: !dark, ...b });
      }
    } catch (e) { errors.push(`audit ${name}: ${e.message}`); }
    await page.close();
  }
  async function login(ctx, path, fill) {
    const page = await open(ctx, path, 1440);
    await fill(page);
    await page.click('button[type=submit]');
    await page.waitForFunction(() => !/login/.test(location.pathname), { timeout: 20000 });
    await page.close();
  }

  // platform console
  const pc = await browser.createBrowserContext();
  await shot(pc, '/platform/login', 1440, 'p_login');
  await login(pc, '/platform/login', async (pg) => { await pg.type('input[type=email]', process.env.QA_EMAIL); await pg.type('input[type=password]', process.env.QA_PASSWORD); });
  for (const [p, n] of [['/platform', 'p_overview'], ['/platform/global-catalog', 'p_global_catalog'], ['/platform/stores', 'p_stores'], ['/platform/settings', 'p_settings']]) { await shot(pc, p, 1440, n); }
  await pc.close();

  // each store in its own look
  for (const s of stores) {
    const ctx = await browser.createBrowserContext();
    await shot(ctx, `/login?store=${s.slug}`, 390, `${s.look}_login`);
    await login(ctx, `/login?store=${s.slug}`, async (pg) => { await pg.type('input[autocomplete=username]', 'owner'); await pg.type('input[type=password]', PW2); });
    const pages = [['/', 'home'], ['/products', 'products'], ['/products/new', 'product_new'], ['/catalog', 'catalog'], ['/labels', 'labels'], ['/settings/catalog', 'settings_catalog'], ['/staff', 'staff'], ['/modules', 'modules'], ['/settings/branding', 'branding'],
      ['/stock', 'stock'], ['/stock/moves', 'stock_moves'], ['/stock/adjustments', 'adjustments'], ['/stock/adjustments/new', 'adjustment_new'], ['/stock/counts', 'counts'], ['/settings/inventory', 'settings_inventory'],
      ...(s.warehouses ? [['/stock/transfers', 'transfers']] : []), ...(s.expiry ? [['/stock/expiry', 'expiry']] : [])];
    for (const [p, n] of [...pages, ['/devices', 'devices'], ['/settings', 'settings'], ['/roles', 'roles'], ['/branches', 'branches'], ['/audit', 'audit']]) await shot(ctx, p, 1440, `${s.look}_${n}`);
    for (const [p, n] of [['/', 'home'], ['/products', 'products'], ['/stock', 'stock'], ['/devices', 'devices'], ['/settings', 'settings'], ['/staff', 'staff']]) await shot(ctx, p, 390, `${s.look}_${n}`);

    // the till: fill a real basket through the screen itself, then capture it
    if (s.till) {
      const till = await open(ctx, '/pos', 1440);
      await till.waitForSelector('[data-pos-scan]', { timeout: 15000 }).catch(() => undefined);
      for (const code of (s.till.barcodes || []).slice(0, 3)) {
        await till.type('[data-pos-scan]', code, { delay: 5 }).catch(() => undefined);
        await till.keyboard.press('Enter');
        await new Promise((r) => setTimeout(r, 700));
      }
      await till.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }));
      const wide = await till.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) errors.push(`overflow-x ${s.look}_pos @1440: ${wide}px`);
      const filled = await till.evaluate(() => document.querySelectorAll('.scan-row:not(.head), .grid-line, .touch-line').length);
      if (!filled) errors.push(`${s.look}_pos: the basket stayed empty after three scans`);
      await till.screenshot({ path: `${OUT}/${s.look}_pos-1440.png` });
      await till.close();
      await shot(ctx, '/pos', 390, `${s.look}_pos`);
      if (s.till.sale) await shot(ctx, `/receipt/${s.till.sale}`, 900, `${s.look}_receipt`);
    }
    for (const [p, n] of [['/sales', 'sales'], ['/shifts', 'shifts'], ['/customers', 'customers'], ['/settings/pos', 'settings_pos'], ['/whatsapp', 'whatsapp'], ['/whatsapp/messages', 'wa_messages'],
      ['/orders', 'orders'], ['/orders/new', 'order_new'], ['/delivery', 'delivery'], ['/driver', 'driver'],
      ['/loyalty', 'loyalty'], ['/coupons', 'coupons'], ['/feedback', 'feedback']]) await shot(ctx, p, 1440, `${s.look}_${n}`);
    if (s.supply) {
      for (const [p, n] of [['/suppliers', 'suppliers'], ['/purchases', 'purchases'], [`/purchases/${s.supply.arriving}`, 'purchase'], [`/purchases/${s.supply.draft}`, 'purchase_draft'],
        ['/price-lists', 'price_lists'], ['/promotions', 'promotions'], ['/rep', 'rep']]) await shot(ctx, p, 1440, `${s.look}_${n}`);
      for (const [p, n] of [['/suppliers', 'suppliers'], ['/purchases', 'purchases'], ['/rep', 'rep']]) await shot(ctx, p, 390, `${s.look}_${n}`);
      // the supplier's own door, opened the way a supplier opens it: no account, no session, just the link
      const pc3 = await browser.createBrowserContext();
      await shot(pc3, `/po/${s.supply.portal}`, 390, `${s.look}_portal`);
      await shot(pc3, `/po/${s.supply.portal}`, 1440, `${s.look}_portal`);
      await pc3.close();
    }
    if (s.offline) await shot(ctx, '/offline', 1440, `${s.look}_offline`);
    if (s.intel) {
      for (const [p, n] of [['/analytics', 'analytics'], ['/automation', 'automation'], ['/risk', 'risk'], ['/auto-purchase', 'auto_purchase']]) {
        await shot(ctx, p, 1440, `${s.look}_${n}`);
      }
      await shot(ctx, '/analytics', 390, `${s.look}_analytics`);
    }
    if (s.services) {
      const svcPages = [['/today', 'today'], ['/appointments', 'appointments'], ['/queue', 'queue'], ['/packages', 'packages'],
        ['/repairs', 'repairs'], ['/warranties', 'warranties'], ['/trade-ins', 'trade_ins'], ['/installments', 'installments'],
        ['/settings/services', 'settings_services'], ...(s.supply ? [['/supplier-returns', 'supplier_returns']] : []),
        ...(s.services.repair ? [[`/repairs/${s.services.repair}`, 'repair']] : [])];
      for (const [p, n] of svcPages) await shot(ctx, p, 1440, `${s.look}_${n}`);
      for (const [p, n] of [['/today', 'today'], ['/queue', 'queue'], ['/repairs', 'repairs'], ['/packages', 'packages']]) await shot(ctx, p, 390, `${s.look}_${n}`);
    }
    for (const [p, n] of [['/whatsapp', 'whatsapp'], ['/orders', 'orders'], ['/driver', 'driver'], ['/loyalty', 'loyalty'], ['/feedback', 'feedback']]) await shot(ctx, p, 390, `${s.look}_${n}`);
    // the customer's own file, opened: the points, the ledger and the gift buttons live in the drawer
    const cu = await open(ctx, '/customers', 1440);
    await cu.waitForSelector('.ui-table tbody tr', { timeout: 15000 }).catch(() => undefined);
    await cu.evaluate(() => document.querySelector('.ui-table tbody tr')?.click());
    await cu.waitForSelector('.ui-drawer', { timeout: 15000 }).catch(() => errors.push(`${s.look}_customer: the customer file did not open`));
    await new Promise((r) => setTimeout(r, 900));
    await cu.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }));
    await cu.screenshot({ path: `${OUT}/${s.look}_customer-1440.png` });
    await cu.close();

    // a product page and the label print sheet (the print sheet is also decoded by a barcode reader afterwards)
    const o = await ownerJar(s.slug);
    const list = await api(o, 'GET', '/api/v1/products?limit=3');
    await shot(ctx, `/products/${list.items[0].id}`, 1440, `${s.look}_product`);
    await shot(ctx, `/products/${list.items[0].id}`, 390, `${s.look}_product`);
    const items = (await api(o, 'POST', '/api/v1/labels/items', { variant_ids: list.items.map((x) => x.variant_id) })).items;
    for (const tpl of ['a4', 'sticker']) {
      const pg = await ctx.newPage();
      await pg.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
      await pg.evaluate((job) => localStorage.setItem('ros.labels.print', JSON.stringify(job)), { at: Date.now(), opts: { template: tpl, price: true, store: true }, items: items.map((x) => ({ ...x, qty: 1 })) });
      await pg.close();
      if (s.look === 'pro' || tpl === 'a4') await shot(ctx, '/labels/print', 1440, `${s.look}_print_${tpl}`);
    }
    await ctx.close();
  }
  // the customer's own app: browse, sign in with the code the stand-in carrier hands out, and track an order
  for (const s of stores) {
    if (!s.orders) continue;
    const cx = await browser.createBrowserContext();
    await shot(cx, `/s/${s.slug}`, 390, `${s.look}_shop`);
    await shot(cx, `/s/${s.slug}`, 1440, `${s.look}_shop`);
    const lg = await open(cx, `/s/${s.slug}/login`, 390);
    await lg.type('input[inputmode=tel]', s.orders.phone, { delay: 5 }).catch(() => undefined);
    await lg.click('[data-shop-send]').catch(() => undefined);
    await lg.waitForSelector('input[inputmode=numeric]', { timeout: 15000 }).catch(() => undefined);
    await lg.type('input[inputmode=numeric]', '123456', { delay: 5 }).catch(() => undefined);
    await lg.click('[data-shop-verify]').catch(() => undefined);
    await lg.waitForFunction(() => !/login/.test(location.pathname), { timeout: 15000 }).catch(() => errors.push(`${s.look}_shop: the customer could not sign in with the code`));
    await lg.close();
    await shot(cx, `/s/${s.slug}/orders`, 390, `${s.look}_shop_orders`);
    if (s.orders.order) await shot(cx, `/s/${s.slug}/orders/${s.orders.order}`, 390, `${s.look}_shop_track`);
    await shot(cx, `/s/${s.slug}/rewards`, 390, `${s.look}_shop_rewards`);
    await shot(cx, `/s/${s.slug}/ask`, 390, `${s.look}_shop_ask`);
    // the handed-over order is the one she can rate
    if (s.loyalty?.order) await shot(cx, `/s/${s.slug}/orders/${s.loyalty.order}`, 390, `${s.look}_shop_rate`);
    // fill a basket from the shelf itself, then look at it
    const home = await open(cx, `/s/${s.slug}`, 390);
    await home.evaluate(() => { const b = document.querySelector('.sh-item .ui-btn.primary'); if (b) b.click(); });
    await new Promise((r) => setTimeout(r, 400));
    await home.close();
    await shot(cx, `/s/${s.slug}/cart`, 390, `${s.look}_shop_cart`);
    if (s.services) {
      await shot(cx, `/s/${s.slug}/book`, 390, `${s.look}_shop_book`);
      await shot(cx, `/s/${s.slug}/basket`, 390, `${s.look}_shop_basket`);
    }
    await cx.close();
  }

  // English / LTR spot check
  const en = await browser.createBrowserContext();
  await login(en, '/login?store=yasmin-market', async (pg) => { await pg.type('input[autocomplete=username]', 'owner'); await pg.type('input[type=password]', PW2); });
  const lp = await en.newPage(); await lp.goto(BASE + '/login', { waitUntil: 'domcontentloaded' }); await lp.evaluate(() => localStorage.setItem('ros.locale', 'en')); await lp.close();
  for (const [p, n] of [['/', 'en_home'], ['/products', 'en_products'], ['/products/new', 'en_product_new'], ['/modules', 'en_modules'], ['/whatsapp', 'en_whatsapp'], ['/whatsapp/messages', 'en_wa_messages'],
    ['/loyalty', 'en_loyalty'], ['/coupons', 'en_coupons'], ['/feedback', 'en_feedback'],
    ['/suppliers', 'en_suppliers'], ['/purchases', 'en_purchases'], ['/promotions', 'en_promotions'], ['/price-lists', 'en_price_lists'],
    ['/today', 'en_today'], ['/appointments', 'en_appointments'], ['/packages', 'en_packages'], ['/repairs', 'en_repairs'],
    ['/warranties', 'en_warranties'], ['/trade-ins', 'en_trade_ins'], ['/installments', 'en_installments'],
    ['/supplier-returns', 'en_supplier_returns'], ['/settings/services', 'en_settings_services'], ['/offline', 'en_offline'],
    ['/analytics', 'en_analytics'], ['/automation', 'en_automation'], ['/risk', 'en_risk']]) await shot(en, p, 1440, n);
  await shot(en, '/products', 390, 'en_products');
  await en.close();
  const pc2 = await browser.createBrowserContext();
  await login(pc2, '/platform/login', async (pg) => { await pg.type('input[type=email]', process.env.QA_EMAIL); await pg.type('input[type=password]', process.env.QA_PASSWORD); });
  await shot(pc2, '/platform/global-catalog', 1440, 'p_global_catalog_after');
  await pc2.close();
  await browser.close();
  require('fs').writeFileSync(`${OUT}/errors.txt`, errors.join('\n') || 'no console errors');
  require('fs').writeFileSync(`${OUT}/audit.json`, JSON.stringify(audits));
  // one table: which selector fails how often, across every screen
  const agg = (kind, key) => { const m = new Map(); for (const a of audits) for (const x of a[kind]) { const k = key(x); const e = m.get(k) || { k, screens: new Set(), n: 0, ex: x }; e.screens.add(`${a.name}@${a.w}${a.dark ? 'd' : ''}`); e.n += x.count; if (!e.worst || (x.ratio && x.ratio < e.worst)) e.worst = x.ratio; m.set(k, e); } return [...m.values()].sort((x, y) => y.screens.size - x.screens.size).slice(0, 45); };
  const lines = ['== CONTRAST (selector | fg on bg | worst ratio | screens | sample)'];
  for (const e of agg('contrast', (x) => `${x.sel}|${x.fg}|${x.bg}|${x.alpha}`)) lines.push(`${e.k} | worst ${e.worst} (need ${e.ex.need}, ${e.ex.size}px) | ${e.screens.size} screens | «${e.ex.sample}»`);
  lines.push('', '== SMALL TARGETS < 44px (selector | size | screens | sample)');
  for (const e of agg('small', (x) => `${x.sel}|${x.w}x${x.h}`)) lines.push(`${e.k} | ${e.screens.size} screens | ${e.n} nodes | «${e.ex.sample}»`);
  lines.push('', `== unnamed controls: ${audits.filter((a) => a.unnamed).map((a) => `${a.name}@${a.w}:${a.unnamed} ${a.unnamedHtml.join(' || ')}`).join('\n  ')}`, `== images without alt: ${audits.filter((a) => a.noalt).map((a) => `${a.name}@${a.w}:${a.noalt}`).join(' ')}`);
  require('fs').writeFileSync(`${OUT}/audit.txt`, lines.join('\n'));
  console.log('done;', errors.length, 'problems');
})().catch((e) => { console.error(e.message); process.exit(1); });
