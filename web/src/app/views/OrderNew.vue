<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلب بالتليفون')" :description="$t('العميل بيكلّم المحل، وإنت بتسجّل. نفس الأسعار ونفس الرسوم اللي في التطبيق بالظبط.')">
      <template #actions><UiButton to="/orders" variant="ghost">{{ $t('رجوع للطلبات') }}</UiButton></template>
    </PageHeader>

    <div class="on-grid">
      <div class="stack lg">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('العميل') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('ابحث برقم الموبايل أو الاسم')" v-slot="x">
              <div class="hstack">
                <UiInput :id="x.id" v-model="q" class="grow" icon="search" :placeholder="$t('01012345678')" @enter="search" />
                <UiButton :loading="busy === 'search'" @click="search">{{ $t('بحث') }}</UiButton>
              </div>
            </UiField>
            <div v-if="found.length" class="stack sm-gap">
              <button v-for="c in found" :key="c.id" type="button" class="o-pick" @click="pickCustomer(c)">
                <strong class="sm">{{ c.name }}</strong>
                <span class="caption t-3 mono ltr">{{ c.phone }}</span>
              </button>
            </div>
            <UiAlert v-if="searched && !found.length && !customer" tone="info">
              {{ $t('مفيش عميل بالرقم ده — اكتب الاسم والرقم وهيتسجّل مع الطلب.') }}
            </UiAlert>
            <div v-if="customer" class="hstack">
              <span class="grow"><strong>{{ customer.name }}</strong> <span class="caption t-3 mono ltr">{{ customer.phone }}</span></span>
              <UiButton size="sm" variant="ghost" @click="clearCustomer">{{ $t('تغيير') }}</UiButton>
            </div>
            <div v-else class="form-grid">
              <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="guest.name" /></UiField>
              <UiField :label="$t('الموبايل')" required v-slot="x"><UiInput :id="x.id" v-model="guest.phone" mono inputmode="tel" /></UiField>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('نوع الطلب') }}</h2></div>
          <div class="panel-body stack">
            <div class="row">
              <UiButton :variant="type === 'pickup' ? 'primary' : 'outline'" icon="store" :disabled="!hasModule('pickup')" @click="type = 'pickup'">{{ $t('استلام من الفرع') }}</UiButton>
              <UiButton :variant="type === 'delivery' ? 'primary' : 'outline'" icon="truck" :disabled="!hasModule('delivery')" @click="type = 'delivery'">{{ $t('توصيل') }}</UiButton>
            </div>
            <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="branchId" :options="branchOptions" /></UiField>

            <template v-if="type === 'delivery'">
              <UiAlert v-if="!customer" tone="warning">{{ $t('العنوان بيتسجّل على حساب العميل، فاختار العميل أو سجّله الأول.') }}</UiAlert>
              <template v-else>
                <UiField :label="$t('العنوان')" v-slot="x">
                  <UiSelect :id="x.id" v-model="addressId" :options="addressOptions" />
                </UiField>
                <UiButton size="sm" variant="ghost" icon="plus" @click="addrOpen = true">{{ $t('عنوان جديد') }}</UiButton>
              </template>
            </template>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأصناف') }}</h2><span class="caption t-3">{{ $t('{0} صنف', [lines.length]) }}</span></div>
          <div class="panel-body stack">
            <ItemPicker :placeholder="$t('ابحث عن صنف أو امسح الباركود')" :exclude="lines.map((l) => l.variant_id)" @pick="addLine" />
            <UiEmpty v-if="!lines.length" icon="cart" :title="$t('السلة فاضية')" :text="$t('دوّر على الصنف وضيفه.')" />
            <div v-for="(l, i) in lines" :key="l.variant_id" class="on-line">
              <span class="grow stack" style="gap:2px;min-width:0">
                <strong class="sm truncate">{{ l.name }}</strong>
                <span class="caption t-3 num">{{ fmtDec(l.price) }}</span>
              </span>
              <UiInput v-model.number="l.qty" type="number" min="0.001" step="1" inputmode="decimal" style="max-width:96px" @update:model-value="repriceSoon" />
              <span class="num on-total">{{ fmtDec((Number(l.qty) || 0) * Number(l.price)) }}</span>
              <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف السطر')" @click="lines.splice(i, 1); repriceSoon()" />
            </div>
            <UiField :label="$t('ملاحظة العميل')" v-slot="x"><UiInput :id="x.id" v-model="note" :placeholder="$t('مثال: من غير بصل')" /></UiField>
          </div>
        </section>
      </div>

      <aside class="panel on-side">
        <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
        <div class="panel-body stack">
          <UiError v-if="priceErr" :text="priceErr" @retry="reprice" />
          <dl v-else class="kv">
            <dt>{{ $t('البضاعة') }}</dt><dd class="num">{{ fmtMoney(priced?.goods || 0, currency) }}</dd>
            <template v-if="type === 'delivery'"><dt>{{ $t('التوصيل') }}</dt><dd class="num">{{ fmtMoney(priced?.delivery_fee || 0, currency) }}</dd></template>
            <dt>{{ $t('الإجمالي') }}</dt><dd class="num"><strong>{{ fmtMoney(priced?.total || 0, currency) }}</strong></dd>
          </dl>
          <UiField :label="$t('طريقة الدفع')" :hint="$t('الفلوس بتتاخد وقت التسليم.')" v-slot="x">
            <UiSelect :id="x.id" v-model="paymentMethod" :options="methodOptions" />
          </UiField>
          <UiButton variant="primary" block icon="check" :loading="busy === 'place'" :disabled="!canPlace" @click="place">{{ $t('سجّل الطلب') }}</UiButton>
          <p class="caption t-3">{{ $t('الطلب بيتسجّل «جديد». التأكيد هو اللي بيحجز البضاعة.') }}</p>
        </div>
      </aside>
    </div>

    <UiModal :open="addrOpen" :title="$t('عنوان جديد')" size="sm" @close="addrOpen = false">
      <div class="stack">
        <UiField :label="$t('المنطقة')" required :hint="$t('المنطقة هي اللي بتحدد رسوم التوصيل.')" v-slot="x">
          <UiSelect :id="x.id" v-model="addr.zone_id" :options="zoneOptions" />
        </UiField>
        <UiField :label="$t('الشارع')" required v-slot="x"><UiInput :id="x.id" v-model="addr.street" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('العمارة')" v-slot="x"><UiInput :id="x.id" v-model="addr.building" /></UiField>
          <UiField :label="$t('الدور')" v-slot="x"><UiInput :id="x.id" v-model="addr.floor" /></UiField>
          <UiField :label="$t('الشقة')" v-slot="x"><UiInput :id="x.id" v-model="addr.flat" /></UiField>
        </div>
        <UiField :label="$t('علامة مميزة')" :hint="$t('اللي المندوب بيدوّر عليه فعلًا.')" v-slot="x"><UiInput :id="x.id" v-model="addr.landmark" :placeholder="$t('جنب الصيدلية')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'addr'" :disabled="!addr.street.trim() || !addr.zone_id" @click="saveAddress">{{ $t('حفظ العنوان') }}</UiButton>
        <UiButton variant="ghost" @click="addrOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiAlert, UiButton, UiEmpty, UiError, UiField, UiInput, UiModal, UiSelect, fmtDec, fmtMoney, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { hasModule, me } from '../session';
