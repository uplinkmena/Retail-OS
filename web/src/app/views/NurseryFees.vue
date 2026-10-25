<template>
  <div class="stack lg">
    <PageHeader :title="$t('المصروفات')" :description="$t('مطالبة شهرية لكل طفل، والتحصيل بيتم في الخزنة جوه الوردية — كل جنيه ليه فاتورة.')">
      <template #actions>
        <div class="fe-month" role="group" :aria-label="$t('الشهر')">
          <UiButton variant="ghost" icon="chevron" class="fe-prev" :aria-label="$t('الشهر اللي فات')" @click="shift(-1)" />
          <strong class="sm">{{ data?.period_text || '' }}</strong>
          <UiButton variant="ghost" icon="chevron" :aria-label="$t('الشهر الجاي')" @click="shift(1)" />
        </div>
        <UiButton v-if="can('nursery.fees')" variant="primary" icon="receipt" @click="openRun">{{ $t('إصدار مطالبات الشهر') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-4">
      <UiStat :label="$t('المطلوب الشهر ده')" :value="data ? fmtMoney(data.summary.issued, currency) : undefined" :hint="data ? $t('{0} مطالبة', [data.summary.bills]) : ''" icon="receipt" :loading="!data" />
      <UiStat :label="$t('اتحصّل')" :value="data ? fmtMoney(data.summary.collected, currency) : undefined" :hint="data ? $t('{0}% من المطلوب', [pct(data.summary.collected, data.summary.issued)]) : ''" icon="cash" tone="success" :loading="!data" />
      <UiStat :label="$t('باقي الشهر')" :value="data ? fmtMoney(data.summary.outstanding_month, currency) : undefined" icon="wallet" :loading="!data" />
      <UiStat :label="$t('متأخر')" :value="data ? fmtMoney(data.summary.overdue, currency) : undefined" :hint="data ? $t('{0} مطالبة عدّى ميعادها', [data.summary.overdue_bills]) : ''" icon="alert" :tone="data?.summary.overdue > 0 ? 'danger' : 'neutral'" :loading="!data" />
    </div>

    <div class="row between wrap" style="gap:12px">
      <UiTabs v-model="status" :tabs="tabs" />
      <UiInput v-model="q" icon="search" :placeholder="$t('طفل أو ولي أمر أو رقم')" style="width:240px" :aria-label="$t('بحث')" />
    </div>

    <UiTable :columns="cols" :rows="data?.items || []" :loading="!data" clickable @row-click="openBill" :empty-title="$t('مفيش مطالبات هنا')" :empty-text="status === 'all' ? $t('اضغط «إصدار مطالبات الشهر» عشان تطلع مطالبة لكل طفل.') : ''">
      <template #cell-child="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.child }}</strong><span class="caption t-3 mono ltr">{{ row.code }}</span></span></template>
      <template #cell-payer="{ row }"><span class="stack" style="gap:0"><span class="sm">{{ row.payer || $t('مفيش ولي أمر بيدفع') }}</span><span v-if="row.payer_phone" class="caption t-3 mono ltr">{{ row.payer_phone }}</span></span></template>
      <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, currency) }}</span></template>
      <template #cell-left="{ row }"><span class="num" :class="row.left > 0 && row.status !== 'void' ? (row.overdue ? 't-bad' : '') : 't-3'">{{ row.status === 'void' ? '—' : fmtMoney(row.left, currency) }}</span></template>
      <template #cell-due_on="{ row }"><span class="sm" :class="row.overdue ? 't-bad' : ''">{{ dayText(row.due_on) }}</span></template>
      <template #cell-status="{ row }"><UiBadge :tone="row.overdue ? 'danger' : BILL_TONE[row.status]" dot>{{ row.overdue ? $t('متأخرة') : BILL_STATUS()[row.status] }}</UiBadge></template>
      <template #actions="{ row }"><UiButton v-if="(row.status === 'open' || row.status === 'partial') && can('pos.sell')" size="sm" variant="primary" icon="cash" @click="openPay(row)">{{ $t('تحصيل') }}</UiButton></template>
    </UiTable>

    <!-- issue the month -->
    <UiModal :open="runOpen" :title="$t('مطالبات {0}', [preview?.period_text || ''])" size="sm" @close="runOpen = false">
      <UiSkeleton v-if="!preview" :lines="4" />
      <div v-else class="stack">
        <UiEmpty v-if="!preview.count" icon="check" :title="$t('كل الأطفال طلعتلهم مطالبة الشهر ده')" />
        <template v-else>
          <dl class="kv">
            <dt>{{ $t('عدد المطالبات') }}</dt><dd class="num">{{ preview.count }}</dd>
            <dt>{{ $t('الإجمالي') }}</dt><dd class="num">{{ fmtMoney(preview.total, currency) }}</dd>
            <dt>{{ $t('منها خصومات') }}</dt><dd class="num">{{ fmtMoney(preview.discount, currency) }}</dd>
          </dl>
          <UiAlert v-if="preview.no_payer" tone="warning">{{ $t('{0} طفل مالوش ولي أمر بيدفع — المطالبة هتطلع بس مش هتتبعت لحد. حدده من قائمة الاستلام.', [preview.no_payer]) }}</UiAlert>
          <UiSwitch v-model="sendNow" :label="$t('ابعت كل مطالبة لولي الأمر على واتساب')" />
        </template>
      </div>
      <template #footer>
        <UiButton v-if="preview?.count" variant="primary" icon="check" :loading="busy === 'run'" @click="run">{{ $t('إصدار {0} مطالبة', [preview.count]) }}</UiButton>
        <UiButton variant="ghost" @click="runOpen = false">{{ $t('إغلاق') }}</UiButton>
      </template>
    </UiModal>

    <!-- one bill -->
    <UiDrawer :open="!!bill" :title="bill ? $t('مطالبة {0}', [bill.bill.code]) : ''" :subtitle="bill ? `${bill.bill.child} · ${bill.bill.period_text}` : ''" width="480px" @close="bill = null">
      <div v-if="bill" class="stack">
        <div class="row between"><UiBadge :tone="BILL_TONE[bill.bill.status]" dot>{{ BILL_STATUS()[bill.bill.status] }}</UiBadge><span class="caption t-3">{{ $t('آخر ميعاد {0}', [dayText(bill.bill.due_on)]) }}</span></div>
        <div class="panel"><div class="panel-body flush">
          <div v-for="(l, i) in bill.bill.lines" :key="i" class="nf-row"><span class="grow sm">{{ l.name }}</span><span class="num sm">{{ fmtMoney(l.amount, currency) }}</span><span v-if="l.discount > 0" class="num caption t-ok">− {{ fmtMoney(l.discount, currency) }}</span></div>
          <div class="nf-row"><strong class="grow">{{ $t('الإجمالي') }}</strong><strong class="num">{{ fmtMoney(bill.bill.total, currency) }}</strong></div>
          <div class="nf-row"><span class="grow sm t-2">{{ $t('اتدفع') }}</span><span class="num sm">{{ fmtMoney(bill.bill.paid, currency) }}</span></div>
          <div class="nf-row"><strong class="grow">{{ $t('الباقي') }}</strong><strong class="num" :class="bill.bill.total - bill.bill.paid > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(bill.bill.total - bill.bill.paid, currency) }}</strong></div>
        </div></div>
        <section v-if="bill.payments.length" class="stack sm-gap"><h3 class="nc-h">{{ $t('المدفوعات') }}</h3>
          <div v-for="(p, i) in bill.payments" :key="i" class="row between sm"><span>{{ stamp(p.at) }} · {{ p.by_label }}</span><span class="row" style="gap:8px"><span class="num">{{ fmtMoney(p.amount, currency) }}</span><router-link v-if="p.sale_id" :to="`/receipt/${p.sale_id}`" target="_blank" class="caption mono ltr">{{ p.sale_code }}</router-link></span></div>
        </section>
        <div class="row" style="gap:8px">
          <UiButton v-if="(bill.bill.status === 'open' || bill.bill.status === 'partial') && can('pos.sell')" variant="primary" icon="cash" @click="openPay(bill.bill)">{{ $t('تحصيل') }}</UiButton>
          <UiButton variant="ghost" icon="user" :to="`/children/${bill.bill.child_id}?tab=fees`">{{ $t('ملف الطفل') }}</UiButton>
          <UiButton v-if="bill.bill.status === 'open' && bill.bill.paid === 0 && can('nursery.fees')" variant="ghost" icon="trash" @click="voidBill">{{ $t('إلغاء المطالبة') }}</UiButton>
        </div>
      </div>
    </UiDrawer>

    <!-- collect -->
    <UiModal :open="!!paying" :title="paying ? $t('تحصيل من {0}', [paying.payer || paying.child]) : ''" size="sm" @close="paying = null">
      <div v-if="paying" class="stack">
        <div class="row between"><span class="sm t-2">{{ paying.child }} · <span class="mono ltr">{{ paying.code }}</span></span><strong class="num">{{ $t('باقي {0}', [fmtMoney(left, currency)]) }}</strong></div>
        <UiField :label="$t('المبلغ')" :hint="$t('ممكن تدفع جزء، والباقي يفضل على المطالبة')" v-slot="x"><UiInput :id="x.id" v-model="pay.amount" type="number" dir="ltr" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="[{ value: 'cash', label: $t('كاش') }, { value: 'card', label: $t('فيزا') }, { value: 'wallet', label: $t('محفظة') }, { value: 'transfer', label: $t('تحويل / إنستاباي') }]" /></UiField>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiField v-if="pay.method !== 'cash'" :label="$t('رقم العملية (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="pay.reference" dir="ltr" /></UiField>
        <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة — ضيف نقطة بيع من الفروع والمخازن.') }}</UiAlert>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!(Number(pay.amount) > 0) || Number(pay.amount) > left + 0.001 || !pay.register_id" :loading="busy === 'pay'" @click="doPay">{{ $t('حصّل {0}', [fmtMoney(Number(pay.amount) || 0, currency)]) }}</UiButton>
        <UiButton variant="ghost" @click="paying = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiStat, UiSwitch, UiTable, UiTabs, fmtMoney, pct, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { BILL_STATUS, BILL_TONE, stampIn, dayText } from '../nursery';
