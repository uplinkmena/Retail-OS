<template>
  <div class="stack lg">
    <PageHeader :title="$t('يومي')" :description="$t('خط سيرك، واللي اتطلب واتحصّل النهارده. كل أوردر بتكتبه هنا بيدخل نفس محرك الطلبات، وبسعر القائمة بتاعة المحل.')" />

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="6" />
    <template v-else>
      <div class="grid auto-4">
        <UiStat :label="$t('محلات على خط سيري')" :value="fmtNum(day.mine.customers)" icon="store" />
        <UiStat :label="$t('المستحق عليهم')" :value="fmtMoney(day.mine.owed, currency)" icon="wallet" :tone="day.mine.owed > 0 ? 'warning' : 'success'" />
        <UiStat :label="$t('أوردرات النهارده')" :value="fmtNum(day.today.orders)" :hint="fmtMoney(day.today.ordered, currency)" tone="primary" />
        <UiStat :label="$t('حصّلت النهارده')" :value="fmtMoney(day.today.collected, currency)" icon="cash" tone="success" />
      </div>

      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('خط السير') }}</h2>
          <UiInput v-model="q" icon="search" :placeholder="$t('اسم المحل أو رقمه')" style="max-width:240px" @enter="loadCustomers" />
        </div>
        <div class="panel-body flush">
          <UiEmpty v-if="!customers.length" icon="store" :title="$t('مفيش محلات عليك')" :text="$t('الإدارة بتحدد مين على خط سير كل مندوب من صفحة العملاء.')" />
          <div v-for="c in customers" :key="c.id" class="rep-row">
            <span class="grow stack" style="gap:2px">
              <strong class="sm">{{ c.name }}</strong>
              <span class="caption t-3 mono ltr">{{ c.phone || c.code }}</span>
              <span class="caption t-3">
                <template v-if="c.price_list_name">{{ c.price_list_name }} · </template>
                <template v-if="c.last_visit_at">{{ $t('آخر زيارة {0}', [fmtRel(c.last_visit_at)]) }}</template>
                <template v-else>{{ $t('لسه مازرتوش') }}</template>
              </span>
            </span>
            <span class="num" :class="Number(c.balance) > 0 ? 't-bad' : 't-3'">{{ fmtMoney(c.balance, currency) }}</span>
            <div class="row">
              <UiButton size="sm" variant="primary" icon="cart" @click="openOrder(c)">{{ $t('اطلب') }}</UiButton>
              <UiButton v-if="Number(c.balance) > 0 && canCollect" size="sm" icon="cash" @click="openCollect(c)">{{ $t('حصّلت') }}</UiButton>
              <UiButton size="sm" variant="ghost" icon="pin" :aria-label="$t('سجّل زيارة')" @click="openVisit(c)" />
            </div>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('آخر حركة') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!day.visits.length" icon="clock" :title="$t('مفيش زيارات لسه')" :text="$t('كل ما تكتب أوردر أو تحصّل فلوس هيتسجل هنا.')" />
          <div v-for="v in day.visits" :key="v.id" class="p-row">
            <span class="grow">
              <strong class="sm">{{ v.customer_name }}</strong>
              <UiBadge :tone="OUTCOME_TONE[v.outcome]">{{ OUTCOME[v.outcome] }}</UiBadge><br>
              <span class="caption t-3">{{ fmtRel(v.at) }}<template v-if="v.order_code"> · {{ v.order_code }}</template><template v-if="v.note"> · {{ v.note }}</template></span>
            </span>
            <span v-if="Number(v.amount) > 0" class="num">{{ fmtMoney(v.amount, currency) }}</span>
          </div>
        </div>
      </section>
    </template>

    <UiModal :open="orderOpen" :title="$t('أوردر لـ{0}', [target?.name || ''])" width="720px" @close="orderOpen = false">
      <div class="stack">
        <ItemPicker :exclude="lines.map((l) => l.variant_id)" @pick="addLine" />
        <UiEmpty v-if="!lines.length" icon="cart" :title="$t('السلة فاضية')" :text="$t('ابحث بالاسم أو امسح الباركود.')" />
        <div v-for="(l, i) in lines" :key="l.variant_id" class="rep-line">
          <span class="grow stack" style="gap:0">
            <strong class="sm">{{ l.name }}</strong>
            <span class="caption t-3">{{ quoteLine(l.variant_id) }}</span>
          </span>
          <UiInput v-model.number="l.qty" type="number" min="1" style="max-width:110px" @update:model-value="requote" />
          <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="lines.splice(i, 1); requote()" />
        </div>
        <div class="form-grid">
          <UiField :label="$t('الفرع')" required v-slot="x"><UiSelect :id="x.id" v-model="order.branch_id" :options="branchOptions" /></UiField>
          <UiField :label="$t('التسليم')" v-slot="x"><UiSelect :id="x.id" v-model="order.type" :options="typeOptions" /></UiField>
          <UiField :label="$t('الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="order.payment_method" :options="payOptions" /></UiField>
        </div>
        <UiField v-if="order.type === 'delivery'" :label="$t('العنوان')" required v-slot="x">
          <UiSelect :id="x.id" v-model="order.address_id" :options="addressOptions" />
        </UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="order.note" /></UiField>
        <div v-if="quote" class="stack sm-gap">
          <div v-if="quote.price_list" class="row between"><span class="t-2">{{ $t('قائمة الأسعار') }}</span><strong class="sm">{{ quote.price_list.name }}</strong></div>
          <div v-for="p in quote.promotions || []" :key="p.id" class="row between"><span class="t-2">{{ p.text }}</span><strong class="num t-ok">− {{ fmtMoney(p.amount, currency) }}</strong></div>
          <div v-if="quote.delivery_fee" class="row between"><span class="t-2">{{ $t('التوصيل') }}</span><strong class="num">{{ fmtMoney(quote.delivery_fee, currency) }}</strong></div>
          <div class="row between"><span class="t-2">{{ $t('الإجمالي') }}</span><strong class="num">{{ fmtMoney(quote.total, currency) }}</strong></div>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'order'" :disabled="!lines.length || !order.branch_id || (order.type === 'delivery' && !order.address_id)" @click="submitOrder">{{ $t('تأكيد الأوردر') }}</UiButton>
        <UiButton variant="ghost" @click="orderOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="collectOpen" :title="$t('تحصيل من {0}', [target?.name || ''])" @close="collectOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('المستحق عليه {0}.', [fmtMoney(target?.balance || 0, currency)]) }}</UiAlert>
        <div class="form-grid">
          <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="collect.amount" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="collect.method" :options="collectOptions" /></UiField>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="collect.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'collect'" :disabled="!(Number(collect.amount) > 0)" @click="submitCollect">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="collectOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="visitOpen" :title="$t('زيارة {0}', [target?.name || ''])" @close="visitOpen = false">
      <div class="stack">
        <UiField :label="$t('نتيجة الزيارة')" v-slot="x"><UiSelect :id="x.id" v-model="visit.outcome" :options="outcomeOptions" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="visit.note" :placeholder="$t('قال يعدّي تاني أسبوع')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'visit'" @click="submitVisit">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="visitOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiError, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiStat, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const OUTCOME: Record<string, string> = { visit: t('زيارة'), order: t('أوردر'), collection: t('تحصيل'), no_order: t('من غير أوردر') };
