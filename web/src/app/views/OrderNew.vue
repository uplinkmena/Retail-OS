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

        <!-- a special order: days ahead, with what exactly was asked for -->
        <section v-if="hasModule('custom_orders')" class="panel">
          <div class="panel-head"><h2>{{ $t('طلبية خاصة') }}</h2><UiSwitch v-model="custom.on" :label="$t('بميعاد تسليم وعربون')" /></div>
          <div v-if="custom.on" class="panel-body stack">
            <div class="form-grid">
              <UiField :label="$t('يوم التسليم')" required v-slot="x"><UiInput :id="x.id" v-model="custom.day" type="date" :min="today" dir="ltr" /></UiField>
              <UiField :label="$t('الساعة')" required v-slot="x"><UiInput :id="x.id" v-model="custom.time" type="time" dir="ltr" /></UiField>
            </div>
            <UiField :label="$t('الكتابة على التورتة')" v-slot="x"><UiInput :id="x.id" v-model="custom.writing" :placeholder="$t('مثلاً: كل سنة وانتي طيبة يا مريم')" /></UiField>
            <div class="form-grid">
              <UiField :label="$t('عدد الأفراد')" v-slot="x"><UiInput :id="x.id" v-model="custom.servings" inputmode="numeric" dir="ltr" /></UiField>
              <UiField :label="$t('النكهة')" v-slot="x"><UiInput :id="x.id" v-model="custom.flavor" :placeholder="$t('شيكولاتة، فانيليا…')" /></UiField>
              <UiField :label="$t('الألوان')" v-slot="x"><UiInput :id="x.id" v-model="custom.colors" /></UiField>
            </div>
            <UiField :label="$t('تفاصيل تانية')" v-slot="x"><UiTextarea :id="x.id" v-model="custom.notes" rows="2" /></UiField>
            <div class="row wrap">
              <img v-for="(ph, i) in custom.photos" :key="ph.media_id" :src="ph.url" alt="" class="on-photo" @click="custom.photos.splice(i, 1)" />
              <label v-if="custom.photos.length < 4" class="on-add-photo"><UiIcon name="image" :size="18" /> {{ $t('صورة للشكل') }}<input type="file" accept="image/*" hidden @change="addPhoto" /></label>
            </div>
            <div class="form-grid">
              <UiField :label="$t('العربون')" :hint="$t('بيدخل الدرج دلوقتي، والفاتورة يوم التسليم بتخصمه.')" v-slot="x"><UiInput :id="x.id" v-model="custom.deposit" inputmode="decimal" dir="ltr" /></UiField>
              <UiField :label="$t('الوردية')" v-slot="x"><UiSelect :id="x.id" v-model="custom.shift" :options="[{ value: '', label: $t('مش في الدرج (اتدفع بطريقة تانية)') }, ...(shift ? [{ value: shift.id, label: $t('ورديتي {0}', [shift.code]) }] : [])]" /></UiField>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأصناف') }}</h2><span class="caption t-3">{{ $t('{0} صنف', [lines.length]) }}</span></div>
          <div class="panel-body stack">
            <ItemPicker :placeholder="$t('ابحث عن صنف أو امسح الباركود')" @pick="addLine" />
            <UiEmpty v-if="!lines.length" icon="cart" :title="$t('السلة فاضية')" :text="$t('دوّر على الصنف وضيفه.')" />
            <div v-for="(l, i) in lines" :key="l.key" class="on-line">
              <span class="grow stack" style="gap:2px;min-width:0">
                <strong class="sm truncate">{{ l.name }}</strong>
                <span class="caption t-3 num">{{ l.pack ? `${fmtDec(l.packPrice)} / ${l.pack.name}` : fmtDec(l.price) }}<template v-if="l.note"> · {{ l.note }}</template></span>
              </span>
              <UiInput v-model.number="l.qty" type="number" min="0.001" step="1" inputmode="decimal" style="max-width:96px" :aria-label="l.pack ? $t('عدد ال{0}', [l.pack.name]) : $t('الكمية')" @update:model-value="repriceSoon" />
              <span class="num on-total">{{ fmtDec(lineTotal(l)) }}</span>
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
          <template v-if="custom.on && Number(custom.deposit) > 0"><dl class="kv"><dt>{{ $t('العربون') }}</dt><dd class="num">{{ fmtMoney(Number(custom.deposit), currency) }}</dd><dt>{{ $t('المتبقي يوم التسليم') }}</dt><dd class="num"><strong>{{ fmtMoney(Math.max(0, (priced?.total || 0) - Number(custom.deposit)), currency) }}</strong></dd></dl></template>
          <UiButton variant="primary" block icon="check" :loading="busy === 'place'" :disabled="!canPlace" @click="place">{{ custom.on ? $t('سجّل الطلبية') : $t('سجّل الطلب') }}</UiButton>
          <p class="caption t-3">{{ $t('الطلب بيتسجّل «جديد». التأكيد هو اللي بيحجز البضاعة.') }}</p>
        </div>
      </aside>
    </div>

    <ModifierPicker :open="!!choice" :title="choice?.item.name || ''" :groups="choice?.opts.groups || []" :packs="choice?.opts.packs || []" :base-unit="choice?.opts.base_unit"
                    :base-price="Number(choice?.item.price || 0)" :currency="currency" with-qty with-note @close="choice = null" @confirm="applyChoice" />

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
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import ModifierPicker from '../components/ModifierPicker.vue';
import { UiAlert, UiButton, UiEmpty, UiError, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSwitch, UiTextarea, fmtDec, fmtMoney, storeDay, toast, zonedIso } from '../../ui';
import { prepareImage } from '../../lib/image';
import { api, errText, qs as query } from '../../api';
import { hasModule, me } from '../session';
import { t } from '../../i18n';

