// Seeds TWO stores on a THROWAWAY instance for the «شكل نشاطك» screenshots (decor-shots.js): a boutique whose clothes have
// pictures, and a gym. Each gets a till with an open shift and ~24 sales; the runner then spreads the sales over two weeks with
// dash-backdate.sql. Never point this at a live server.
const fs = require('fs');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';

async function api(jar, method, path, body, raw) {
  const headers = { Origin: BASE, Cookie: jar.c || '' };
  if (!raw) headers['Content-Type'] = 'application/json'; else headers['Content-Type'] = raw;
  const r = await fetch(BASE + path, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`);
  return d;
}
const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };

const STORES = [
  { slug: 'boutique-noor', template: 'FASHION', name: 'بوتيك نور', prefix: '62219', items: [
    ['قميص كتان أبيض', 450, 'shirt', '#F3E3D3'], ['فستان سهرة كحلي', 1850, 'dress', '#E9D7E8'], ['جاكيت جينز', 980, 'jacket', '#D9E4EF'], ['حذاء جلد بني', 1250, 'shoe', '#EAD9C6'],
    ['شنطة يد سوداء', 760, 'handbag', '#E8E2DC'], ['كرافتة حرير', 220, 'tie', '#F1D9DF'], ['نضارة شمس', 540, 'sunglasses', '#DDE8E1'], ['تيشيرت قطن', 320, 'shirt', '#F6EBC9']] },
  { slug: 'power-gym', template: 'SPORTS_CLUB', name: 'باور جيم', prefix: '62218', items: [
    ['واي بروتين 2 كجم', 2400, null, null], ['بروتين بار', 45, null, null], ['مياه معدنية', 10, null, null], ['شيكر رياضي', 150, null, null],
    ['كرياتين 300 جم', 900, null, null], ['فوطة جيم', 120, null, null], ['جوانتي تمرين', 350, null, null], ['مشروب طاقة', 35, null, null]] },
];

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  const out = {};
  for (const st of STORES) {
    if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${st.slug}`)).ok) {
      await api(p, 'POST', '/api/v1/platform/tenants', { template: st.template, name: st.name, slug: st.slug, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'إبراهيم ناجي', username: 'owner', phone: '01000000001', password: PW1 } });
    }
    const o = {};
    await api(o, 'POST', '/api/v1/auth/login', { store: st.slug, username: 'owner', password: PW1 });
    await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
    const meta = await api(o, 'GET', '/api/v1/catalog/meta');
    const piece = meta.units.find((u) => u.code === 'piece').id;
    const made = []; const pics = []; let n = 0;
    for (const [name, price, kind, bg] of st.items) {
      n++;
      const prod = await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: meta.categories.length ? meta.categories[n % meta.categories.length].id : undefined, variants: [{ price, cost: Math.round(price * 0.62 * 100) / 100, barcodes: [gtin(st.prefix + String(n).padStart(7, '0'))] }] });
      // the boutique's clothes get pictures: drawn and uploaded as PNG by the screenshot browser (node has no canvas)
      if (kind) pics.push({ id: prod.id, kind, bg });
      made.push(prod);
    }
    const inv = await api(o, 'GET', '/api/v1/inventory/meta').catch(() => null);
    const wh = inv?.warehouses?.[0]?.id;
    if (wh) await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'opening', reason: 'رصيد أول المدة', lines: made.map((m) => ({ variant_id: m.variants[0].id, qty: 60, unit_cost: Math.round(Number(m.variants[0].price) * 0.62 * 100) / 100 })) }).catch(() => null);
    const branches = await api(o, 'GET', '/api/v1/branches'); const branch = branches.branches[0];
    const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch.id, warehouse_id: wh, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
    await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
    let sold = 0;
    for (let i = 0; i < 24; i++) {
      const lines = [{ variant_id: made[i % made.length].variants[0].id, qty: 1 + (i % 2) }, { variant_id: made[(i * 3 + 1) % made.length].variants[0].id, qty: 1 }];
      const priced = await api(o, 'POST', '/api/v1/pos/price', { lines });
      const sale = await api(o, 'POST', '/api/v1/pos/sales', { register_id: reg.id, lines, payments: [{ method: i % 4 === 0 ? 'card' : 'cash', amount: i % 4 === 0 ? priced.total : Math.ceil(priced.total / 10) * 10 }] }).catch(() => null);
      if (sale) sold++;
    }
    out[st.slug] = { sold, products: made.length, pics };
  }
  fs.writeFileSync(`${OUT}/seed.json`, JSON.stringify(out));
  console.log('seeded', JSON.stringify(out));
})().catch((e) => { console.error(e); process.exit(1); });
