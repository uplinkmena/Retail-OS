<template>
  <div class="stack lg">
    <PageHeader :title="$t('الفواتير')" :description="$t('كل فاتورة طلعت من الكاشير: اتباع فيها إيه، واتدفع كام وبأي طريقة، ومين اللي باعها. المرتجع والملغي بيفضلوا هنا بنفس الرقم.')">
      <template #actions>
        <UiButton v-if="can('report.export')" icon="download" @click="exportCsv">{{ $t('تصدير Excel') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-3">
      <UiStat :label="$t('عدد الفواتير')" :value="fmtNum(total)" :loading="loading" />
      <UiStat :label="$t('إجمالي المبيعات')" :value="fmtMoney(totals.total, currency)" :loading="loading" />
      <UiStat v-if="showProfit" :label="$t('مجمل الربح')" :value="fmtMoney(totals.profit, currency)" :loading="loading" :hint="$t('بعد تكلفة البضاعة والضريبة')" />
    </div>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('رقم الفاتورة أو اسم العميل')" @enter="reload" />
        </div>
        <div class="hstack">
          <UiInput v-model="f.from" type="date" :aria-label="$t('من تاريخ')" />
          <UiInput v-model="f.to" type="date" :aria-label="$t('إلى تاريخ')" />
        </div>
      </div>
      <UiTabs v-model="f.view" :tabs="viewTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => (openId = r.id)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ fmtRel(row.completed_at || row.created_at) }}<template v-if="row.customer_label"> · {{ row.customer_label }}</template></span>
            </span>
          </template>
          <template #cell-register_name="{ row }">
            <span class="stack" style="gap:0">
              <span class="sm">{{ row.register_name || '—' }}<template v-if="row.sold_by_name"> · {{ row.sold_by_name }}</template></span>
              <span v-if="row.branch_name" class="caption t-3">{{ row.branch_name }}</span>
            </span>
          </template>
          <template #cell-lines_count="{ row }"><span class="num">{{ fmtNum(row.lines_count) }}</span></template>
          <template #cell-methods="{ row }">
            <span v-if="!row.methods" class="t-3">—</span>
            <span v-else class="row" style="gap:4px"><UiBadge v-for="m in methodsOf(row.methods)" :key="m">{{ PAY[m] || m }}</UiBadge></span>
          </template>
          <template #cell-total="{ row }">
            <span class="hstack" style="justify-content:flex-end">
              <UiBadge v-if="row.kind === 'return'" tone="warning">{{ $t('مرتجع') }}</UiBadge>
              <span class="num pm" :class="{ 't-bad': row.kind === 'return' }">{{ row.kind === 'return' ? neg(row.total) : fmtMoney(row.total, currency) }}</span>
            </span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="DOC_TONE[row.status]">{{ DOC_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #empty><UiEmpty icon="receipt" :title="$t('مفيش فواتير')" :text="$t('أول بيعة من الكاشير هتظهر هنا.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} فاتورة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <SaleDetail :sale-id="openId" @close="openId = null" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import SaleDetail from '../components/SaleDetail.vue';
import { UiButton, UiInput, UiTable, UiTabs, UiBadge, UiStat, UiPagination, UiEmpty, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { DOC_STATUS, DOC_TONE, PAY_METHODS as PAY } from '../labels';
import { t } from '../../i18n';

/** Each tab is one reading of the day: what sold, what came back, what was cancelled, what is still on hold. */
const VIEWS: Record<string, { kind: string; status: string }> = {
  all: { kind: 'all', status: 'completed' },
  sale: { kind: 'sale', status: 'completed' },
  return: { kind: 'return', status: 'completed' },
  voided: { kind: 'all', status: 'voided' },
  parked: { kind: 'all', status: 'parked' },
};

const f = useQueryState({ view: 'all', q: '', from: '', to: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const totals = ref<any>({ total: 0, qty: 0 });
const limit = 50; const offset = ref(0);
const openId = ref<string | null>(null);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const showProfit = computed(() => can('product.cost') && totals.value.profit !== undefined && totals.value.profit !== null);
const view = computed(() => VIEWS[f.value.view] || VIEWS.all);
const viewTabs = computed(() => [
  { key: 'all', label: t('الكل') },
  { key: 'sale', label: t('مبيعات') },
  { key: 'return', label: t('مرتجعات') },
  { key: 'voided', label: t('ملغية') },
  { key: 'parked', label: t('معلّقة') },
]);
const columns = computed(() => [
  { key: 'code', label: t('الفاتورة') },
  { key: 'register_name', label: t('الفرع/الكاشير') },
  { key: 'lines_count', label: t('الأصناف'), num: true, align: 'end' as const, width: '90px' },
  { key: 'methods', label: t('طريقة الدفع'), width: '180px' },
  { key: 'total', label: t('الإجمالي'), num: true, align: 'end' as const, width: '170px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
]);
const methodsOf = (s: string | null) => (s ? String(s).split(',').filter(Boolean) : []);
const neg = (v: any) => '−' + fmtMoney(v, currency.value);

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/sales' + qs({ ...view.value, q: f.value.q, from: f.value.from, to: f.value.to, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; totals.value = r.totals || { total: 0, qty: 0 };
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function exportCsv() { window.location.href = '/api/v1/sales/export.csv' + qs({ from: f.value.from, to: f.value.to, kind: view.value.kind }); }
watch(() => [f.value.view, f.value.q, f.value.from, f.value.to], () => { offset.value = 0; reload(); });
onMounted(reload);
</script>
