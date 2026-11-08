<template>
  <div class="stack lg">
    <PageHeader :title="saved ? $t('عرض سعر {0}', [saved.code]) : $t('عرض سعر جديد')" :description="saved ? `${QUOTE_STATUS()[saved.status]}${saved.valid_until ? '، ' + $t('ساري لحد {0}', [dayText(saved.valid_until)]) : ''}` : $t('الأسعار بتتحسب زي الكاشير لنفس العميل، وتقدر تكتب سعرك. العرض بيتحوّل فاتورة بنفس السعر.')"
      :crumbs="[{ label: $t('عروض الأسعار'), to: '/quotes' }]">
      <template #actions>
        <template v-if="saved">
          <UiButton variant="outline" icon="printer" :to="`/quotes/${saved.id}/print`">{{ $t('اطبع') }}</UiButton>
          <UiButton v-if="open" variant="outline" icon="whatsapp" @click="sendWa">{{ $t('ابعته واتساب') }}</UiButton>
          <UiButton v-if="open && can('pos.sell')" variant="primary" icon="cash" @click="openConvert">{{ $t('حوّله فاتورة') }}</UiButton>
          <UiButton v-if="saved.sale_code" variant="ghost" icon="receipt" disabled>{{ saved.sale_code }}</UiButton>
        </template>
      </template>
    </PageHeader>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('العميل') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="customer" class="tr-sum" style="align-items:center">
              <strong>{{ customer.name }}</strong><span v-if="customer.phone" class="t-2" dir="ltr">{{ customer.phone }}</span>
              <UiButton v-if="open" size="sm" variant="ghost" icon="close" :aria-label="$t('غيّر العميل')" @click="customer = null; f.site_id = null" />
            </div>
            <template v-else>
              <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر على مقاول أو عميل بالاسم أو الموبايل')" :disabled="!open" @update:model-value="findCustomers" />
              <div v-if="found.length" class="tr-list qe-found">
                <button v-for="c in found" :key="c.id" type="button" class="tr-row link qe-pick" @click="pickCustomer(c)"><span class="grow sm">{{ c.name }}</span><span class="caption t-3" dir="ltr">{{ c.phone }}</span></button>
              </div>
              <div class="tr-grid2">
                <UiField :label="$t('أو اكتب الاسم')"><UiInput v-model="f.customer_label" :disabled="!open" /></UiField>
                <UiField :label="$t('الموبايل')"><UiInput v-model="f.phone" inputmode="tel" dir="ltr" :disabled="!open" /></UiField>
              </div>
            </template>
            <UiField v-if="sites.length" :label="$t('الموقع')"><UiSelect v-model="f.site_id" :options="[{ value: null, label: $t('من غير موقع') }, ...sites.map((s: any) => ({ value: s.id, label: s.name }))]" :disabled="!open" /></UiField>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأصناف') }}</h2></div>
          <div class="panel-body stack">
            <ItemPicker v-if="open" :placeholder="$t('ابحث عن صنف')" @pick="addItem" />
            <p v-if="!lines.length" class="nf-none">{{ $t('ضيف الأصناف: الأسمنت بالطن أو بالشكارة، الحديد بالطن، السيراميك بالكرتونة أو بالمتر.') }}</p>
            <div v-else class="tr-scroll"><table class="tr-table">
              <thead><tr><th>{{ $t('الصنف') }}</th><th>{{ $t('الوحدة') }}</th><th class="n">{{ $t('الكمية') }}</th><th class="n">{{ $t('السعر') }}</th><th class="n">{{ $t('الإجمالي') }}</th><th></th></tr></thead>
              <tbody>
                <tr v-for="(l, i) in lines" :key="i">
                  <td>{{ l.name }}</td>
                  <td><UiSelect v-if="l.packs.length" v-model="l.pack_id" :options="[{ value: null, label: l.base_unit }, ...l.packs.map((p: any) => ({ value: p.id, label: `${p.name} (${fmtNum(p.factor, 2)} ${l.base_unit})` }))]" :disabled="!open" @update:model-value="reprice" />
                    <span v-else class="t-2">{{ l.base_unit }}</span></td>
                  <td class="n"><UiInput v-model="l.qty" class="tr-input-num" inputmode="decimal" :disabled="!open" :aria-label="$t('كمية {0}', [l.name])" @update:model-value="reprice" /></td>
                  <td class="n"><UiInput v-model="l.price" class="tr-input-num" inputmode="decimal" :disabled="!open" :placeholder="priced[i] ? fmtNum(priced[i].unit_price, 2) : ''" :aria-label="$t('سعر {0}', [l.name])" @update:model-value="reprice" /></td>
                  <td class="n">{{ priced[i] ? fmtNum(priced[i].amount, 2) : '—' }}</td>
                  <td class="n"><UiButton v-if="open" size="sm" variant="ghost" icon="close" :aria-label="$t('شيل {0}', [l.name])" @click="lines.splice(i, 1); reprice()" /></td>
                </tr>
              </tbody>
            </table></div>
          </div>
        </section>
      </div>

      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('خصم على العرض')"><UiInput v-model="f.discount" inputmode="decimal" :disabled="!open" @update:model-value="reprice" /></UiField>
            <UiField :label="$t('نولون التوصيل')" :hint="$t('بيتضاف سطر لوحده في الفاتورة')"><UiInput v-model="f.delivery_fee" inputmode="decimal" :disabled="!open" @update:model-value="reprice" /></UiField>
            <UiField :label="$t('العرض ساري كام يوم')"><UiInput v-model="f.valid_days" inputmode="numeric" :disabled="!open" /></UiField>
            <UiField :label="$t('ملاحظات')"><UiTextarea v-model="f.notes" :rows="2" :disabled="!open" /></UiField>
            <div class="qe-total"><span>{{ $t('الإجمالي') }}</span><b>{{ fmtMoney(total, cur) }}</b></div>
            <UiButton v-if="open" variant="primary" icon="check" block :loading="busy === 'save'" :disabled="!canSave" @click="save">{{ saved ? $t('احفظ التعديل') : $t('احفظ العرض') }}</UiButton>
            <UiButton v-if="saved && open" variant="ghost" icon="close" block @click="cancelQuote">{{ $t('إلغاء العرض') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>

    <UiModal :open="convOpen" :title="$t('حوّل العرض لفاتورة')" @close="convOpen = false">
      <div class="stack">
        <div class="qe-total"><span>{{ $t('المبلغ') }}</span><b>{{ fmtMoney(saved?.total || 0, cur) }}</b></div>
        <UiField :label="$t('الدفع')"><UiSelect v-model="pay.method" :options="methods" /></UiField>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')"><UiSelect v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiSwitch v-model="pay.trip" :label="$t('اعمل نقلة للموقع')" />
        <div v-if="pay.trip" class="tr-grid2">
          <UiField :label="$t('العربية')"><UiInput v-model="pay.vehicle" :placeholder="$t('نقل تقيل')" /></UiField>
          <UiField :label="$t('السواق')"><UiInput v-model="pay.driver" /></UiField>
          <UiField :label="$t('موبايل السواق')"><UiInput v-model="pay.driver_phone" inputmode="tel" dir="ltr" /></UiField>
          <UiField :label="$t('ميعاد التحميل')"><UiInput v-model="pay.at" type="datetime-local" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'conv'" :disabled="!pay.register_id" @click="convert">{{ $t('اعمل الفاتورة') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiButton, UiField, UiInput, UiModal, UiSelect, UiSwitch, UiTextarea, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { PENDING_KEY, QUOTE_STATUS, toNum, waLink } from '../contractors';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** A quote: who it is for and which site, the goods in the unit they are sold in, priced as the till would, at the seller's price where typed. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const saved = ref<any>(null); const busy = ref('');
const open = computed(() => !saved.value || ['draft', 'sent'].includes(saved.value.status));
const f = reactive<any>({ customer_label: '', phone: '', site_id: null, discount: '', delivery_fee: '', valid_days: '7', notes: '' });
const customer = ref<any>(null); const sites = ref<any[]>([]); const cq = ref(''); const found = ref<any[]>([]);
const lines = ref<any[]>([]); const priced = ref<any[]>([]); const total = ref(0);

let ct: any = null;
function findCustomers() { clearTimeout(ct); ct = setTimeout(async () => { if (cq.value.trim().length < 2) { found.value = []; return; } try { found.value = (await api.get('/api/v1/customers' + qs({ q: cq.value.trim(), limit: 8 }))).items; } catch { found.value = []; } }, 250); }
async function pickCustomer(c: any) {
  customer.value = c; found.value = []; cq.value = ''; f.customer_label = c.name; f.phone = c.phone || '';
  try { const st = await api.get(`/api/v1/contractors/${c.id}`); sites.value = st.sites.filter((s: any) => s.status === 'active'); } catch { sites.value = []; }
  reprice();
}
async function addItem(item: any) {
  let packs: any[] = []; let base = item.unit_symbol || item.unit || '';
  try { const o = await api.get(`/api/v1/products/${item.product_id}/sell-options`); packs = o.packs || []; base = o.base_unit || base; } catch { /* no packs */ }
  lines.value.push({ variant_id: item.variant_id, name: item.name, packs, base_unit: base, pack_id: packs[0]?.id ?? null, qty: '1', price: '' });
  reprice();
}
const body = () => ({
  customer_id: customer.value?.id || null, customer_label: (customer.value?.name || f.customer_label || '').trim(), phone: f.phone || null, site_id: f.site_id || null,
  lines: lines.value.filter((l) => toNum(l.qty) > 0).map((l) => ({ variant_id: l.variant_id, pack_id: l.pack_id || null, qty: toNum(l.qty), unit_price: String(l.price).trim() === '' ? null : toNum(l.price) })),
  discount: toNum(f.discount), delivery_fee: toNum(f.delivery_fee), valid_days: Math.max(1, Math.round(toNum(f.valid_days)) || 7), notes: f.notes || null,
});
let pt: any = null;
function reprice() {
  clearTimeout(pt);
  pt = setTimeout(async () => {
    const b = body();
    if (!b.lines.length) { priced.value = []; total.value = toNum(f.delivery_fee); return; }
    try { const r = await api.post('/api/v1/contractors/quotes/price', b); priced.value = lines.value.map((l) => r.lines.find((x: any) => x.variant_id === l.variant_id && (x.pack_id || null) === (l.pack_id || null)) || null); total.value = r.total; }
    catch (e) { toast.error(errText(e)); }
  }, 300);
}
const canSave = computed(() => body().customer_label.length >= 2 && body().lines.length > 0);
async function save() {
  busy.value = 'save';
  try {
    const r = saved.value ? await api.put(`/api/v1/contractors/quotes/${saved.value.id}`, body()) : await api.post('/api/v1/contractors/quotes', body());
    toast.success(t('العرض {0} اتحفظ', [r.code]));
    if (!saved.value) router.replace(`/quotes/${r.id}`);
    fill(r);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function fill(q: any) {
  saved.value = q;
  Object.assign(f, { customer_label: q.customer_label, phone: q.phone || '', site_id: q.site_id, discount: q.discount ? String(q.discount) : '', delivery_fee: q.delivery_fee ? String(q.delivery_fee) : '', notes: q.notes || '' });
  if (q.customer_id && !customer.value) { customer.value = { id: q.customer_id, name: q.customer_label, phone: q.phone }; api.get(`/api/v1/contractors/${q.customer_id}`).then((st) => (sites.value = st.sites)).catch(() => undefined); }
  lines.value = q.lines.map((l: any) => ({ variant_id: l.variant_id, name: l.name, packs: l.pack_id ? [{ id: l.pack_id, name: l.pack_name, factor: l.factor }] : [], base_unit: l.pack_id ? '' : l.unit_label, pack_id: l.pack_id, qty: String(l.qty), price: String(l.unit_price) }));
  priced.value = q.lines; total.value = q.total;
  // the other packs of each item, so a unit can still be changed while the quote is open
  if (['draft', 'sent'].includes(q.status)) lines.value.forEach(async (l, i) => { try { const o = await api.get(`/api/v1/products/${(await api.get(`/api/v1/inventory/stock/${l.variant_id}`)).item.product_id}/sell-options`); lines.value[i].packs = o.packs || []; lines.value[i].base_unit = o.base_unit; } catch { /* keep */ } });
}
function sendWa() {
  const q = saved.value;
  const text = [t('عرض سعر {0} من {1}', [q.code, me.value?.tenant.name || '']), ...q.lines.map((l: any) => `• ${l.name}: ${fmtNum(l.qty, 2)} ${l.pack_name || l.unit_label || ''} × ${fmtNum(l.unit_price, 2)} = ${fmtNum(l.amount, 2)}`),
    q.delivery_fee ? t('النولون: {0}', [fmtNum(q.delivery_fee, 2)]) : '', t('الإجمالي: {0}', [fmtMoney(q.total, cur.value)]), q.valid_until ? t('العرض ساري لحد {0}', [dayText(q.valid_until)]) : ''].filter(Boolean).join('\n');
  window.open(waLink(q.phone, text), '_blank', 'noopener');
  api.post(`/api/v1/contractors/quotes/${q.id}/sent`).then(fill).catch(() => undefined);
}
async function cancelQuote() {
  if (!(await confirm({ title: t('تلغي العرض {0}؟', [saved.value.code]), danger: true, confirmLabel: t('ألغيه') }))) return;
  try { fill(await api.post(`/api/v1/contractors/quotes/${saved.value.id}/cancel`)); } catch (e) { toast.error(errText(e)); }
}
const convOpen = ref(false); const registers = ref<any[]>([]);
const pay = reactive({ method: 'credit', register_id: '', trip: false, vehicle: '', driver: '', driver_phone: '', at: '' });
const methods = computed(() => [...(saved.value?.customer_id && can('customer.credit') ? [{ value: 'credit', label: t('آجل على حسابه') }] : []), { value: 'cash', label: t('كاش') }, { value: 'transfer', label: t('تحويل') }, { value: 'card', label: t('فيزا') }, { value: 'wallet', label: t('محفظة') }]);
async function openConvert() {
  convOpen.value = true; pay.method = methods.value[0].value; pay.trip = !!saved.value.site_id;
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
}
async function convert() {
  busy.value = 'conv';
  try {
    const r = await api.post(`/api/v1/contractors/quotes/${saved.value.id}/convert`, { register_id: pay.register_id, payments: [{ method: pay.method, amount: saved.value.total }],
      trip: pay.trip ? { vehicle: pay.vehicle || null, driver: pay.driver || null, driver_phone: pay.driver_phone || null, scheduled_at: pay.at ? new Date(pay.at).toISOString() : null } : null });
    toast.success(t('الفاتورة {0} اتعملت', [r.sale.code])); convOpen.value = false;
    fill(await api.get(`/api/v1/contractors/quotes/${saved.value.id}`));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => {
  const id = route.params.id as string | undefined;
  if (id && id !== 'new') { try { fill(await api.get(`/api/v1/contractors/quotes/${id}`)); } catch (e) { toast.error(errText(e)); } return; }
  if (route.query.customer) { try { const st = await api.get(`/api/v1/contractors/${route.query.customer}`); pickCustomer(st.customer); } catch { /* none */ } }
  // a line handed over from the timber calculator
  try { const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); sessionStorage.removeItem(PENDING_KEY); if (p?.variant_id) { await addItem(p); lines.value[lines.value.length - 1].qty = String(p.qty); lines.value[lines.value.length - 1].pack_id = null; reprice(); } } catch { /* nothing handed */ }
});
</script>
<style>
.qe-found{border:1px solid var(--line);border-radius:var(--r-2);max-height:240px;overflow:auto}
.qe-pick{width:100%;background:none;border:0;font:inherit;text-align:start}
.qe-total{display:flex;justify-content:space-between;align-items:baseline;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-h3)}
.qe-total b{font-variant-numeric:tabular-nums}
</style>
