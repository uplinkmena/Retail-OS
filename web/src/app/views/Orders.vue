<template>
  <div class="stack lg">
    <PageHeader :title="$t('الطلبات')" :description="$t('كل طلب من التطبيق أو بالتليفون في مكان واحد: تأكيد، تجهيز، مندوب، وتسليم. أول ما يتسلّم بيتحول لفاتورة زي أي بيعة على الكاشير.')">
      <template #actions>
        <UiButton v-if="can('order.manage')" to="/orders/new" variant="primary" icon="plus">{{ $t('طلب بالتليفون') }}</UiButton>
        <UiButton v-if="can('settings.manage')" to="/delivery" variant="outline" icon="truck">{{ $t('مناطق التوصيل') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-4">
      <UiStat v-for="s in boardStats" :key="s.key" :label="s.label" :value="fmtNum(counts[s.key] || 0)" :tone="s.tone" :muted="!counts[s.key]" />
    </div>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('رقم الطلب، اسم، أو موبايل')" style="max-width:260px" @enter="apply" />
        <UiSelect v-model="f.type" :options="typeOptions" style="max-width:160px" />
        <UiSelect v-if="drivers.length" v-model="f.driver_id" :options="driverOptions" style="max-width:200px" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => (openId = r.id)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ CHANNELS[row.channel] || row.channel }} · {{ fmtRel(row.created_at) }}</span>
            </span>
          </template>
          <template #cell-customer_label="{ row }">
            <span class="stack" style="gap:0;min-width:0">
              <strong class="sm truncate">{{ row.customer_label }}</strong>
              <span class="caption t-3 mono ltr">{{ row.phone }}</span>
            </span>
          </template>
          <template #cell-type="{ row }">
            <span class="stack" style="gap:2px">
              <UiBadge :tone="row.type === 'delivery' ? 'info' : 'neutral'">{{ row.type === 'delivery' ? $t('توصيل') : $t('استلام') }}</UiBadge>
              <span class="caption t-3">{{ row.type === 'delivery' ? (row.zone_name || '—') : (row.pickup_code ? $t('كود {0}', [row.pickup_code]) : row.branch_name) }}</span>
            </span>
          </template>
          <template #cell-total="{ row }">
            <span class="stack" style="gap:0">
              <span class="num">{{ fmtMoney(row.total, currency) }}</span>
              <span class="caption t-3">{{ $t('{0} صنف', [row.lines_count]) }}</span>
            </span>
          </template>
          <template #cell-promised_at="{ row }">
            <span v-if="!row.promised_at" class="t-3">—</span>
            <span v-else class="stack" style="gap:0">
              <span class="sm" :class="{ 't-bad': late(row) }">{{ fmtTime(row.promised_at) }}</span>
              <span v-if="row.arrived_at" class="caption t-ok">{{ $t('العميل وصل') }}</span>
              <span v-else-if="row.driver_name" class="caption t-3">{{ row.driver_name }}</span>
            </span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status] || 'neutral'" dot>{{ STATUS[row.status] || row.status }}</UiBadge></template>
          <template #empty><UiEmpty icon="cart" :title="$t('مفيش طلبات')" :text="$t('لما عميل يطلب من التطبيق، أو تسجّل طلب بالتليفون، هيظهر هنا.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} طلب', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!openId" :title="o ? o.code : $t('الطلب')" :subtitle="o ? `${o.customer_label} · ${o.phone}` : ''" width="720px" @close="openId = null">
      <UiSkeleton v-if="dLoading" :lines="10" />
      <div v-else-if="o" class="stack lg">
        <div class="row">
          <UiBadge :tone="TONE[o.status] || 'neutral'" dot>{{ STATUS[o.status] || o.status }}</UiBadge>
          <UiBadge :tone="o.type === 'delivery' ? 'info' : 'neutral'">{{ o.type === 'delivery' ? $t('توصيل') : $t('استلام من الفرع') }}</UiBadge>
          <span class="caption t-3">{{ fmtDate(o.created_at, true) }}</span>
          <div class="grow"></div>
          <UiButton v-if="o.sale_id && can('pos.reprint')" size="sm" variant="ghost" icon="receipt" @click="openReceipt">{{ o.sale_code }}</UiButton>
        </div>

        <UiAlert v-if="o.arrived_at && o.status !== 'completed'" tone="success" :title="$t('العميل واقف بره')">
          {{ $t('ضغط «أنا وصلت» {0}', [fmtRel(o.arrived_at)]) }}<template v-if="o.pickup_code"> · {{ $t('كود الاستلام {0}', [o.pickup_code]) }}</template>
        </UiAlert>
        <UiAlert v-if="o.channel === 'mall' && o.status !== 'completed' && o.status !== 'cancelled'" tone="info" :title="$t('طلب مول')">
          {{ $t('جهّزه وخلّيه «جاهز»، ومندوب المول هييجي ياخده ويوري كود الاستلام. الطلب بيتقفل لوحده لما يوصل للعميل، وفلوسه بتتسجل على حساب المول.') }}<template v-if="o.pickup_code"> · {{ $t('كود الاستلام {0}', [o.pickup_code]) }}</template>
        </UiAlert>
        <UiAlert v-if="o.status === 'cancelled'" tone="danger" :title="$t('الطلب اتلغى')">{{ o.cancel_reason || '—' }}</UiAlert>

        <section v-if="o.type === 'delivery'" class="panel">
          <div class="panel-head"><h2>{{ $t('العنوان') }}</h2><span class="caption t-3">{{ o.zone_name || '—' }}</span></div>
          <div class="panel-body stack sm">
            <p class="sm">{{ addressText(o.address) }}</p>
            <span v-if="o.address?.phone" class="caption t-3 mono ltr">{{ o.address.phone }}</span>
            <a v-if="o.address?.location" class="caption t-brand" :href="mapLink(o.address.location)" target="_blank" rel="noopener">{{ $t('افتح على الخريطة') }}</a>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الطلب') }}</h2><span class="caption t-3">{{ $t('{0} صنف', [d.lines.length]) }}</span></div>
          <div class="panel-body flush">
            <div v-for="l in d.lines" :key="l.id" class="p-row">
              <span class="grow"><strong class="sm">{{ l.name }}</strong><span v-if="l.note" class="caption t-3"> — {{ l.note }}</span></span>
              <span class="caption t-3 num">{{ fmtNum(l.qty, 3) }} × {{ fmtDec(l.unit_price) }}</span>
              <span class="num">{{ fmtDec(l.total) }}</span>
            </div>
          </div>
          <div class="panel-body">
            <dl class="kv">
              <dt>{{ $t('البضاعة') }}</dt><dd class="num">{{ fmtMoney(goods, currency) }}</dd>
              <template v-if="Number(o.delivery_fee) > 0"><dt>{{ $t('التوصيل') }}</dt><dd class="num">{{ fmtMoney(o.delivery_fee, currency) }}</dd></template>
              <dt>{{ $t('الإجمالي') }}</dt><dd class="num"><strong>{{ fmtMoney(o.total, currency) }}</strong></dd>
              <template v-if="o.note"><dt>{{ $t('ملاحظة العميل') }}</dt><dd>{{ o.note }}</dd></template>
            </dl>
          </div>
        </section>

        <section v-if="can('order.manage')" class="panel">
          <div class="panel-head"><h2>{{ $t('ملاحظة داخلية') }}</h2></div>
          <div class="panel-body stack sm">
            <UiTextarea v-model="staffNote" :rows="2" :placeholder="$t('اللي بينكم في المحل — العميل مش بيشوفه.')" />
            <UiButton class="self-start" size="sm" :loading="busy === 'note'" @click="saveNote">{{ $t('حفظ الملاحظة') }}</UiButton>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الخط الزمني') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="(e, i) in d.events" :key="i" class="p-row">
              <span class="grow">
                <strong class="sm">{{ STATUS[e.status] || e.status }}</strong>
                <span v-if="e.note" class="caption t-3"> — {{ e.note }}</span><br>
                <span class="caption t-3">{{ ACTORS[e.actor_type] || e.actor_type }}: {{ e.actor_label }} · {{ fmtDate(e.at, true) }}</span>
              </span>
            </div>
          </div>
        </section>
      </div>

      <template v-if="o && can('order.manage') && o.status !== 'completed' && o.status !== 'cancelled'" #footer>
        <UiButton v-for="a in actions" :key="a.to" :variant="a.variant" :icon="a.icon" :loading="busy === a.to" @click="a.run">{{ a.label }}</UiButton>
        <div class="grow"></div>
        <UiButton v-if="can('order.cancel')" variant="ghost" icon="close" @click="cancelOpen = true">{{ $t('إلغاء الطلب') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="assignOpen" :title="$t('حدّد المندوب')" size="sm" @close="assignOpen = false">
      <div class="stack">
        <UiEmpty v-if="!drivers.length" icon="truck" :title="$t('مفيش مناديب')" :text="$t('أي موظف معاه صلاحية «تنفيذ التوصيل» بيظهر هنا.')" />
        <button v-for="dr in drivers" :key="dr.id" type="button" class="o-pick" @click="assign(dr.id)">
          <strong class="sm">{{ dr.name }}</strong>
          <span class="caption t-3">{{ $t('في الطريق {0}', [dr.on_road]) }} · {{ $t('معاه {0}', [fmtMoney(dr.cash, currency)]) }}</span>
        </button>
      </div>
      <template #footer><UiButton variant="ghost" @click="assignOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>

    <UiModal :open="payOpen" :title="$t('تسليم الطلب')" size="sm" @close="payOpen = false">
      <div v-if="o" class="stack">
        <p class="sm t-2">{{ $t('المطلوب {0}', [fmtMoney(o.total, currency)]) }}</p>
        <UiField v-if="o.type === 'pickup' && o.pickup_code" :label="$t('كود الاستلام')" :hint="$t('العميل بيقوله لك، وإنت بتكتبه.')" v-slot="x">
          <UiInput :id="x.id" v-model="pay.pickup_code" mono inputmode="numeric" placeholder="0000" />
        </UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="methodOptions" /></UiField>
        <UiField :label="$t('المبلغ المستلم')" v-slot="x"><UiInput :id="x.id" v-model.number="pay.amount" type="number" min="0" inputmode="decimal" /></UiField>
        <UiField v-if="registers.length" :label="$t('نقطة البيع')" :hint="$t('لو اتسلّم على الكاشير، الفلوس بتدخل درجه.')" v-slot="x">
          <UiSelect :id="x.id" v-model="pay.register_id" :options="registerOptions" />
        </UiField>
        <UiAlert v-if="change > 0" tone="info">{{ $t('الباقي للعميل {0}', [fmtMoney(change, currency)]) }}</UiAlert>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'complete'" :disabled="!payValid" @click="complete">{{ $t('تم التسليم') }}</UiButton>
        <UiButton variant="ghost" @click="payOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="cancelOpen" :title="$t('إلغاء الطلب')" size="sm" @close="cancelOpen = false">
      <UiField :label="$t('السبب')" required :hint="$t('بيتبعت للعميل على واتساب، فاكتبه بوضوح.')" v-slot="x">
        <UiInput :id="x.id" v-model="cancelReason" :placeholder="$t('مثال: الصنف خلص من الفرع')" />
      </UiField>
      <template #footer>
        <UiButton variant="danger" :loading="busy === 'cancel'" :disabled="cancelReason.trim().length < 3" @click="cancel">{{ $t('الغي الطلب') }}</UiButton>
        <UiButton variant="ghost" @click="cancelOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { useRoute } from 'vue-router';
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiSkeleton, UiStat, UiTable, UiTabs, UiTextarea, confirm, fmtDate, fmtDec, fmtMoney, fmtNum, fmtRel, fmtTime, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const STATUS: Record<string, string> = {
  placed: t('طلب جديد'), confirmed: t('اتأكد'), preparing: t('بيتجهز'), ready: t('جاهز'),
  out_for_delivery: t('في الطريق'), completed: t('اتسلّم'), cancelled: t('اتلغى'),
};
const TONE: Record<string, any> = { placed: 'warning', confirmed: 'info', preparing: 'info', ready: 'primary', out_for_delivery: 'accent', completed: 'success', cancelled: 'neutral' };
const CHANNELS: Record<string, string> = { online: t('من التطبيق'), phone: t('بالتليفون'), chat: t('من الشات'), pos: t('من الكاشير'), rep: t('من المندوب'), kiosk: t('من الكشك'), mall: t('من المول') };
const ACTORS: Record<string, string> = { customer: t('العميل'), user: t('موظف'), system: t('النظام') };

const f = useQueryState({ status: 'open', type: '', q: '', driver_id: '' });
const items = ref<any[]>([]); const total = ref(0); const counts = ref<any>({}); const loading = ref(true);
const limit = 50; const offset = ref(0);
// a link from another screen (the special orders board) opens its order straight away
const openId = ref<string | null>(typeof useRoute().query.open === 'string' ? String(useRoute().query.open) : null);
const d = ref<any>(null); const dLoading = ref(false); const busy = ref('');
const drivers = ref<any[]>([]); const registers = ref<any[]>([]);
const assignOpen = ref(false); const payOpen = ref(false); const cancelOpen = ref(false);
const cancelReason = ref(''); const staffNote = ref('');
const pay = reactive<{ method: string; amount: any; register_id: string; pickup_code: string }>({ method: 'cash', amount: '', register_id: '', pickup_code: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const o = computed(() => d.value?.order || null);
const goods = computed(() => (o.value ? Number(o.value.total) - Number(o.value.delivery_fee || 0) : 0));
const change = computed(() => Math.max(0, Number(pay.amount || 0) - Number(o.value?.total || 0)));
const payValid = computed(() => Number(pay.amount) + 0.004 >= Number(o.value?.total || 0));
const late = (r: any) => r.status !== 'completed' && r.status !== 'cancelled' && new Date(r.promised_at).getTime() < Date.now();

const statusTabs = computed(() => [
  { key: 'open', label: t('الشغّالة'), count: Object.values(counts.value).reduce((n: number, x: any) => n + Number(x), 0) as number },
  { key: 'placed', label: STATUS.placed, count: counts.value.placed },
  { key: 'ready', label: STATUS.ready, count: counts.value.ready },
  { key: 'out_for_delivery', label: STATUS.out_for_delivery, count: counts.value.out_for_delivery },
  { key: 'completed', label: STATUS.completed },
  { key: 'cancelled', label: STATUS.cancelled },
]);
const boardStats = computed(() => [
  { key: 'placed', label: t('مستنية تأكيد'), tone: 'warning' as const },
  { key: 'preparing', label: t('بتتجهز'), tone: 'info' as const },
  { key: 'ready', label: t('جاهزة'), tone: 'primary' as const },
  { key: 'out_for_delivery', label: t('في الطريق'), tone: 'success' as const },
]);
const typeOptions = computed(() => [{ value: '', label: t('توصيل واستلام') }, { value: 'delivery', label: t('توصيل') }, { value: 'pickup', label: t('استلام') }]);
const driverOptions = computed(() => [{ value: '', label: t('كل المناديب') }, ...drivers.value.map((x) => ({ value: x.id, label: x.name }))]);
const methodOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل') }]);
const registerOptions = computed(() => [{ value: '', label: t('من غير نقطة بيع') }, ...registers.value.map((r) => ({ value: r.id, label: r.name }))]);
const columns = computed(() => [
  { key: 'code', label: t('الطلب'), width: '160px' },
  { key: 'customer_label', label: t('العميل') },
  { key: 'type', label: t('النوع'), width: '140px' },
  { key: 'total', label: t('الإجمالي'), num: true, align: 'end' as const, width: '130px' },
  { key: 'promised_at', label: t('الميعاد'), width: '120px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
]);

/** What this order can do next, named the way the counter would say it. */
const actions = computed(() => {
  if (!o.value) return [] as any[];
  const s = o.value.status;
  const go = (to: string) => () => move(to);
  const list: any[] = [];
  if (s === 'placed') list.push({ to: 'confirmed', label: t('أكّد الطلب'), icon: 'check', variant: 'primary', run: go('confirmed') });
  if (s === 'confirmed') list.push({ to: 'preparing', label: t('ابدأ التجهيز'), icon: 'box', variant: 'primary', run: go('preparing') });
  if (s === 'confirmed' || s === 'preparing') list.push({ to: 'ready', label: t('جاهز'), icon: 'check', variant: s === 'preparing' ? 'primary' : 'secondary', run: go('ready') });
  if (o.value.type === 'delivery' && ['confirmed', 'preparing', 'ready'].includes(s) && can('delivery.assign')) {
    list.push({ to: 'assign', label: o.value.driver_id ? t('غيّر المندوب') : t('حدّد مندوب'), icon: 'truck', variant: 'secondary', run: () => (assignOpen.value = true) });
  }
  if (s === 'ready' && o.value.type === 'delivery') list.push({ to: 'out_for_delivery', label: t('خرج مع المندوب'), icon: 'truck', variant: 'primary', run: go('out_for_delivery') });
  // a mall's order is handed to the mall's courier and closes itself when the courier delivers it
  if ((s === 'ready' || s === 'out_for_delivery') && o.value.channel !== 'mall') list.push({ to: 'complete', label: t('تسليم'), icon: 'cash', variant: 'primary', run: openPay });
  return list;
});

function addressText(a: any) {
  if (!a) return '—';
  return [a.street, a.building ? t('عمارة {0}', [a.building]) : null, a.floor ? t('الدور {0}', [a.floor]) : null, a.flat ? t('شقة {0}', [a.flat]) : null, a.landmark].filter(Boolean).join('، ');
}
const mapLink = (l: any) => `https://www.google.com/maps?q=${l.lat},${l.lng}`;

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/orders' + query({ status: f.value.status, type: f.value.type, q: f.value.q, driver_id: f.value.driver_id, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; counts.value = r.counts;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
async function loadDetail() {
  if (!openId.value) { d.value = null; return; }
  dLoading.value = true;
  try { d.value = await api.get(`/api/v1/orders/${openId.value}`); staffNote.value = d.value.order.staff_note || ''; }
  catch (e) { toast.error(errText(e)); openId.value = null; } finally { dLoading.value = false; }
}
async function move(status: string) {
  busy.value = status;
  try { await api.post(`/api/v1/orders/${openId.value}/status`, { status }); toast.success(STATUS[status]); await Promise.all([loadDetail(), reload()]); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function assign(driverId: string) {
  busy.value = 'assign';
  try { await api.post(`/api/v1/orders/${openId.value}/assign`, { driver_id: driverId }); assignOpen.value = false; toast.success(t('اتحدد المندوب')); await Promise.all([loadDetail(), reload(), loadMeta()]); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openPay() {
  pay.method = 'cash'; pay.amount = Number(o.value.total); pay.pickup_code = ''; pay.register_id = registers.value[0]?.id || '';
  payOpen.value = true;
}
async function complete() {
  busy.value = 'complete';
  try {
    const r = await api.post(`/api/v1/orders/${openId.value}/complete`, {
      payments: [{ method: pay.method, amount: Number(pay.amount) }],
      register_id: pay.register_id || null,
      pickup_code: pay.pickup_code.trim() || null,
    });
    payOpen.value = false;
    toast.success(t('اتسلّم — فاتورة {0}', [r.sale.code]));
    await Promise.all([loadDetail(), reload()]);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel() {
  busy.value = 'cancel';
  try { await api.post(`/api/v1/orders/${openId.value}/cancel`, { reason: cancelReason.value.trim() }); cancelOpen.value = false; cancelReason.value = ''; toast.success(t('اتلغى')); await Promise.all([loadDetail(), reload()]); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveNote() {
  busy.value = 'note';
  try { await api.put(`/api/v1/orders/${openId.value}/note`, { staff_note: staffNote.value.trim() || null }); toast.success(t('اتحفظت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openReceipt() { window.open(`/receipt/${o.value.sale_id}`, '_blank'); }
async function loadMeta() {
  try { const r = await api.get('/api/v1/orders/meta'); drivers.value = r.drivers; } catch { /* the board still works without it */ }
  try { registers.value = (await api.get('/api/v1/registers')).items || []; } catch { registers.value = []; }
}
watch(openId, loadDetail);
if (openId.value) loadDetail();
watch(() => [f.value.status, f.value.type, f.value.driver_id], () => { offset.value = 0; reload(); });
reload(); loadMeta();
</script>
<style>
.o-pick{display:flex;flex-direction:column;gap:2px;align-items:flex-start;width:100%;padding:12px 14px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);text-align:start;color:var(--ink)}
.o-pick:hover{border-color:var(--brand);background:var(--tile-2)}
</style>