import { t } from '../../i18n';

const router = useRouter();
const q = ref(''); const found = ref<any[]>([]); const searched = ref(false);
const customer = ref<any>(null); const guest = reactive({ name: '', phone: '' });
const type = ref<'delivery' | 'pickup'>(hasModule('pickup') ? 'pickup' : 'delivery');
const branches = ref<any[]>([]); const zones = ref<any[]>([]); const branchId = ref('');
const addresses = ref<any[]>([]); const addressId = ref('');
const lines = ref<any[]>([]); const note = ref(''); const paymentMethod = ref('cash');
const priced = ref<any>(null); const priceErr = ref(''); const busy = ref('');
const addrOpen = ref(false);
const addr = reactive({ zone_id: '', street: '', building: '', floor: '', flat: '', landmark: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const branchOptions = computed(() => branches.value.map((b) => ({ value: b.id, label: b.name })));
const zoneOptions = computed(() => zones.value.map((z) => ({ value: z.id, label: `${z.name} — ${fmtMoney(z.fee, currency.value)}` })));
const addressOptions = computed(() => addresses.value.map((a) => ({ value: a.id, label: `${a.street}${a.landmark ? ' · ' + a.landmark : ''}${a.zone_name ? ' — ' + a.zone_name : ''}` })));
const methodOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل') }]);
const canPlace = computed(() =>
  lines.value.length > 0 && !!branchId.value && !!priced.value
  && (customer.value ? true : guest.name.trim().length > 1 && guest.phone.trim().length > 5)
  && (type.value === 'pickup' || !!addressId.value));

async function loadMeta() {
  try { const m = await api.get('/api/v1/orders/meta'); branches.value = m.branches; zones.value = m.zones; branchId.value = m.branches[0]?.id || ''; }
  catch (e) { toast.error(errText(e)); }
}
async function search() {
  if (!q.value.trim()) return;
  busy.value = 'search'; searched.value = true;
  try { found.value = (await api.get('/api/v1/customers/search' + query({ q: q.value.trim(), limit: 8 }))).items || []; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function pickCustomer(c: any) {
  customer.value = c; found.value = []; q.value = '';
  try { addresses.value = (await api.get(`/api/v1/customers/${c.id}/addresses`)).items; addressId.value = addresses.value[0]?.id || ''; }
  catch { addresses.value = []; }
  reprice();
}
function clearCustomer() { customer.value = null; addresses.value = []; addressId.value = ''; searched.value = false; }
function addLine(item: any, qty: number) {
  const exists = lines.value.find((l) => l.variant_id === item.variant_id);
  if (exists) exists.qty = Number(exists.qty) + (qty || 1);
  else lines.value.push({ variant_id: item.variant_id, name: item.name, price: Number(item.price ?? 0), qty: qty || 1 });
  repriceSoon();
}
let timer: any = null;
function repriceSoon() { clearTimeout(timer); timer = setTimeout(reprice, 350); }
async function reprice() {
  priceErr.value = '';
  if (!lines.value.length) { priced.value = null; return; }
  const zone = addresses.value.find((a) => a.id === addressId.value)?.zone_id || null;
  if (type.value === 'delivery' && !zone) { priced.value = null; return; }
  try {
    priced.value = await api.post('/api/v1/orders/price', {
      type: type.value, zone_id: zone,
      lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) || 0 })).filter((l) => l.qty > 0),
    });
  } catch (e) { priced.value = null; priceErr.value = errText(e); }
}
async function saveAddress() {
  busy.value = 'addr';
  try {
    const r = await api.post(`/api/v1/customers/${customer.value.id}/addresses`, {
      zone_id: addr.zone_id, street: addr.street.trim(), building: addr.building.trim() || null,
      floor: addr.floor.trim() || null, flat: addr.flat.trim() || null, landmark: addr.landmark.trim() || null,
    });
    addresses.value = (await api.get(`/api/v1/customers/${customer.value.id}/addresses`)).items;
    addressId.value = r.id; addrOpen.value = false;
    Object.assign(addr, { zone_id: '', street: '', building: '', floor: '', flat: '', landmark: '' });
    reprice();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function place() {
  busy.value = 'place';
  try {
    const o = await api.post('/api/v1/orders', {
      type: type.value, branch_id: branchId.value,
      customer_id: customer.value?.id || null,
      customer_label: customer.value ? null : guest.name.trim(),
      phone: customer.value ? null : guest.phone.trim(),
      address_id: type.value === 'delivery' ? addressId.value : null,
      note: note.value.trim() || null, payment_method: paymentMethod.value,
      lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) })),
    });
    toast.success(t('اتسجّل الطلب {0}', [o.order.code]));
    router.push('/orders');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch([type, addressId], reprice);
loadMeta();
</script>
<style>
.on-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:18px;align-items:start}
.on-side{position:sticky;top:76px}
.on-line{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px dashed var(--line)}
.on-total{width:80px;text-align:start;font-weight:600}
@media (max-width:980px){.on-grid{grid-template-columns:1fr}.on-side{position:static}}
</style>