import '../nursery.css';

/** The month's money: issue every child's bill in one step, collect at the till, see who is late. */
const route = useRoute();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const stamp = (s: any) => stampIn(s, tz.value);
const period = ref(storeDay(tz.value).slice(0, 7)); const status = ref('all'); const q = ref('');
const data = ref<any>(null); const busy = ref('');
const tabs = computed(() => [{ key: 'all', label: t('كل مطالبات الشهر') }, { key: 'unpaid', label: t('مش مدفوعة (كل الشهور)') }, { key: 'overdue', label: t('متأخرة') }, { key: 'paid', label: t('مدفوعة') }]);
const cols = computed(() => [
  { key: 'child', label: t('الطفل') }, { key: 'payer', label: t('ولي الأمر') }, { key: 'total', label: t('الإجمالي'), num: true, width: '130px' },
  { key: 'left', label: t('الباقي'), num: true, width: '130px' }, { key: 'due_on', label: t('آخر ميعاد'), width: '130px' }, { key: 'status', label: t('الحالة'), width: '130px' },
]);
function shift(n: number) { const [y, m] = period.value.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 15)); period.value = d.toISOString().slice(0, 7); }

let seq = 0; let timer: any = null;
async function load() {
  const my = ++seq;
  try { const r = await api.get(`/api/v1/nursery/bills${qs({ period: period.value, status: status.value, q: q.value.trim() || undefined })}`); if (my === seq) data.value = r; }
  catch (e) { toast.error(errText(e)); }
}
watch([period, status], () => { data.value = null; load(); });
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });

