// Seeds ONE supermarket on a THROWAWAY instance for the dashboard and shell screenshots: products with stock (one running low,
// one batch about to expire), a till with an open shift, a customer who owes, and ~36 sales. The runner then spreads the sales
// over the last two weeks with SQL (the API cannot back-date a sale), and dash-shots.js takes the pictures.
const fs = require('fs');
const BASE = process.env.BASE || 'http://retail-cand:3000';
const OUT = process.env.OUT || '/out';
const PW1 = 'Qa-Owner-Pass-1', PW2 = 'Qa-Owner-Pass-2';
const SLUG = 'yasmin-market';

async function api(jar, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0];
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`);
  return d;
}
const gtin = (base) => { const d = String(base).padStart(12, '0').slice(-12).split('').map(Number); const sum = d.reduce((n, x, i) => n + x * (i % 2 ? 3 : 1), 0); return `${d.join('')}${(10 - (sum % 10)) % 10}`; };
const CATALOG = [['زيت عباد الشمس 800 مل', 89], ['أرز مصري فاخر 1 كجم', 38], ['سكر أبيض 1 كجم', 36.5], ['شاي ناعم 250 جم', 65], ['مكرونة قلم 400 جم', 18], ['جبنة رومي 500 جم', 140], ['بسكوت شاي', 12], ['مياه معدنية 1.5 لتر', 9]];

(async () => {
  const p = {};
  await api(p, 'POST', '/api/v1/platform/auth/login', { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD });
  if ((await api(p, 'GET', `/api/v1/platform/slug-check?slug=${SLUG}`)).ok) await api(p, 'POST', '/api/v1/platform/tenants', { template: 'SUPERMARKET', name: 'ماركت الياسمين', slug: SLUG, look: 'pro', phone: '01000000000', branch: { name: 'الفرع الرئيسي', city: 'القاهرة', address: 'شارع التحرير', phone: '0225550000' }, owner: { name: 'إبراهيم ناجي', username: 'owner', phone: '01000000001', password: PW1 } });
  const o = {};
  await api(o, 'POST', '/api/v1/auth/login', { store: SLUG, username: 'owner', password: PW1 });
  await api(o, 'POST', '/api/v1/auth/password', { current: PW1, next: PW2 });
  const meta = await api(o, 'GET', '/api/v1/catalog/meta');
  const piece = meta.units.find((u) => u.code === 'piece').id;
  const made = [];
  let n = 0;
  for (const [name, price] of CATALOG) {
    n++;
    made.push(await api(o, 'POST', '/api/v1/products', { name, base_unit_id: piece, category_id: meta.categories[n % meta.categories.length].id, variants: [{ price, cost: Math.round(price * 0.78 * 100) / 100, barcodes: [gtin('62213' + String(n).padStart(7, '0'))] }] }));
  }
  const inv = await api(o, 'GET', '/api/v1/inventory/meta'); const wh = inv.warehouses[0].id;
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'opening', reason: 'رصيد أول المدة', lines: made.map((m, i) => ({ variant_id: m.variants[0].id, qty: [400, 250, 120, 8, 600, 15, 2000, 300][i], unit_cost: Math.round(Number(m.variants[0].price) * 0.78 * 100) / 100 })) });
  await api(o, 'PUT', `/api/v1/inventory/stock/${made[3].variants[0].id}/reorder`, { warehouse_id: wh, reorder_point: 20, reorder_qty: 50 });
  await api(o, 'PUT', `/api/v1/inventory/stock/${made[5].variants[0].id}/reorder`, { warehouse_id: wh, reorder_point: 30, reorder_qty: 60 });
  const fresh = await api(o, 'POST', '/api/v1/products', { name: 'لبن طازة 1 لتر', base_unit_id: piece, track_expiry: true, variants: [{ price: 42, cost: 33 }] });
  await api(o, 'POST', '/api/v1/inventory/adjustments', { warehouse_id: wh, kind: 'receive', reason: 'فاتورة مورد', lines: [{ variant_id: fresh.variants[0].id, qty: 24, unit_cost: 33, batch_no: 'L-2411', expires_on: new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10) }] });
  const branches = await api(o, 'GET', '/api/v1/branches'); const branch = branches.branches[0];
  const reg = await api(o, 'POST', '/api/v1/registers', { branch_id: branch.id, warehouse_id: wh, code: 'K1', name: 'كاشير ١', layout: 'auto', status: 'active' });
  const cust = await api(o, 'POST', '/api/v1/customers', { name: 'أحمد مصطفى', phone: '01012345678', credit_limit: 5000, status: 'active' });
  const cust2 = await api(o, 'POST', '/api/v1/customers', { name: 'سارة فتحي', phone: '01188776655', credit_limit: 3000, status: 'active' });
  await api(o, 'POST', '/api/v1/pos/shifts', { register_id: reg.id, opening_float: 500 });
  let sold = 0;
  for (let i = 0; i < 36; i++) {
    const lines = [{ variant_id: made[i % made.length].variants[0].id, qty: 1 + (i % 3) }, { variant_id: made[(i * 3 + 1) % made.length].variants[0].id, qty: 1 + (i % 2) }];
    const priced = await api(o, 'POST', '/api/v1/pos/price', { lines });
    const credit = i % 9 === 4;
    const sale = await api(o, 'POST', '/api/v1/pos/sales', { register_id: reg.id, lines, customer_id: credit ? (i % 2 ? cust.id : cust2.id) : null, payments: [credit ? { method: 'credit', amount: priced.total } : { method: i % 4 === 0 ? 'card' : 'cash', amount: i % 4 === 0 ? priced.total : Math.ceil(priced.total / 10) * 10 }] }).catch(() => null);
    if (sale) sold++;
  }
  fs.writeFileSync(`${OUT}/seed.json`, JSON.stringify({ slug: SLUG, sold }));
  console.log('seeded', sold, 'sales');
})().catch((e) => { console.error(e); process.exit(1); });