const OUTCOME_TONE: Record<string, any> = { visit: 'neutral', order: 'success', collection: 'info', no_order: 'warning' };

const loading = ref(true); const error = ref(false); const busy = ref(''); const q = ref('');
const day = ref<any>({ mine: { customers: 0, owed: 0 }, today: { visits: 0, orders: 0, ordered: 0, collected: 0 }, visits: [], orders: [] });
const customers = ref<any[]>([]); const branches = ref<any[]>([]); const addresses = ref<any[]>([]);
const target = ref<any>(null); const lines = ref<any[]>([]); const quote = ref<any>(null);
const orderOpen = ref(false); const collectOpen = ref(false); const visitOpen = ref(false);
const order = reactive<any>({ branch_id: '', type: 'delivery', address_id: '', payment_method: 'cash', note: '' });
const collect = reactive<any>({ amount: 0, method: 'cash', note: '' });
const visit = reactive<any>({ outcome: 'no_order', note: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canCollect = computed(() => can('customer.credit'));
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const addressOptions = computed(() => addresses.value.map((a: any) => ({ value: a.id, label: [a.label, a.street].filter(Boolean).join(' — ') })));
const typeOptions = computed(() => [{ value: 'delivery', label: t('توصيل') }, { value: 'pickup', label: t('يستلم من الفرع') }]);
const payOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'credit', label: t('على الحساب') }, { value: 'transfer', label: t('تحويل') }]);
const collectOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'transfer', label: t('تحويل') }, { value: 'wallet', label: t('محفظة') }]);
const outcomeOptions = computed(() => [{ value: 'no_order', label: OUTCOME.no_order }, { value: 'visit', label: OUTCOME.visit }]);