// issue
const runOpen = ref(false); const preview = ref<any>(null); const sendNow = ref(true);
async function openRun() { runOpen.value = true; preview.value = null; try { preview.value = await api.get(`/api/v1/nursery/bills-preview?period=${period.value}`); } catch (e) { toast.error(errText(e)); runOpen.value = false; } }
async function run() {
  busy.value = 'run';
  try { const r = await api.post('/api/v1/nursery/bills/run', { period: period.value, send: sendNow.value }); runOpen.value = false; toast.success(t('طلعت {0} مطالبة بإجمالي {1}', [r.created, fmtMoney(r.total, currency.value)])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// a bill
const bill = ref<any>(null);
async function openBill(row: any) { try { bill.value = await api.get(`/api/v1/nursery/bills/${row.id}`); } catch (e) { toast.error(errText(e)); } }
async function voidBill() {
  const reason = await prompt({ title: t('إلغاء المطالبة {0}؟', [bill.value.bill.code]), label: t('السبب'), confirmLabel: t('إلغاء المطالبة'), danger: true });
  if (!reason?.trim()) return;
  try { await api.post(`/api/v1/nursery/bills/${bill.value.bill.id}/void`, { reason }); toast.success(t('اتلغت')); bill.value = null; await load(); } catch (e) { toast.error(errText(e)); }
}

// collect
const paying = ref<any>(null); const registers = ref<any[]>([]);
const pay = reactive({ amount: '', method: 'cash', register_id: '', reference: '' });
const left = computed(() => (paying.value ? Math.round((paying.value.total - paying.value.paid) * 100) / 100 : 0));
async function openPay(row: any) {
  try {
    if (!registers.value.length) registers.value = (await api.get('/api/v1/pos/boot')).registers;
    Object.assign(pay, { amount: String(Math.round((row.total - row.paid) * 100) / 100), method: 'cash', register_id: registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || '', reference: '' });
    paying.value = { ...row, payer: row.payer };
  } catch (e) { toast.error(errText(e)); }
}
async function doPay() {
  busy.value = 'pay';
  try {
    const r = await api.post(`/api/v1/nursery/bills/${paying.value.id}/pay`, { register_id: pay.register_id, amount: Number(pay.amount), payments: [{ method: pay.method, amount: Number(pay.amount), reference: pay.reference || null }] });
    toast.success(r.bill.status === 'paid' ? t('اتحصّلت بالكامل — فاتورة {0}', [r.sale.code]) : t('اتحصّل جزء — فاتورة {0}', [r.sale.code]));
    paying.value = null; if (bill.value) await openBill({ id: bill.value.bill.id }); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

onMounted(async () => { await load(); if (route.query.bill) await openBill({ id: String(route.query.bill) }); });
</script>
<style>
.fe-month{display:flex;align-items:center;gap:4px;padding:2px;border:1px solid var(--line);border-radius:var(--r-2)}
.fe-month strong{min-width:110px;text-align:center}
[dir=rtl] .fe-month .fe-prev svg{transform:none} [dir=rtl] .fe-month .ui-btn:not(.fe-prev) svg{transform:scaleX(-1)}
[dir=ltr] .fe-month .fe-prev svg{transform:scaleX(-1)}
</style>
