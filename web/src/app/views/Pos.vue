<template>
  <div class="pos" :data-pos="layout">
    <UiSkeleton v-if="!boot" :lines="8" />

    <!-- nothing to sell from yet -->
    <div v-else-if="!boot.registers.length" class="pos-gate">
      <UiEmpty icon="cash" :title="$t('مفيش نقطة بيع')" :text="$t('ضيف نقطة بيع للفرع من صفحة «الفروع والمخازن»، وبعدين افتح الكاشير.')" />
      <UiButton @click="$router.push('/branches')">{{ $t('الفروع والمخازن') }}</UiButton>
    </div>

    <!-- pick the till this browser is sitting at -->
    <div v-else-if="!registerId" class="pos-gate">
      <h1>{{ $t('إنت على أنهي نقطة بيع؟') }}</h1>
      <p class="t-2 sm">{{ $t('هنفتكرها على الجهاز ده، فمش هتختار تاني كل مرة.') }}</p>
      <div class="pos-picks">
        <button v-for="r in boot.registers" :key="r.id" type="button" class="pick" @click="pickRegister(r.id)">
          <strong>{{ r.name }}</strong>
          <span class="caption t-3">{{ r.branch_name }} · <span class="mono ltr">{{ r.code }}</span></span>
          <span v-if="r.open_shifts" class="caption t-bad">{{ $t('عليها وردية مفتوحة') }}</span>
        </button>
      </div>
      <UiButton variant="ghost" @click="$router.push('/')">{{ $t('رجوع') }}</UiButton>
    </div>

    <!-- the drawer has to be open before anything is sold -->
    <div v-else-if="needShift" class="pos-gate">
      <h1>{{ $t('افتح الوردية') }}</h1>
      <p class="t-2 sm">{{ $t('اكتب الفلوس اللي في الدرج دلوقتي. ده اللي هنحاسب عليه آخر اليوم.') }}</p>
      <div class="stack" style="max-width:320px;width:100%">
        <UiField :label="$t('الرصيد الافتتاحي')" v-slot="x"><UiInput :id="x.id" v-model.number="openFloat" type="number" min="0" step="0.25" autofocus @enter="doOpenShift" /></UiField>
        <UiButton variant="primary" :loading="busy" block @click="doOpenShift">{{ $t('ابدأ الوردية') }}</UiButton>
        <UiButton variant="ghost" @click="registerId = ''">{{ $t('غيّر نقطة البيع') }}</UiButton>
      </div>
    </div>

    <template v-else>
      <header class="pos-head">
        <button type="button" class="pos-exit" :aria-label="$t('خروج من الكاشير')" :title="$t('خروج من الكاشير')" @click="leave"><UiIcon name="logout" :size="18" /></button>
        <strong class="pos-store">{{ me?.tenant.name }}</strong>
        <span class="caption t-3 hide-sm">{{ registerName }} · {{ boot.user.name }}</span>
        <div class="grow"></div>
        <button v-if="boot.parked.length" type="button" class="pos-chip" @click="parkOpen = true">
          <UiIcon name="pause" :size="14" />{{ $t('معلّق') }} <span class="num">{{ boot.parked.length }}</span>
        </button>
        <span v-if="shift" class="pos-chip"><UiIcon name="clock" :size="14" />{{ $t('الوردية') }} <span class="num">{{ elapsed }}</span></span>
        <button v-if="can('pos.return')" type="button" class="pos-chip" @click="openReturn"><UiIcon name="refresh" :size="14" />{{ $t('مرتجع') }}</button>
        <button v-if="hasModule('customer_display')" type="button" class="pos-chip hide-sm" @click="openDisplay"><UiIcon name="laptop" :size="14" />{{ $t('شاشة العميل') }}</button>
      </header>

      <component
        :is="layoutComp" :cart="cart.state" :totals="cart.totals.value" :paid="cart.paid.value" :remaining="cart.remaining.value" :change="cart.change.value"
        :boot="boot" :currency="currency" :results="results" :searching="searching" :categories="categories" :busy="busy" :last-added="lastAdded"
        @scan="onScan" @search="(q: string, c: string | null) => onSearch(q, c)" @add="addItem" @select="(i: number) => (cart.state.selected = i)"
        @qty="(p: any) => cart.setQty(p.i, p.qty)" @remove="cart.remove" @pay="payWith" @amount="setAmount"
        @customer="customerOpen = true" @discount="openDiscount" @offer="openOffer" @park="park" @complete="complete" @clear="askClear"
      />

      <footer v-if="layout === 'scan'" class="pos-foot">
        <span v-for="k in keyLegend" :key="k.key" class="pos-key-hint"><kbd class="pos-kbd">{{ k.key }}</kbd>{{ k.label }}</span>
        <div class="grow"></div>
        <span class="caption">{{ $t('المخزن') }}: {{ registerName }}</span>
      </footer>
    </template>

    <!-- ===== customer ===== -->
    <UiModal :open="customerOpen" :title="$t('العميل')" size="sm" @close="customerOpen = false">
      <div class="stack">
        <UiInput v-model="customerQ" icon="search" :placeholder="$t('اسم أو تليفون')" autofocus @enter="findCustomers" />
        <div v-if="cart.state.customer" class="row between sm">
          <span><strong>{{ cart.state.customer.name }}</strong> <span class="caption t-3 mono ltr">{{ cart.state.customer.phone }}</span></span>
          <UiButton size="sm" variant="ghost" @click="cart.state.customer = null; dropOffer()">{{ $t('شيل العميل') }}</UiButton>
        </div>
        <div v-for="c in customerHits" :key="c.id" class="p-row pick-row" role="button" tabindex="0" @click="pickCustomer(c)" @keydown.enter="pickCustomer(c)">
          <span class="grow"><strong class="sm">{{ c.name }}</strong><br><span class="caption t-3 mono ltr">{{ c.phone || '—' }}</span></span>
          <span v-if="Number(c.balance) > 0" class="caption t-bad">{{ $t('عليه {0}', [fmtMoney(c.balance, currency)]) }}</span>
        </div>
        <UiButton v-if="can('customer.manage') && customerQ.trim()" icon="plus" @click="quickCustomer">{{ $t('عميل جديد باسم «{0}»', [customerQ.trim()]) }}</UiButton>
      </div>
    </UiModal>

    <!-- ===== discount ===== -->
    <UiModal :open="discountOpen" :title="$t('خصم على الفاتورة')" size="sm" @close="discountOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('نسبة %')" v-slot="x"><UiInput :id="x.id" v-model.number="discountForm.pct" type="number" min="0" max="100" autofocus /></UiField>
          <UiField :label="$t('أو مبلغ')" v-slot="x"><UiInput :id="x.id" v-model.number="discountForm.amount" type="number" min="0" /></UiField>
        </div>
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="discountForm.reason" :placeholder="$t('مثال: عميل دائم')" /></UiField>
        <p class="caption t-3">{{ $t('المسموح لك لحد {0}%. فوق كده محتاج موافقة مدير.', [boot?.settings.max_discount_pct]) }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" @click="applyDiscount">{{ $t('طبّق') }}</UiButton>
        <UiButton variant="ghost" @click="clearDiscount">{{ $t('شيل الخصم') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== the shop's own offers: tier, coupon, points ===== -->
    <UiModal :open="offerOpen" :title="$t('عروض وخصومات')" size="sm" @close="offerOpen = false">
      <div class="stack">
        <div v-if="!cart.state.customer" class="row between sm">
          <span class="t-2">{{ $t('الكوبون والنقط بيتحسبوا على عميل.') }}</span>
          <UiButton size="sm" @click="offerOpen = false; customerOpen = true">{{ $t('اختار العميل') }}</UiButton>
        </div>
        <div v-else-if="offerCustomer" class="offer-who">
          <strong>{{ cart.state.customer.name }}</strong>
          <span v-if="offerCustomer.tier_name" class="pos-chip">{{ offerCustomer.tier_name }}<template v-if="offerCustomer.tier_pct"> · {{ offerCustomer.tier_pct }}%</template></span>
          <span class="caption t-3">{{ $t('رصيده {0} نقطة = {1}', [offerCustomer.points, fmtMoney(offerCustomer.points_value, currency)]) }}</span>
        </div>

        <UiField :label="$t('كود الكوبون')" v-slot="x">
          <UiInput :id="x.id" v-model="offerForm.code" class="ltr" :placeholder="$t('مثال: WELCOME')" autofocus @enter="applyOffer" />
        </UiField>

        <template v-if="offerCustomer && offerCustomer.points > 0">
          <UiField :label="$t('استبدال نقط')" v-slot="x">
            <UiInput :id="x.id" v-model.number="offerForm.points" type="number" min="0" :max="offerCustomer.points" step="1" @enter="applyOffer" />
          </UiField>
          <div class="row sm-gap">
            <UiButton size="sm" variant="ghost" @click="offerForm.points = offerCustomer.points">{{ $t('كل النقط') }}</UiButton>
            <UiButton size="sm" variant="ghost" @click="offerForm.points = 0">{{ $t('من غير نقط') }}</UiButton>
            <span class="caption t-3">{{ $t('أقل استبدال {0} نقطة، وأقصى {1}% من الفاتورة', [offerCustomer.min_redeem, offerCustomer.max_redeem_pct]) }}</span>
          </div>
        </template>

        <div v-if="cart.state.offer.allowance?.total" class="offer-now">
          <span class="grow">{{ cart.state.offer.allowance.text }}</span>
          <strong class="num t-ok">−{{ fmtMoney(cart.state.offer.allowance.total, currency) }}</strong>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="offerBusy" @click="applyOffer">{{ $t('طبّق') }}</UiButton>
        <UiButton variant="ghost" @click="dropOffer">{{ $t('شيل العرض') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== manager authorisation ===== -->
    <UiModal :open="!!authAsk" :title="$t('موافقة مدير')" size="sm" locked @close="authAsk = null">
      <div class="stack">
        <p class="sm t-2">{{ authAsk?.message }}</p>
        <UiField :label="$t('اسم المستخدم')" v-slot="x"><UiInput :id="x.id" v-model="authForm.username" autocomplete="off" autofocus /></UiField>
        <UiField :label="$t('كلمة المرور')" v-slot="x"><UiInput :id="x.id" v-model="authForm.password" type="password" autocomplete="off" @enter="doAuthorize" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" @click="doAuthorize">{{ $t('موافقة') }}</UiButton>
        <UiButton variant="ghost" @click="authAsk = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== parked baskets ===== -->
    <UiModal :open="parkOpen" :title="$t('الفواتير المعلّقة')" @close="parkOpen = false">
      <div class="stack sm-gap">
        <UiEmpty v-if="!boot?.parked.length" icon="pause" :title="$t('مفيش فواتير معلّقة')" />
        <div v-for="p in boot?.parked || []" :key="p.id" class="p-row">
          <span class="grow"><strong class="sm">{{ p.park_label || p.customer_label || p.code }}</strong><br><span class="caption t-3 mono ltr">{{ p.code }} · {{ fmtRel(p.created_at) }}</span></span>
          <span class="num">{{ fmtMoney(p.total, currency) }}</span>
          <UiButton size="sm" @click="resume(p)">{{ $t('كمّل') }}</UiButton>
          <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="dropParked(p)" />
        </div>
      </div>
    </UiModal>

    <!-- ===== serial picker ===== -->
    <UiModal :open="!!serialAsk" :title="$t('اختار الرقم التسلسلي')" size="sm" @close="serialAsk = null">
      <div class="stack sm-gap">
        <p class="caption t-3">{{ $t('محتاج {0} رقم', [serialAsk?.need]) }}</p>
        <label v-for="s in serialAsk?.options || []" :key="s.id" class="perm" :class="{ on: serialPick.includes(s.serial) }">
          <input type="checkbox" :value="s.serial" v-model="serialPick" />
          <span class="mono ltr">{{ s.serial }}</span>
        </label>
        <UiEmpty v-if="!serialAsk?.options.length" icon="hash" :title="$t('مفيش أرقام متاحة في المخزن')" />
      </div>
      <template #footer><UiButton variant="primary" :disabled="serialPick.length !== serialAsk?.need" @click="applySerials">{{ $t('تمام') }}</UiButton></template>
    </UiModal>

    <!-- ===== return ===== -->
    <UiModal :open="returnOpen" :title="$t('مرتجع')" size="lg" @close="returnOpen = false">
      <div class="stack">
        <div class="hstack">
          <UiInput v-model="returnCode" icon="search" class="grow" :placeholder="$t('رقم الفاتورة أو امسح الإيصال')" autofocus @enter="findSale" />
          <UiButton :loading="busy" @click="findSale">{{ $t('دوّر') }}</UiButton>
        </div>
        <template v-if="returnSale">
          <div class="row between sm"><span><strong class="mono ltr">{{ returnSale.sale.code }}</strong> · {{ fmtDate(returnSale.sale.completed_at, true) }}</span><span class="num">{{ fmtMoney(returnSale.sale.total, currency) }}</span></div>
          <div v-for="l in returnSale.lines" :key="l.id" class="p-row">
            <span class="grow"><strong class="sm">{{ l.name }}</strong><br><span class="caption t-3">{{ $t('اتباع {0}', [fmtNum(l.qty, 3)]) }}<template v-if="Number(l.returned_qty) > 0"> · {{ $t('راجع منها {0}', [fmtNum(l.returned_qty, 3)]) }}</template></span></span>
            <label class="qty"><span class="sr-only">{{ $t('الكمية') }}</span>
              <input class="ui-control mono" type="number" min="0" :max="Number(l.qty) - Number(l.returned_qty)" step="0.001" v-model.number="returnQty[l.id]" />
            </label>
            <label class="perm"><input type="checkbox" v-model="returnDamaged[l.id]" /><span class="caption">{{ $t('تالف') }}</span></label>
          </div>
          <div class="row between"><strong>{{ $t('المبلغ المرتجع') }}</strong><strong class="num">{{ fmtMoney(returnTotal, currency) }}</strong></div>
          <UiField :label="$t('طريقة الرد')" v-slot="x"><UiSelect :id="x.id" v-model="returnMethod" :options="refundOptions" /></UiField>
          <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="returnReason" :placeholder="$t('مثال: المقاس مش مظبوط')" /></UiField>
        </template>
      </div>
      <template #footer v-if="returnSale">
        <UiButton variant="primary" :loading="busy" :disabled="returnTotal <= 0" @click="doReturn">{{ $t('ارجاع {0}', [fmtMoney(returnTotal, currency)]) }}</UiButton>
        <UiButton variant="ghost" @click="returnOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== done ===== -->
    <UiModal :open="!!done" :title="$t('تمت الفاتورة')" size="sm" locked @close="done = null">
      <div class="stack done-box">
        <span class="done-total num">{{ fmtMoney(done?.total, currency) }}</span>
        <span v-if="Number(done?.change_given) > 0" class="done-change">{{ $t('الباقي للعميل') }} <strong class="num">{{ fmtMoney(done?.change_given, currency) }}</strong></span>
        <span v-if="Number(done?.credit_total) > 0" class="caption t-bad">{{ $t('على الحساب {0}', [fmtMoney(done?.credit_total, currency)]) }}</span>
        <span class="caption t-3 mono ltr">{{ done?.code }}</span>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="receipt" @click="printReceipt(done.id)">{{ $t('طباعة الإيصال') }}</UiButton>
        <UiButton @click="done = null">{{ $t('فاتورة جديدة') }} <kbd class="pos-kbd">Enter</kbd></UiButton>
        <div class="grow"></div>
        <label class="perm"><input type="checkbox" v-model="autoPrint" @change="rememberAutoPrint" /><span class="caption">{{ $t('اطبع لوحده') }}</span></label>
      </template>
    </UiModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { UiButton, UiIcon, UiInput, UiField, UiSelect, UiModal, UiEmpty, UiSkeleton, fmtMoney, fmtNum, fmtDate, fmtRel, toast, confirm, prompt } from '../../ui';
import { api, errText, qs } from '../../api';
import { me, can, hasModule } from '../session';
import { t } from '../../i18n';
import { useCart, m2 } from '../pos/cart';
import ScanLayout from '../pos/ScanLayout.vue';
import GridLayout from '../pos/GridLayout.vue';
import TouchLayout from '../pos/TouchLayout.vue';

const router = useRouter();
const boot = ref<any>(null);
const registerId = ref(localStorage.getItem('ros.pos.register') || '');
const busy = ref(false);
const results = ref<any[]>([]); const searching = ref(false); const categories = ref<any[]>([]);
const lastAdded = ref<{ name: string; code?: string } | null>(null);
const openFloat = ref(0);
const done = ref<any>(null);
const now = ref(Date.now());

const cart = useCart(() => boot.value?.tax || { enabled: false, rate: 0, inclusive: true });
const currency = computed(() => boot.value?.currency || me.value?.tenant.currency || 'EGP');
const shift = computed(() => boot.value?.shift || null);
const registerName = computed(() => boot.value?.registers.find((r: any) => r.id === registerId.value)?.name || '');
const needShift = computed(() => !!boot.value && boot.value.modules.includes('cash_register') && boot.value.settings.require_shift && (!shift.value || shift.value.register_id !== registerId.value));
const layout = computed(() => boot.value?.layout || 'scan');
const layoutComp = computed(() => ({ scan: ScanLayout, grid: GridLayout, touch: TouchLayout } as any)[layout.value] || ScanLayout);
const elapsed = computed(() => {
  if (!shift.value) return '';
  const s = Math.max(0, Math.floor((now.value - new Date(shift.value.opened_at).getTime()) / 1000));
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
});
const keyLegend = [
  { key: 'F2', label: t('مسح') }, { key: 'F4', label: t('العميل') }, { key: 'F5', label: t('مرتجع') },
  { key: 'F3', label: t('عروض') }, { key: 'F6', label: t('خصم') }, { key: 'F7', label: t('تعليق') }, { key: 'F8', label: t('كاش') },
  { key: 'Del', label: t('حذف سطر') }, { key: 'Enter', label: t('إنهاء') },
];

/* ---------- boot ---------- */
async function load() {
  try {
    boot.value = await api.get('/api/v1/pos/boot');
    if (registerId.value && !boot.value.registers.some((r: any) => r.id === registerId.value)) registerId.value = '';
    if (!registerId.value && boot.value.shift) pickRegister(boot.value.shift.register_id);
    if (!registerId.value && boot.value.registers.length === 1) pickRegister(boot.value.registers[0].id);
    if (boot.value.layout !== 'scan' && !categories.value.length) {
      try { categories.value = (await api.get('/api/v1/catalog/meta')).categories.filter((c: any) => c.status === 'active'); } catch { /* the grid still works without them */ }
      if (!results.value.length) onSearch('');
    }
  } catch (e) { toast.error(errText(e)); }
}
function pickRegister(id: string) { registerId.value = id; localStorage.setItem('ros.pos.register', id); }
async function doOpenShift() {
  busy.value = true;
  try { await api.post('/api/v1/pos/shifts', { register_id: registerId.value, opening_float: Number(openFloat.value) || 0 }); await load(); toast.success(t('الوردية اتفتحت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function leave() { router.push('/'); }

/* ---------- finding and adding ---------- */
async function onScan(code: string) {
  if (!code.trim()) return;
  busy.value = true;
  try {
    const hit = await api.get('/api/v1/pos/scan' + qs({ code: code.trim(), register_id: registerId.value }));
    await addItem(hit, hit.qty || 1);
  } catch (e) {
    const hits = await api.get('/api/v1/pos/search' + qs({ q: code.trim(), register_id: registerId.value, limit: 24 })).catch(() => null);
    if (hits?.items?.length === 1) await addItem(hits.items[0], 1);
    else if (hits?.items?.length) { results.value = hits.items; }
    else toast.error(errText(e));
  } finally { busy.value = false; }
}
async function onSearch(q: string, categoryId?: string | null) {
  searching.value = true;
  try { results.value = (await api.get('/api/v1/pos/search' + qs({ q, category_id: categoryId || undefined, register_id: registerId.value, limit: 40 }))).items; }
  catch (e) { toast.error(errText(e)); } finally { searching.value = false; }
}
async function addItem(item: any, qty = 1) {
  if (item.serial_kind && item.serial_kind !== 'none') return askSerials(item, qty);
  const line = cart.add(item, qty);
  lastAdded.value = { name: line.name, code: item.code };
}
async function askSerials(item: any, qty: number) {
  try {
    const r = await api.get('/api/v1/inventory/serials' + qs({ variant_id: item.variant_id, status: 'in_stock', limit: 100 }));
    serialPick.value = [];
    serialAsk.value = { item, need: Math.max(1, Math.round(qty)), options: r.items };
  } catch (e) { toast.error(errText(e)); }
}
const serialAsk = ref<any>(null); const serialPick = ref<string[]>([]);
function applySerials() {
  const { item, need } = serialAsk.value;
  const line = cart.add(item, need);
  line.serials = [...serialPick.value];
  lastAdded.value = { name: line.name };
  serialAsk.value = null;
}

/* ---------- payment ---------- */
function payWith(method: any) {
  if (method === 'credit' && !cart.state.customer) { customerOpen.value = true; return toast.error(t('البيع الآجل لازم يكون على عميل')); }
  cart.payAll(method);
}
function setAmount(p: { i: number; amount: number }) { if (cart.state.payments[p.i]) cart.state.payments[p.i].amount = p.amount; }

async function complete() {
  if (!cart.state.lines.length) return;
  if (!cart.state.payments.length) cart.payAll('cash');
  if (cart.remaining.value > 0.004) return toast.error(t('ناقص {0}', [fmtMoney(cart.remaining.value, currency.value)]));
  busy.value = true;
  try {
    const r = await api.post('/api/v1/pos/sales', cart.payload(registerId.value));
    done.value = r;
    cart.clear();
    await load();
    if (autoPrint.value) printReceipt(r.id);
  } catch (e: any) {
    if (needsManager(e)) return;
    toast.error(errText(e));
  } finally { busy.value = false; }
}

/* ---------- manager authorisation ---------- */
const authAsk = ref<{ message: string; actions: string[]; retry: () => void } | null>(null);
const authForm = reactive({ username: '', password: '' });
/** A 403 that names a permission is an invitation for a manager to stand there and allow it. */
function needsManager(e: any): boolean {
  const perm = String(e?.message || '').match(/requires ([a-z_.]+)/)?.[1] || (e?.status === 403 ? String(e?.message || '').match(/(pos\.[a-z_]+|customer\.credit)/)?.[1] : null);
  if (e?.status !== 403 || !perm) return false;
  authAsk.value = { message: t('العملية دي محتاجة موافقة مدير: {0}', [permLabel(perm)]), actions: [perm], retry: complete };
  authForm.username = ''; authForm.password = '';
  return true;
}
const PERM_LABELS: Record<string, string> = {
  'pos.discount': t('خصم'), 'pos.discount_override': t('خصم فوق الحد'), 'pos.price_override': t('تغيير السعر'),
  'pos.return': t('مرتجع'), 'pos.void': t('إلغاء فاتورة'), 'customer.credit': t('بيع آجل'),
};
const permLabel = (p: string) => PERM_LABELS[p] || p;
async function doAuthorize() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/pos/authorize', { username: authForm.username, password: authForm.password, actions: authAsk.value!.actions });
    cart.state.authorization = { token: r.token, by: r.by, actions: r.actions };
    toast.success(t('موافقة {0}', [r.by]));
    const again = authAsk.value!.retry;
    authAsk.value = null;
    again();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

/* ---------- the shop's own offers ---------- */
/**
 * A tier discount, a coupon and points are the shop's rules, not the cashier's judgement, so the till never
 * works them out: it sends the basket to /pos/price and shows whatever comes back. The same call runs again
 * whenever the basket changes, because a coupon with a minimum can stop being valid when a line is removed.
 */
const offerOpen = ref(false); const offerBusy = ref(false);
const offerForm = reactive({ code: '', points: 0 });
const offerCustomer = ref<any>(null);

async function priceNow(body: any) {
  return api.post('/api/v1/pos/price', {
    register_id: registerId.value,
    customer_id: cart.state.customer?.id ?? null,
    discount_amount: cart.state.discount.amount || null,
    discount_pct: cart.state.discount.pct || null,
    lines: cart.state.lines.map((l) => ({
      variant_id: l.variant_id, qty: l.qty,
      unit_price: l.unit_price !== l.list_price ? l.unit_price : null,
      discount_amount: l.discount_amount || null,
    })),
    ...body,
  });
}

async function openOffer() {
  if (!cart.state.lines.length) return toast.error(t('السلة فاضية'));
  offerForm.code = cart.state.offer.coupon_code;
  offerForm.points = cart.state.offer.redeem_points;
  offerOpen.value = true;
  offerCustomer.value = null;
  if (!cart.state.customer) return;
  try { offerCustomer.value = (await priceNow({ coupon_code: null, redeem_points: null })).customer; }
  catch { /* the balance is a courtesy; the coupon box still works without it */ }
}

async function applyOffer() {
  offerBusy.value = true;
  try {
    const r = await priceNow({ coupon_code: offerForm.code.trim() || null, redeem_points: offerForm.points || null });
    cart.state.offer = { coupon_code: offerForm.code.trim(), redeem_points: offerForm.points || 0, allowance: r.allowance.total > 0 ? r.allowance : null };
    cart.state.quote = { key: cart.quoteKey(), ...r };
    offerCustomer.value = r.customer || offerCustomer.value;
    if (!r.allowance.total) toast.error(t('مفيش خصم اتطبق'));
    else { toast.success(r.allowance.text); offerOpen.value = false; }
  } catch (e) { toast.error(errText(e)); } finally { offerBusy.value = false; }
}
function dropOffer() { offerForm.code = ''; offerForm.points = 0; cart.clearOffer(); offerOpen.value = false; }

/**
 * Whatever the shop's own rules take off this basket — an automatic offer, a wholesale price, a coupon, points
 * — is worked out on the server and nowhere else. The till asks again every time the basket moves, and while
 * it waits it shows plain arithmetic rather than a number it is not sure of.
 */
const priceOnServer = computed(() => hasModule('promotions') || hasModule('wholesale') || !!cart.state.customer);
let quoteTimer: any;
watch(cart.quoteKey, (key) => {
  clearTimeout(quoteTimer);
  const hadOffer = !!(cart.state.offer.coupon_code || cart.state.offer.redeem_points);
  if (!cart.state.lines.length) { cart.state.quote = null; cart.state.pricing = false; if (hadOffer) cart.clearOffer(); return; }
  if (!priceOnServer.value && !hadOffer) return;
  cart.state.pricing = true;
  quoteTimer = setTimeout(async () => {
    try {
      const r = await priceNow({ coupon_code: cart.state.offer.coupon_code || null, redeem_points: cart.state.offer.redeem_points || null });
      cart.state.quote = { key, ...r };
      cart.state.offer.allowance = r.allowance?.total > 0 ? r.allowance : null;
    } catch (e) {
      cart.state.quote = null;
      if (hadOffer) { cart.clearOffer(); offerForm.code = ''; offerForm.points = 0; toast.error(t('العرض اتشال: {0}', [errText(e)])); }
    } finally { cart.state.pricing = false; }
  }, 350);
}, { immediate: true });

/* ---------- customer ---------- */
const customerOpen = ref(false); const customerQ = ref(''); const customerHits = ref<any[]>([]);
async function findCustomers() {
  if (!customerQ.value.trim()) return;
  try { customerHits.value = (await api.get('/api/v1/customers/search' + qs({ q: customerQ.value.trim() }))).items; }
  catch (e) { toast.error(errText(e)); }
}
function pickCustomer(c: any) { cart.state.customer = c; cart.clearOffer(); offerForm.code = ''; offerForm.points = 0; customerOpen.value = false; customerHits.value = []; customerQ.value = ''; }
async function quickCustomer() {
  const phone = await prompt({ title: t('عميل جديد'), label: t('التليفون'), message: t('الاسم: {0}', [customerQ.value.trim()]), confirmLabel: t('إضافة') });
  if (phone === null) return;
  try {
    const c = await api.post('/api/v1/customers', { name: customerQ.value.trim(), phone: phone || null, tags: [], credit_limit: 0, status: 'active' });
    pickCustomer(c);
  } catch (e) { toast.error(errText(e)); }
}

/* ---------- discount ---------- */
const discountOpen = ref(false);
const discountForm = reactive({ pct: 0, amount: 0, reason: '' });
function openDiscount() {
  if (!can('pos.discount') && !cart.state.authorization) { authAsk.value = { message: t('الخصم محتاج موافقة مدير'), actions: ['pos.discount', 'pos.discount_override'], retry: () => (discountOpen.value = true) }; return; }
  discountForm.pct = cart.state.discount.pct || 0; discountForm.amount = cart.state.discount.amount || 0; discountForm.reason = cart.state.discount.reason;
  discountOpen.value = true;
}
function applyDiscount() {
  cart.state.discount = { amount: Number(discountForm.amount) || 0, pct: Number(discountForm.pct) || null, reason: discountForm.reason };
  cart.state.payments = [];
  discountOpen.value = false;
}
function clearDiscount() { cart.state.discount = { amount: 0, pct: null, reason: '' }; discountOpen.value = false; }

/* ---------- parking ---------- */
const parkOpen = ref(false);
async function park() {
  if (!cart.state.lines.length) return;
  const label = await prompt({ title: t('تعليق الفاتورة'), label: t('علامة تفتكرها بيها'), message: t('مثال: الست أم محمد، أو العربية السودا'), confirmLabel: t('تعليق') });
  if (label === null) return;
  busy.value = true;
  try { await api.post('/api/v1/pos/park', { ...cart.payload(registerId.value), label: label || null, payments: undefined }); cart.clear(); await load(); toast.success(t('اتعلّقت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function resume(p: any) {
  try {
    const r = await api.get(`/api/v1/pos/parked/${p.id}`);
    cart.clear();
    for (const l of r.lines) {
      const line = cart.add({ variant_id: l.variant_id, product_id: l.product_id, name: l.name, unit_label: l.unit_label, unit_price: Number(l.unit_price), allows_decimal: true, thumb: null }, Number(l.qty));
      line.discount_amount = Number(l.discount_amount) || 0;
      line.serials = l.serials || [];
    }
    cart.state.saleId = p.id;
    if (r.sale.customer_id) cart.state.customer = { id: r.sale.customer_id, name: r.sale.customer_label };
    parkOpen.value = false;
  } catch (e) { toast.error(errText(e)); }
}
async function dropParked(p: any) {
  if (!(await confirm({ title: t('حذف الفاتورة المعلّقة؟'), message: p.park_label || p.code, confirmLabel: t('حذف'), danger: true }))) return;
  try { await api.del(`/api/v1/pos/parked/${p.id}`); await load(); } catch (e) { toast.error(errText(e)); }
}

/* ---------- returns ---------- */
const returnOpen = ref(false); const returnCode = ref(''); const returnSale = ref<any>(null);
const returnQty = reactive<Record<string, number>>({}); const returnDamaged = reactive<Record<string, boolean>>({});
const returnMethod = ref<'cash' | 'card' | 'wallet' | 'transfer' | 'credit'>('cash');
const returnReason = ref('');
const refundOptions = computed(() => [
  { value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') },
  ...(returnSale.value?.sale.customer_id ? [{ value: 'credit', label: t('على حساب العميل') }] : []),
]);
const returnTotal = computed(() => {
  if (!returnSale.value) return 0;
  return m2(returnSale.value.lines.reduce((n: number, l: any) => n + (Number(returnQty[l.id]) || 0) * (Number(l.total) / Number(l.qty)), 0));
});
function openReturn() { returnOpen.value = true; returnSale.value = null; returnCode.value = ''; }
async function findSale() {
  busy.value = true;
  try {
    returnSale.value = await api.get('/api/v1/pos/sales/lookup' + qs({ code: returnCode.value.trim() }));
    for (const l of returnSale.value.lines) { returnQty[l.id] = 0; returnDamaged[l.id] = false; }
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function doReturn() {
  const lines = returnSale.value.lines.filter((l: any) => Number(returnQty[l.id]) > 0)
    .map((l: any) => ({ line_id: l.id, qty: Number(returnQty[l.id]), restock: !returnDamaged[l.id] }));
  if (!lines.length) return toast.error(t('اختار اللي راجع'));
  busy.value = true;
  try {
    const r = await api.post('/api/v1/pos/returns', {
      register_id: registerId.value, original_sale_id: returnSale.value.sale.id, lines,
      refunds: [{ method: returnMethod.value, amount: returnTotal.value }], reason: returnReason.value || null,
      authorization: cart.state.authorization?.token ?? null,
    });
    toast.success(t('اتعمل مرتجع {0}', [r.code]));
    returnOpen.value = false;
    printReceipt(r.id);
  } catch (e: any) {
    if (e?.status === 403) { authAsk.value = { message: t('المرتجع محتاج موافقة مدير'), actions: ['pos.return'], retry: doReturn }; return; }
    toast.error(errText(e));
  } finally { busy.value = false; }
}

/* ---------- receipt, display, clearing ---------- */
const autoPrint = ref(localStorage.getItem('ros.pos.autoprint') === '1');
function rememberAutoPrint() { localStorage.setItem('ros.pos.autoprint', autoPrint.value ? '1' : '0'); }
function printReceipt(id: string) { window.open(`/receipt/${id}?print=1`, 'ros-receipt', 'width=420,height=720'); }
function openDisplay() { window.open('/pos/display', 'ros-display', 'width=900,height=600'); }
async function askClear() {
  if (!cart.state.lines.length) return;
  if (!(await confirm({ title: t('إلغاء الفاتورة؟'), message: t('السلة كلها هتتمسح.'), confirmLabel: t('إلغاء الفاتورة'), danger: true }))) return;
  cart.clear();
}

/* ---------- the customer-facing screen mirrors the basket ---------- */
let channel: BroadcastChannel | null = null;
watch(() => [cart.state.lines, cart.totals.value, cart.state.customer], () => {
  if (!channel) return;
  const sum = cart.totals.value;
  // the channel clones what it is given, and a reactive object cannot be cloned: send plain JSON, nothing else
  const payload = {
    store: me.value?.tenant.name || '', currency: currency.value,
    lines: cart.state.lines.map((l) => ({ name: String(l.name), qty: Number(l.qty), unit_price: Number(l.unit_price), unit: l.unit_label ? String(l.unit_label) : null })),
    totals: { total: Number(sum.total), subtotal: Number(sum.subtotal), tax_total: Number(sum.tax_total), discount_total: Number(sum.discount_total), count: Number(sum.count), qty: Number(sum.qty) },
    customer: cart.state.customer?.name ? String(cart.state.customer.name) : null,
  };
  try { channel.postMessage(JSON.parse(JSON.stringify(payload))); } catch { /* the display is a convenience, never a reason to break a sale */ }
}, { deep: true });

/* ---------- keyboard ---------- */
function onKey(e: KeyboardEvent) {
  const inModal = !!(authAsk.value || serialAsk.value || returnOpen.value || parkOpen.value || customerOpen.value || discountOpen.value || offerOpen.value);
  if (e.key === 'Escape') { if (!inModal) askClear(); return; }
  if (inModal) return;
  if (done.value) { if (e.key === 'Enter') { e.preventDefault(); done.value = null; } return; }
  // Delete inside a text box erases a character; it must never also drop a line from the basket
  const typing = /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName || '') || (e.target as HTMLElement)?.isContentEditable;
  const map: Record<string, () => void> = {
    F2: () => document.querySelector<HTMLInputElement>('[data-pos-scan]')?.focus(),
    F3: () => openOffer(),
    F4: () => (customerOpen.value = true),
    F5: () => can('pos.return') && openReturn(),
    F6: () => openDiscount(),
    F7: () => park(),
    F8: () => payWith('cash'), F9: () => payWith('card'), F10: () => payWith('wallet'), F11: () => payWith('credit'),
    ...(typing ? {} : { Delete: () => cart.state.selected >= 0 && cart.remove(cart.state.selected) }),
  };
  if (map[e.key]) { e.preventDefault(); map[e.key](); return; }
  if (e.key === 'Enter' && !(e.target as HTMLElement)?.hasAttribute?.('data-pos-scan') && cart.state.lines.length) { e.preventDefault(); complete(); }
  if ((e.key === '+' || e.key === '-') && cart.state.selected >= 0 && !typing) {
    e.preventDefault();
    cart.setQty(cart.state.selected, cart.state.lines[cart.state.selected].qty + (e.key === '+' ? 1 : -1));
  }
}

let timer: any;
onMounted(async () => {
  document.addEventListener('keydown', onKey);
  try { channel = new BroadcastChannel('ros-pos'); } catch { channel = null; }
  timer = setInterval(() => (now.value = Date.now()), 1000);
  await load();
});
onUnmounted(() => { document.removeEventListener('keydown', onKey); clearInterval(timer); channel?.close(); });
</script>

<style>
.pos-body{flex:1;display:flex;min-height:0}
.pos-body main{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px;padding:16px;overflow:auto}
.pos-pay{width:440px;flex:none;display:flex;flex-direction:column;gap:14px;padding:16px;background:var(--tile);border-inline-start:1px solid var(--line);overflow:auto}
.offer-who{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.offer-now{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--surface-2)}
.pay-customer{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);color:var(--ink)}
.pay-customer:hover{border-color:var(--line-strong)}
.pay-avatar{width:36px;height:36px;flex:none;border-radius:var(--r-2);display:grid;place-items:center;background:var(--tile-3);font-weight:700}
.pay-due{display:flex;flex-direction:column;gap:2px}
.pay-amount{display:flex;align-items:baseline;gap:8px;font-size:56px;font-weight:700;line-height:1;font-family:var(--display)}
.pay-cur{font-size:15px;color:var(--ink-3);font-family:var(--font)}
.pay-sum{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;font-size:var(--fs-sm);padding-bottom:12px;border-bottom:1px solid var(--line)}
.pay-sum > span{display:flex;justify-content:space-between;gap:8px}
.pay-keys{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pay-key{display:flex;align-items:center;justify-content:space-between;gap:8px;height:48px;padding:0 12px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile-2);color:var(--ink);font-size:var(--fs-sm)}
.pay-key:hover{border-color:var(--brand)}
.pay-key.on{background:var(--brand);color:var(--brand-ink);border-color:var(--brand);font-weight:700}
.pay-key.on .pos-kbd{color:var(--brand-ink);border-color:currentColor;background:transparent}
.pay-rows{display:flex;flex-direction:column;gap:6px}
.pay-row{display:flex;align-items:center;gap:10px}
.pay-row input{flex:1;height:44px;font-size:18px;text-align:start}
.pay-change{display:flex;align-items:baseline;justify-content:space-between}
.pay-change strong{font-size:26px}
.grid-more{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
@media (max-width:860px){.pos-body{flex-direction:column}.pos-pay{width:auto;border-inline-start:0;border-top:1px solid var(--line)}}
.pos{min-height:100vh;display:flex;flex-direction:column;background:var(--ground);color:var(--ink)}
.pos-gate{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center}
.pos-gate h1{font-size:24px}
.pos-picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;width:min(720px,100%)}
.pos-head{height:56px;flex:none;display:flex;align-items:center;gap:12px;padding:0 16px;background:var(--tile);border-bottom:1px solid var(--line)}
.pos-store{font-size:15px}
.pos-exit{width:36px;height:36px;border-radius:var(--r-2);display:grid;place-items:center;color:var(--ink-2)}
.pos-exit:hover{background:var(--tile-2);color:var(--ink)}
.pos-chip{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);color:var(--ink-2);font-size:var(--fs-sm)}
.pos-chip:hover{color:var(--ink);border-color:var(--line-strong)}
.pos-foot{height:34px;flex:none;display:flex;align-items:center;gap:16px;padding:0 16px;background:var(--tile);border-top:1px solid var(--line);font-size:var(--fs-caption);color:var(--ink-3);overflow-x:auto}
.pos-key-hint{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.pos-kbd{font-family:var(--mono);font-size:11px;line-height:1;padding:3px 6px;border:1px solid var(--line-strong);border-radius:4px;color:var(--ink-2);background:var(--tile-2);direction:ltr;unicode-bidi:isolate}
.pick-row{cursor:pointer}
.pick-row:hover{background:var(--tile-2)}
.done-box{align-items:center;text-align:center;padding:12px 0}
.done-total{font-size:40px;font-weight:700;font-family:var(--display)}
.done-change{font-size:18px;color:var(--ok)}
.qty input{width:90px;text-align:center}
@media (max-width:820px){.hide-sm{display:none}}
</style>
