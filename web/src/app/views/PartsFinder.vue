<template>
  <div class="stack lg">
    <PageHeader :title="$t('دوّر على قطعة')" :description="$t('اختار العربية، أو اكتب اسم القطعة أو رقمها.')">
      <template #actions>
        <UiButton variant="outline" icon="truck" @click="askOpen = true">{{ $t('اطلب قطعة مش عندنا') }}</UiButton>
      </template>
    </PageHeader>

    <div v-if="request" class="bl-notes pf-req">
      <UiIcon name="file" :size="15" /><span class="grow">{{ $t('بتبيع طلب {0}: {1}', [request.code, request.part_text]) }}</span>
      <button type="button" class="vv-x" :aria-label="$t('شيل الطلب من الفاتورة')" @click="request = null"><UiIcon name="close" :size="12" /></button>
    </div>

    <div class="pf-grid">
      <div class="stack" style="min-width:0">
        <!-- who, and which car -->
        <section class="panel">
          <div class="panel-body stack pf-who">
            <div v-if="!customer" class="pf-cust">
              <div class="bis grow">
                <UiInput v-model="cq" icon="user" :placeholder="$t('العميل: الاسم أو الموبايل أو اللوحة')" :aria-label="$t('دوّر على عميل')" autocomplete="off" />
                <div v-if="cHits.length" class="bk-hits bis-hits" role="listbox">
                  <button v-for="h in cHits" :key="h.id" type="button" role="option" class="pf-chit" @click="pickCustomer(h)">
                    <span class="grow stack" style="gap:0"><strong class="sm">{{ h.name }}</strong><span class="caption t-3" dir="ltr" style="text-align:start">{{ h.phone }}</span></span>
                    <UiBadge v-if="h.mechanic" tone="primary">{{ $t('ميكانيكي') }}</UiBadge>
                    <CarPlate v-for="c in h.cars.filter(hasPlate).slice(0, 2)" :key="c.id" :letters="c.plate_letters" :numbers="c.plate_numbers" size="sm" />
                  </button>
                </div>
                <p v-else-if="cSearched && cq.trim().length >= 2" class="caption t-3 bis-none">{{ $t('مفيش عميل كده.') }}</p>
              </div>
              <UiButton variant="ghost" icon="plus" @click="carOpen = true">{{ $t('عميل وعربية جديدة') }}</UiButton>
            </div>
            <div v-else class="pf-cust on">
              <span class="pf-av" aria-hidden="true">{{ customer.name.trim().charAt(0) }}</span>
              <span class="grow stack" style="gap:0;min-width:0">
                <span class="row" style="gap:8px"><strong>{{ customer.name }}</strong><UiBadge v-if="customer.mechanic" tone="primary">{{ $t('ميكانيكي — سعر خاص') }}</UiBadge></span>
                <span class="caption t-3"><span dir="ltr">{{ customer.phone }}</span><template v-if="customer.balance">، {{ $t('عليه {0}', [fmtMoney(customer.balance, cur)]) }}</template></span>
              </span>
              <UiButton v-if="!customer.mechanic && can('parts.manage') && can('customer.credit')" size="sm" variant="ghost" @click="mechOpen = true">{{ $t('اعمله ميكانيكي') }}</UiButton>
              <UiButton size="sm" variant="ghost" icon="close" @click="clearCustomer">{{ $t('عميل تاني') }}</UiButton>
            </div>

            <div v-if="customer" class="pf-cars" role="group" :aria-label="$t('عربيات العميل')">
              <button v-for="c in customer.cars" :key="c.id" type="button" class="pf-car" :class="{ on: car?.id === c.id }" :aria-pressed="car?.id === c.id" @click="pickCar(c)">
                <CarPlate :letters="c.plate_letters" :numbers="c.plate_numbers" size="sm" />
                <span class="caption">{{ c.label || $t('موديل مش متسجل') }}</span>
              </button>
              <button type="button" class="pf-car add" :class="{ on: !car }" :aria-pressed="!car" @click="car = null">
                <UiIcon name="car" :size="20" /><span class="caption">{{ customer.cars.length ? $t('عربية تانية') : $t('من غير عربية متسجلة') }}</span>
              </button>
              <button type="button" class="pf-car add" @click="carOpen = true"><UiIcon name="plus" :size="20" /><span class="caption">{{ $t('سجّل عربية') }}</span></button>
            </div>
            <CarPicker v-if="!car" :tree="tree" :vehicle-id="pick.vehicle_id" :year="pick.year" @change="(v) => Object.assign(pick, v)" />
          </div>
        </section>

        <!-- the search -->
        <div class="pf-search">
          <UiInput v-model="q" icon="search" :placeholder="$t('اسم القطعة أو رقمها أو الباركود')" :aria-label="$t('دوّر على قطعة')" autocomplete="off" />
          <span v-if="vehicleLabel" class="pf-for caption"><UiIcon name="car" :size="14" />{{ $t('لـ{0}', [vehicleLabel]) }}</span>
        </div>

        <section class="panel">
          <UiSkeleton v-if="loading && !items.length" :lines="6" style="padding:18px" />
          <UiEmpty v-else-if="!vehicleId && q.trim().length < 2" icon="car" :title="$t('اختار العربية أو اكتب القطعة')" :text="$t('بالعربية بيطلعلك اللي بيركب عليها بس. بالرقم بيطلعلك القطعة وكل بدايلها.')" />
          <UiEmpty v-else-if="!items.length && !q.trim()" icon="tool" :title="$t('مفيش قطع مربوطة بالعربية دي لسه')" :text="$t('اربط القطع بالعربيات من «القطع والتوافق»، أو دوّر بالاسم أو الرقم.')">
            <UiButton v-if="can('parts.manage')" variant="outline" to="/parts/catalog?missing=fit">{{ $t('اربط قطع') }}</UiButton>
          </UiEmpty>
          <UiEmpty v-else-if="!items.length" icon="search" :title="$t('مش عندنا «{0}»', [q.trim()])" :text="$t('سجّلها طلب للعميل، وأول ما توصل يجيله واتساب.')">
            <UiButton variant="primary" icon="truck" @click="askOpen = true">{{ $t('اطلبهالي') }}</UiButton>
          </UiEmpty>
          <template v-else>
            <div v-for="g in groups" :key="g.name" class="pf-group">
              <h3 class="pf-gh">{{ g.name }}<span class="caption t-3">{{ g.items.length }}</span></h3>
              <ul class="blx">
                <li v-for="x in g.items" :key="x.variant_id" class="pf-row" :class="{ no: x.fits === 'no' }">
                  <div class="pf-main">
                    <div class="pf-l1"><strong>{{ x.name }}</strong><span v-if="x.position" class="caption t-3">{{ x.position }}</span></div>
                    <div class="pf-l2 caption">
                      <span class="pf-origin" :class="x.origin">{{ ORIGIN()[x.origin] }}</span>
                      <bdi v-if="x.brand" class="t-2">{{ x.brand }}</bdi>
                      <span v-if="x.numbers.length" class="pf-no" dir="ltr">{{ x.numbers[0] }}<template v-if="x.numbers.length > 1"> +{{ x.numbers.length - 1 }}</template></span>
                      <span v-if="x.fits" class="pf-fit" :class="x.fits"><UiIcon :name="x.fits === 'yes' ? 'check' : x.fits === 'no' ? 'alert' : 'help'" :size="13" />{{ x.universal && x.fits === 'yes' ? $t('يركب على أي عربية') : FITS()[x.fits] }}</span>
                    </div>
                  </div>
                  <span class="pf-stock caption" :class="x.free === 0 ? 't-bad' : 't-2'">{{ x.free == null ? '' : x.free > 0 ? $t('عندك {0}', [fmtNum(x.free)]) : $t('خلصان') }}</span>
                  <span class="pf-price">
                    <s v-if="x.your_price < x.price" class="caption t-3 num">{{ fmtNum(x.price) }}</s>
                    <strong class="num">{{ fmtMoney(x.your_price, cur) }}</strong>
                  </span>
                  <span class="pf-act">
                    <UiButton v-if="x.alternatives" size="sm" variant="ghost" @click="openAlt(x)">{{ $t('{0} بديل', [x.alternatives]) }}</UiButton>
                    <UiButton v-else size="sm" variant="ghost" icon="eye" :aria-label="$t('تفاصيل {0}', [x.name])" @click="openAlt(x)" />
                    <UiButton v-if="x.free === 0" size="sm" variant="outline" @click="askFor(x)">{{ $t('اطلبهالي') }}</UiButton>
                    <UiButton v-else size="sm" variant="outline" icon="plus" :aria-label="$t('ضيف {0}', [x.name])" @click="addLine(x)">{{ $t('ضيف') }}</UiButton>
                  </span>
                </li>
              </ul>
            </div>
          </template>
        </section>
      </div>

      <!-- the invoice -->
      <aside class="stack">
        <section id="pf-bill" class="panel pf-bill">
          <div class="panel-head"><h2>{{ $t('الفاتورة') }}</h2><span class="caption t-3">{{ lines.length ? $t('{0} قطعة', [fmtNum(pieces)]) : '' }}</span></div>
          <div class="panel-body stack">
            <div v-if="car || vehicleLabel" class="pf-bill-car">
              <CarPlate v-if="car" :letters="car.plate_letters" :numbers="car.plate_numbers" size="sm" />
              <span class="caption t-2">{{ vehicleLabel }}</span>
            </div>
            <p v-if="!lines.length" class="caption t-3 pf-none">{{ $t('اختار القطع من النتايج، والعربية بتتكتب على الفاتورة.') }}</p>
            <ul v-else class="blx pf-lines">
              <li v-for="(l, i) in lines" :key="l.variant_id">
                <span class="grow stack" style="gap:0;min-width:0"><span class="sm">{{ l.name }}</span><span class="caption t-3">{{ ORIGIN()[l.origin] }}<template v-if="l.brand">، <bdi>{{ l.brand }}</bdi></template></span></span>
                <span class="pf-qty">
                  <button type="button" :aria-label="$t('قلّل {0}', [l.name])" @click="l.qty > 1 ? l.qty-- : lines.splice(i, 1)"><UiIcon :name="l.qty > 1 ? 'minus' : 'trash'" :size="13" /></button>
                  <span class="num">{{ l.qty }}</span>
                  <button type="button" :aria-label="$t('زوّد {0}', [l.name])" :disabled="l.free != null && l.qty >= l.free" @click="l.qty++"><UiIcon name="plus" :size="13" /></button>
                </span>
                <span class="num sm pf-lt">{{ fmtNum(l.price * l.qty) }}</span>
              </li>
            </ul>
            <template v-if="lines.length">
              <div v-if="saved > 0" class="bk-sum"><span>{{ $t('وفّر بسعر الميكانيكي') }}</span><span class="num t-ok">{{ fmtMoney(saved, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(total, cur) }}</span></div>
              <UiField :label="$t('الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="PAY_METHODS(!!customer)" /></UiField>
              <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
              <UiAlert v-if="overLimit" tone="warning">{{ $t('كده حسابه هيبقى {0} وحده {1}.', [fmtMoney(customer.balance + total, cur), fmtMoney(customer.credit_limit, cur)]) }}</UiAlert>
              <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة مفتوحة. افتح وردية الأول.') }}</UiAlert>
              <UiButton v-if="can('pos.sell')" variant="primary" icon="check" block :disabled="!pay.register_id" :loading="busy === 'sell'" @click="sell">
                {{ pay.method === 'credit' ? $t('سجّل على حسابه {0}', [fmtMoney(total, cur)]) : $t('حصّل {0}', [fmtMoney(total, cur)]) }}
              </UiButton>
              <UiButton variant="ghost" block @click="lines = []">{{ $t('فضّي الفاتورة') }}</UiButton>
            </template>
          </div>
        </section>
      </aside>
    </div>

    <!-- on a phone the invoice is below the results: its total stays in sight -->
    <a v-if="lines.length" href="#pf-bill" class="pf-dock" @click.prevent="toBill">
      <span class="sm">{{ $t('الفاتورة') }} · {{ $t('{0} قطعة', [fmtNum(pieces)]) }}</span><strong class="num">{{ fmtMoney(total, cur) }}</strong><UiIcon name="chevron-down" :size="16" />
    </a>

    <!-- one part and its alternatives -->
    <UiDrawer :open="!!alt" :title="alt?.part.name || ''" :subtitle="alt ? [ORIGIN()[alt.part.origin], alt.part.brand].filter(Boolean).join('، ') : ''" width="560px" @close="alt = null">
      <div v-if="alt" class="stack">
        <div v-if="alt.numbers.length" class="pf-nos">
          <span v-for="n in alt.numbers" :key="n.number" class="pf-nochip"><span class="caption t-3">{{ n.kind === 'oem' ? $t('رقم أصلي') : $t('رقم ماركة') }}</span><bdi dir="ltr" class="mono">{{ n.number }}</bdi></span>
        </div>
        <p v-else class="caption t-3" style="margin:0">{{ $t('القطعة دي من غير رقم — البدايل بتتعرف بالرقم.') }}</p>
        <table class="pf-alt">
          <thead><tr><th>{{ $t('المنشأ') }}</th><th>{{ $t('القطعة') }}</th><th class="num">{{ $t('عندك') }}</th><th class="num">{{ $t('السعر') }}</th><th><span class="sr-only">{{ $t('ضيف') }}</span></th></tr></thead>
          <tbody>
            <tr v-for="o in [alt.part, ...alt.alternatives]" :key="o.variant_id" :class="{ me: o.variant_id === alt.part.variant_id }">
              <td><span class="pf-origin" :class="o.origin">{{ ORIGIN()[o.origin] }}</span></td>
              <td><span class="sm">{{ o.name }}</span><span v-if="o.brand" class="caption t-3"> — <bdi>{{ o.brand }}</bdi></span><span v-if="o.variant_id === alt.part.variant_id" class="caption t-3"> ({{ $t('اللي اخترته') }})</span></td>
              <td class="num" :class="o.free === 0 ? 't-bad' : ''">{{ o.free == null ? '—' : fmtNum(o.free) }}</td>
              <td class="num"><s v-if="o.your_price < o.price" class="caption t-3">{{ fmtNum(o.price) }}</s> <strong>{{ fmtNum(o.your_price) }}</strong></td>
              <td><UiButton size="sm" variant="outline" icon="plus" :disabled="o.free === 0" :aria-label="$t('ضيف {0}', [o.name])" @click="addLine({ ...o, from: 'alt' })" /></td>
            </tr>
          </tbody>
        </table>
        <div class="stack" style="gap:8px">
          <strong class="sm">{{ $t('بتركب على') }}</strong>
          <p v-if="alt.meta.universal" class="caption t-2" style="margin:0">{{ $t('أي عربية.') }}</p>
          <p v-else-if="!alt.vehicles.length" class="caption t-3" style="margin:0">{{ $t('التوافق مش متسجل للقطعة دي.') }}</p>
          <div v-else class="pf-fitlist"><span v-for="v in alt.vehicles" :key="v.id" class="pf-fitchip">{{ v.label }}</span></div>
        </div>
        <p v-if="alt.meta.notes" class="bl-notes"><UiIcon name="info" :size="15" />{{ alt.meta.notes }}</p>
      </div>
      <template #footer>
        <div v-if="alt" class="row" style="gap:8px;width:100%">
          <UiButton v-if="can('parts.manage')" variant="ghost" icon="edit" :to="`/parts/catalog?item=${alt.part.variant_id}`">{{ $t('عدّل الأرقام والتوافق') }}</UiButton>
        </div>
      </template>
    </UiDrawer>

    <PartRequestForm :open="askOpen" :preset="askPreset" @close="askOpen = false; askPart = null" @saved="askOpen = false; askPart = null" />
    <CarForm :open="carOpen" :tree="tree" :customer="customer" @close="carOpen = false" @saved="carSaved" />
    <UiModal :open="mechOpen" :title="$t('{0} ميكانيكي', [customer?.name || ''])" size="sm" @close="mechOpen = false">
      <div class="stack">
        <p class="sm t-2" style="margin:0">{{ $t('هيشتري بسعر الميكانيكي على طول، ويقدر ياخد على الحساب لحد المبلغ ده.') }}</p>
        <UiField :label="$t('حد الحساب')" v-slot="x"><UiInput :id="x.id" v-model="mechLimit" type="number" dir="ltr" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'mech'" @click="makeMechanic">{{ $t('اعمله ميكانيكي') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { FITS, ORIGIN, PAY_METHODS, hasPlate } from '../parts';
import CarPlate from '../components/CarPlate.vue';
import CarPicker from '../components/CarPicker.vue';
import CarForm from '../components/CarForm.vue';
import PartRequestForm from '../components/PartRequestForm.vue';
import '../bookings.css';
import '../books.css';
import '../vet.css';
import '../parts.css';

/**
 * The counter. The customer says the car and the part; the seller picks the car (or the customer's plate), types
 * the part or its number, and sees what fits, from which maker, at this customer's price, and its alternatives.
 * The invoice sits beside it and carries the car, so the car has a history.
 */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tree = ref<any[]>([]); const busy = ref('');

/* ---- who, and which car */
const customer = ref<any>(null); const car = ref<any>(null);
const pick = reactive<{ vehicle_id: string | null; year: number | null; label: string }>({ vehicle_id: null, year: null, label: '' });
const vehicleId = computed(() => (car.value ? car.value.vehicle_id : pick.vehicle_id));
const vehicleLabel = computed(() => (car.value ? car.value.label : pick.label));
const cq = ref(''); const cHits = ref<any[]>([]); const cSearched = ref(false);
let ct: any = null;
watch(cq, (v) => { clearTimeout(ct); cSearched.value = false; if (v.trim().length < 2) { cHits.value = []; return; }
  ct = setTimeout(async () => { try { cHits.value = (await api.get(`/api/v1/parts/customers?q=${encodeURIComponent(v.trim())}`)).items; } catch { cHits.value = []; } cSearched.value = true; }, 250); });
async function setCustomer(c: any, carId?: string | null) {
  customer.value = c; cq.value = ''; cHits.value = [];
  car.value = (carId ? c.cars.find((x: any) => x.id === carId) : c.cars.length === 1 ? c.cars[0] : null) || null;
  await reprice();
}
function pickCustomer(h: any) { setCustomer(h); }
function pickCar(c: any) { car.value = c; }
function clearCustomer() { customer.value = null; car.value = null; reprice(); }
async function loadCustomer(id: string, carId?: string | null) { try { await setCustomer(await api.get(`/api/v1/parts/customers/${id}`), carId); } catch (e) { toast.error(errText(e)); } }
const carOpen = ref(false);
async function carSaved(c: any) { carOpen.value = false; await loadCustomer(c.customer_id, c.id); }
const mechOpen = ref(false); const mechLimit = ref('20000');
async function makeMechanic() {
  busy.value = 'mech';
  try { await api.post(`/api/v1/parts/customers/${customer.value.id}/mechanic`, { on: true, credit_limit: Number(mechLimit.value) || 0 }); mechOpen.value = false;
    toast.success(t('بقى ميكانيكي — الأسعار اتحدّثت')); await loadCustomer(customer.value.id, car.value?.id); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

/* ---- the search */
const q = ref(String(route.query.q || '')); const items = ref<any[]>([]); const loading = ref(false);
let st: any = null; let seq = 0;
async function search() {
  const term = q.value.trim();
  if (!vehicleId.value && term.length < 2) { items.value = []; return; }
  const my = ++seq; loading.value = true;
  const qs = new URLSearchParams({ q: term }); if (vehicleId.value) qs.set('vehicle_id', vehicleId.value); if (customer.value) qs.set('customer_id', customer.value.id);
  try { const r = await api.get(`/api/v1/parts/find?${qs}`); if (my === seq) items.value = r.items; }
  catch (e) { if (my === seq) toast.error(errText(e)); } finally { if (my === seq) loading.value = false; }
}
watch([q, vehicleId, () => customer.value?.id], () => { clearTimeout(st); st = setTimeout(search, 220); });
const groups = computed(() => {
  const by = new Map<string, any[]>();
  for (const x of items.value) { const k = x.category || t('من غير تصنيف'); (by.get(k) || by.set(k, []).get(k)!).push(x); }
  return [...by].map(([name, list]) => ({ name, items: list.sort((a, b) => (a.fits === 'no' ? 1 : 0) - (b.fits === 'no' ? 1 : 0)) }));
});
const alt = ref<any>(null);
async function openAlt(x: any) { try { alt.value = await api.get(`/api/v1/parts/item/${x.variant_id}${customer.value ? `?customer_id=${customer.value.id}` : ''}`); } catch (e) { toast.error(errText(e)); } }

/* ---- the invoice */
const lines = ref<any[]>([]);
function addLine(x: any) {
  const had = lines.value.find((l) => l.variant_id === x.variant_id);
  if (had) { if (had.free == null || had.qty < had.free) had.qty++; }
  else lines.value.push({ variant_id: x.variant_id, name: x.name, brand: x.brand, origin: x.origin, price: x.your_price, retail: x.price, free: x.free, qty: 1 });
  if (x.from === 'alt') toast.success(t('اتضافت: {0}', [x.name]));
}
async function reprice() {
  const ls = lines.value; if (!ls.length) return;
  await Promise.all(ls.map(async (l) => { try { const r = await api.get(`/api/v1/parts/item/${l.variant_id}${customer.value ? `?customer_id=${customer.value.id}` : ''}`); l.price = r.part.your_price; l.retail = r.part.price; } catch { /* keeps its price; the server prices the sale */ } }));
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const total = computed(() => r2(lines.value.reduce((s, l) => s + l.price * l.qty, 0)));
const saved = computed(() => r2(lines.value.reduce((s, l) => s + (l.retail - l.price) * l.qty, 0)));
const pieces = computed(() => lines.value.reduce((s, l) => s + l.qty, 0));
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
watch(customer, (c) => { pay.method = c?.mechanic ? 'credit' : 'cash'; });
const overLimit = computed(() => pay.method === 'credit' && customer.value?.credit_limit > 0 && customer.value.balance + total.value > customer.value.credit_limit);
const request = ref<any>(null);
async function sell() {
  busy.value = 'sell';
  try {
    const r = await api.post('/api/v1/parts/sell', { register_id: pay.register_id, lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: l.qty })), customer_id: customer.value?.id || null,
      car_id: car.value?.id || null, request_id: request.value?.id || null, payments: [{ method: pay.method, amount: total.value }] });
    toast.success(t('اتباعت — فاتورة {0}', [r.sale.code]));
    window.open(`/receipt/${r.sale.id}`, '_blank');
    lines.value = []; request.value = null; customer.value = null; car.value = null; q.value = ''; Object.assign(pick, { vehicle_id: null, year: null, label: '' });
    if (route.query.request || route.query.car) router.replace({ query: {} });
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

function toBill() { document.getElementById('pf-bill')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
/* ---- asking for a part */
const askOpen = ref(false); const askPart = ref<any>(null);
function askFor(x: any) { askPart.value = x; askOpen.value = true; }
const askPreset = computed(() => ({
  customer_id: customer.value?.id || null, customer_label: customer.value?.name || '', car_id: car.value?.id || null, vehicle_id: vehicleId.value || null,
  vehicle_label: car.value ? car.value.label : pick.label || null, part_text: askPart.value?.name || q.value.trim(), number: askPart.value?.numbers?.[0] || (/\d{3,}/.test(q.value) ? q.value.trim() : ''),
}));

onMounted(async () => {
  try { tree.value = (await api.get('/api/v1/parts/setup')).tree; } catch (e) { toast.error(errText(e)); }
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { /* no till */ }
  if (route.query.car) {
    try { const d = await api.get(`/api/v1/parts/cars/${route.query.car}`); await loadCustomer(d.customer.id, d.car.id); } catch (e) { toast.error(errText(e)); }
  } else if (route.query.request) {
    try {
      const r = (await api.get('/api/v1/parts/requests?tab=open')).items.find((x: any) => x.id === route.query.request);
      if (r) {
        request.value = r;
        if (r.customer_id) await loadCustomer(r.customer_id, r.car_id);
        if (!r.car_id && r.vehicle_id) Object.assign(pick, { vehicle_id: r.vehicle_id, year: null, label: r.vehicle_label || '' });
        if (r.variant_id) { const it = await api.get(`/api/v1/parts/item/${r.variant_id}${r.customer_id ? `?customer_id=${r.customer_id}` : ''}`); addLine({ ...it.part }); lines.value[0].qty = r.qty; }
        else q.value = r.part_text;
      }
    } catch (e) { toast.error(errText(e)); }
  }
  search();
});
</script>
<style>
.pf-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.pf-grid > aside{position:sticky;top:calc(var(--head-h, 60px) + 16px)}
.pf-who{gap:14px}
.pf-cust{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pf-cust .bis{min-width:240px}
.pf-cust.on{flex-wrap:nowrap}
.pf-av{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:var(--tile-2);color:var(--ink-2);font-weight:700;flex:none}
.pf-chit{display:flex;align-items:center;gap:10px}
.pf-cars{display:flex;gap:10px;overflow-x:auto;padding-bottom:2px}
.pf-car{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink-2);cursor:pointer;min-width:128px;flex:none}
.pf-car:hover{border-color:var(--line-strong)}
.pf-car.on{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand);color:var(--ink)}
.pf-car.add{justify-content:center;border-style:dashed;min-height:86px}
.pf-search{display:flex;flex-direction:column;gap:6px}
.pf-search .ui-control{height:48px;font-size:var(--fs-h3)}
.pf-for{display:inline-flex;align-items:center;gap:6px;color:var(--ink-2)}
.pf-group + .pf-group{border-top:1px solid var(--line)}
.pf-gh{display:flex;align-items:baseline;gap:8px;margin:0;padding:12px 18px 6px;font-size:var(--fs-sm);font-weight:600;color:var(--ink-2)}
.pf-row{display:grid;grid-template-columns:minmax(0,1fr) 76px 110px auto;gap:14px;align-items:center;padding:10px 18px}
.pf-row.no{opacity:.72}
.pf-main{min-width:0;display:flex;flex-direction:column;gap:3px}
.pf-l1{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.pf-l2{display:flex;align-items:center;gap:10px;flex-wrap:wrap;color:var(--ink-3)}
.pf-no{font-family:var(--mono);font-size:12px;color:var(--ink-2)}
.pf-fit{display:inline-flex;align-items:center;gap:4px}
.pf-fit.yes{color:var(--ok)}.pf-fit.no{color:var(--bad)}.pf-fit.unknown{color:var(--ink-3)}
.pf-stock{text-align:end}
.pf-price{display:flex;flex-direction:column;align-items:flex-end;gap:0;font-variant-numeric:tabular-nums}
.pf-act{display:flex;gap:6px;justify-content:flex-end}
.pf-bill-car{display:flex;align-items:center;gap:10px}
.pf-none{margin:0}
.pf-lines li{display:flex;align-items:center;gap:8px;padding:8px 0}
.pf-qty{display:inline-flex;align-items:center;border:1px solid var(--line-strong);border-radius:var(--r-1);height:30px}
.pf-qty button{width:28px;height:28px;border:0;background:transparent;color:var(--ink-2);display:grid;place-items:center;cursor:pointer}
.pf-qty button:disabled{opacity:.35;cursor:default}
.pf-qty .num{min-width:22px;text-align:center;font-variant-numeric:tabular-nums;font-size:var(--fs-sm)}
.pf-lt{min-width:64px;text-align:end;font-variant-numeric:tabular-nums}
.pf-req{color:var(--ink)}
.pf-nos{display:flex;flex-wrap:wrap;gap:8px}
.pf-nochip{display:inline-flex;flex-direction:column;gap:2px;padding:6px 10px;border:1px solid var(--line);border-radius:var(--r-1)}
.pf-nochip .mono{font-family:var(--mono);font-size:var(--fs-sm)}
.pf-alt{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
.pf-alt th{font-weight:600;font-size:12px;color:var(--ink-3);text-align:start;padding:6px 6px;border-bottom:1px solid var(--line)}
.pf-alt td{padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:middle}
.pf-alt .num{text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap}
.pf-alt tr.me{background:var(--tile-2)}
.pf-dock{display:none}
@media (max-width:1100px){.pf-dock{display:flex;align-items:center;gap:12px;position:sticky;bottom:12px;z-index:var(--z-sticky);margin-top:-8px;padding:12px 16px;border-radius:var(--r-2);background:var(--accent-fill);color:var(--accent-fill-ink);text-decoration:none;box-shadow:var(--shadow-pop)}
  .pf-dock strong{margin-inline-start:auto;font-size:var(--fs-h3)}}
.pf-fitlist{display:flex;flex-wrap:wrap;gap:6px}
.pf-fitchip{padding:4px 10px;border-radius:999px;background:var(--tile-2);font-size:12px;color:var(--ink-2)}
@media (max-width:1100px){.pf-grid{grid-template-columns:1fr}.pf-grid > aside{position:static}}
@media (max-width:640px){.pf-row{grid-template-columns:minmax(0,1fr) auto;row-gap:6px;padding:10px 14px}.pf-stock{grid-column:1;grid-row:2;text-align:start}.pf-price{grid-column:2;grid-row:1}.pf-act{grid-column:2;grid-row:2}}
</style>