const router = useRouter(); const route = useRoute();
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
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const custom = reactive({ on: route.query.custom === '1' && hasModule('custom_orders'), day: storeDay(me.value?.tenant.timezone || 'Africa/Cairo', 1), time: '17:00', writing: '', servings: '', flavor: '', colors: '', notes: '', photos: [] as { media_id: string; url: string }[], deposit: '', shift: '' });
const shift = ref<any>(null);
watch(() => custom.on, async (on) => {
  if (!on || shift.value !== null || !hasModule('pos')) return;
  try { shift.value = (await api.get('/api/v1/pos/boot')).shift || false; if (shift.value) custom.shift = shift.value.id; } catch { shift.value = false; }
});
async function addPhoto(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
  try { const blob = await prepareImage(f); const r = await api.upload('/api/v1/orders/photos', blob, f.name); custom.photos.push({ media_id: r.media_id, url: r.url }); }
  catch (err) { toast.error(errText(err)); } finally { (e.target as HTMLInputElement).value = ''; }
}
const canPlace = computed(() =>
  lines.value.length > 0 && !!branchId.value && !!priced.value && (!custom.on || (!!custom.day && !!custom.time))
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
/** A product that asks a question (a size, an extra) or sells in packs (a tray) asks it before it is added. */
const choice = ref<any>(null);
async function addLine(item: any, qty: number) {
  try {
    const opts = await api.get(`/api/v1/products/${item.product_id}/sell-options`);
    if (opts.groups.length || opts.packs.length) { choice.value = { item, opts, qty }; return; }
  } catch { /* no options to ask about: add it plainly */ }
  push({ variant_id: item.variant_id, name: item.name, price: Number(item.price ?? 0), qty: qty || 1, modifiers: [], pack: null, note: null });
}
function applyChoice(v: any) {
  const { item } = choice.value;
  const name = `${item.name}${v.pack ? ` — ${v.pack.name}` : ''}${v.chosen.length ? ` (${v.chosen.map((m: any) => m.name).join('، ')})` : ''}`;
  push({ variant_id: item.variant_id, name, price: v.unitPrice, qty: v.qty, modifiers: v.chosen, pack: v.pack, packPrice: v.pack ? v.unitPrice * v.pack.factor : null, note: v.note });
  choice.value = null;
}
function push(l: any) {
  l.key = `${l.variant_id}|${l.pack?.id || ''}|${l.modifiers.map((m: any) => m.id).sort().join(',')}|${l.note || ''}`;
  const exists = lines.value.find((x) => x.key === l.key);
  if (exists) exists.qty = Number(exists.qty) + Number(l.qty); else lines.value.push(l);
  repriceSoon();
}
/** A pack line is counted in packs on screen and sent in base units — the till's own unit. */
const baseQty = (l: any) => (Number(l.qty) || 0) * (l.pack ? Number(l.pack.factor) : 1);
const lineTotal = (l: any) => Math.round(baseQty(l) * Number(l.price) * 100) / 100;
const lineOut = (l: any) => ({ variant_id: l.variant_id, qty: baseQty(l), modifiers: l.modifiers.length ? l.modifiers.map((m: any) => m.id) : undefined, pack_id: l.pack?.id || undefined, note: l.note || undefined });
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
      lines: lines.value.map(lineOut).filter((l) => l.qty > 0),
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
      lines: lines.value.map(lineOut),
      ...(custom.on ? {
        kind: 'custom', due_at: zonedIso(custom.day, custom.time, tz.value),
        details: { writing: custom.writing.trim() || null, servings: Number(custom.servings) || null, flavor: custom.flavor.trim() || null, colors: custom.colors.trim() || null, notes: custom.notes.trim() || null, photos: custom.photos.map((p) => p.media_id) },
        deposit: Number(custom.deposit) > 0 ? { amount: Number(custom.deposit), shift_id: custom.shift || null } : null,
      } : {}),
    });
    toast.success(t('اتسجّل الطلب {0}', [o.order.code]));
    router.push(custom.on ? '/custom-orders' : '/orders');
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
.on-photo{width:72px;height:72px;object-fit:cover;border-radius:var(--r-2);border:1px solid var(--line);cursor:pointer}
.on-add-photo{display:flex;align-items:center;gap:6px;height:72px;padding:0 14px;border:1.5px dashed var(--line-strong, var(--line));border-radius:var(--r-2);cursor:pointer;font-size:var(--fs-sm);color:var(--ink-2)}
@media (max-width:980px){.on-grid{grid-template-columns:1fr}.on-side{position:static}}
</style>