function quoteLine(variantId: string) {
  const l = (quote.value?.lines || []).find((x: any) => x.variant_id === variantId);
  if (!l) return '';
  const cut = Number(l.list_price) > Number(l.unit_price) ? t('بدل {0}', [fmtMoney(l.list_price, currency.value)]) : '';
  return `${fmtMoney(l.unit_price, currency.value)}${cut ? ` · ${cut}` : ''} → ${fmtMoney(l.total, currency.value)}`;
}
function addLine(item: any, qty = 1) {
  lines.value.push({ variant_id: item.variant_id, name: item.variant_name ? `${item.name} — ${item.variant_name}` : item.name, qty });
  requote();
}
let timer: any = null;
function requote() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!lines.value.length) { quote.value = null; return; }
    try {
      quote.value = await api.post('/api/v1/orders/price', {
        type: order.type, zone_id: null, branch_id: order.branch_id || null, customer_id: target.value?.id || null,
        lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) || 1 })),
      });
    } catch (e) { quote.value = null; toast.error(errText(e)); }
  }, 350);
}
async function openOrder(c: any) {
  target.value = c; lines.value = []; quote.value = null;
  Object.assign(order, { branch_id: branches.value[0]?.id || '', type: 'delivery', address_id: '', payment_method: 'cash', note: '' });
  orderOpen.value = true;
  try {
    const d = await api.get(`/api/v1/customers/${c.id}`);
    addresses.value = d.addresses || [];
    order.address_id = addresses.value.find((a: any) => a.is_default)?.id || addresses.value[0]?.id || '';
    if (!addresses.value.length) order.type = 'pickup';
  } catch { addresses.value = []; order.type = 'pickup'; }
}
async function submitOrder() {
  busy.value = 'order';
  try {
    const r = await api.post('/api/v1/rep/orders', {
      customer_id: target.value.id, branch_id: order.branch_id, type: order.type,
      address_id: order.type === 'delivery' ? order.address_id : null, zone_id: null,
      payment_method: order.payment_method, note: order.note.trim() || null,
      lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) || 1 })),
    });
    orderOpen.value = false; toast.success(t('الأوردر {0} اتسجل', [r.order.code])); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openCollect(c: any) {
  target.value = c; Object.assign(collect, { amount: Number(c.balance), method: 'cash', note: '' }); collectOpen.value = true;
}
async function submitCollect() {
  busy.value = 'collect';
  try {
    await api.post(`/api/v1/customers/${target.value.id}/payments`, { amount: Number(collect.amount), method: collect.method, note: collect.note.trim() || null });
    await api.post('/api/v1/rep/visits', { customer_id: target.value.id, outcome: 'collection', amount: Number(collect.amount), note: collect.note.trim() || null });
    collectOpen.value = false; toast.success(t('اتسجل')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openVisit(c: any) { target.value = c; Object.assign(visit, { outcome: 'no_order', note: '' }); visitOpen.value = true; }
async function submitVisit() {
  busy.value = 'visit';
  try {
    await api.post('/api/v1/rep/visits', { customer_id: target.value.id, outcome: visit.outcome, note: visit.note.trim() || null });
    visitOpen.value = false; toast.success(t('اتسجلت')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function loadCustomers() {
  try { customers.value = (await api.get('/api/v1/rep/customers' + query({ q: q.value, limit: 100 }))).items; }
  catch (e) { toast.error(errText(e)); }
}
async function load() {
  loading.value = true; error.value = false;
  try {
    const [d, br] = await Promise.all([api.get('/api/v1/rep/day'), api.get('/api/v1/branches')]);
    day.value = d; branches.value = br.branches || [];
    await loadCustomers();
  } catch { error.value = true; } finally { loading.value = false; }
}
load();
</script>
<style>
.rep-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--line)}
.rep-row:last-child{border-bottom:0}
.rep-line{display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}
.rep-line:last-child{border-bottom:0}
</style>
