<template>
  <div class="stack lg">
    <PageHeader :title="$t('دفتر حركة المخزون')" :description="$t('كل حركة دخلت أو خرجت، مين عملها وإمتى والرصيد بعدها. السطور دي مابتتعدلش ولا بتتمسح.')">
      <template #actions>
        <UiButton v-if="can('report.export')" icon="download" @click="exportCsv">{{ $t('تصدير Excel') }}</UiButton>
        <UiButton icon="box" @click="$router.push('/stock')">{{ $t('المخزون') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiSelect v-if="warehouses.length > 1" v-model="f.warehouse_id" :options="whOptions" style="max-width:220px" />
          <UiSelect v-model="f.reason" :options="reasonOptions" style="max-width:200px" />
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('اسم الصنف أو رقم المستند')" @enter="reload" />
        </div>
        <div class="hstack">
          <UiInput v-model="f.from" type="date" :aria-label="$t('من تاريخ')" />
          <UiInput v-model="f.to" type="date" :aria-label="$t('إلى تاريخ')" />
        </div>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id">
          <template #cell-at="{ row }"><span class="sm">{{ fmtDate(row.at, true) }}</span></template>
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}<span v-if="row.variant_name" class="t-2"> — {{ row.variant_name }}</span></strong>
              <span class="caption t-3">{{ row.warehouse_name }}<template v-if="row.doc_code"> · <span class="mono ltr">{{ row.doc_code }}</span></template></span>
            </span>
          </template>
          <template #cell-reason="{ row }"><UiBadge :tone="Number(row.qty) > 0 ? 'success' : 'neutral'">{{ REASONS[row.reason] || row.reason }}</UiBadge></template>
          <template #cell-qty="{ row }"><span class="num pm" :class="Number(row.qty) > 0 ? 't-ok' : 't-bad'">{{ fmtSigned(row.qty) }}</span><span class="caption t-3 unit">{{ row.unit_symbol }}</span></template>
          <template #cell-balance_after="{ row }"><span class="num">{{ fmtNum(row.balance_after, 3) }}</span></template>
          <template #cell-value="{ row }"><span class="pm">{{ row.value === null ? '—' : fmtMoney(row.value, currency) }}</span></template>
          <template #cell-actor_label="{ row }"><span class="caption">{{ row.actor_label }}</span></template>
          <template #empty><UiEmpty icon="activity" :title="$t('مفيش حركات')" :text="$t('أول ما تستلم بضاعة أو تعمل تسوية هتلاقي السطور هنا.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} حركة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiBadge, UiPagination, UiEmpty, fmtNum, fmtDate, fmtMoney, fmtSigned, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { MOVE_REASONS as REASONS } from '../labels';
import { t } from '../../i18n';

const f = useQueryState({ warehouse_id: '', variant_id: '', reason: '', q: '', from: '', to: '' });
const meta = ref<any>(null);
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const currency = computed(() => meta.value?.currency || me.value?.tenant.currency || 'EGP');
const showCost = computed(() => !!meta.value?.can.cost);
const warehouses = computed(() => meta.value?.warehouses || []);
const whOptions = computed(() => [{ value: '', label: t('كل المخازن') }, ...warehouses.value.map((w: any) => ({ value: w.id, label: w.name }))]);
const reasonOptions = computed(() => [{ value: '', label: t('كل الأسباب') }, ...Object.entries(REASONS).map(([value, label]) => ({ value, label }))]);
const columns = computed(() => [
  { key: 'at', label: t('التاريخ'), width: '150px' },
  { key: 'name', label: t('الصنف') },
  { key: 'reason', label: t('السبب'), width: '130px' },
  { key: 'qty', label: t('الكمية'), num: true, align: 'end' as const, width: '110px' },
  { key: 'balance_after', label: t('الرصيد بعدها'), num: true, align: 'end' as const, width: '110px' },
  ...(showCost.value ? [{ key: 'value', label: t('القيمة'), num: true, align: 'end' as const, width: '120px' }] : []),
  { key: 'actor_label', label: t('بواسطة'), width: '120px' },
]);
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/inventory/moves' + qs({ ...f.value, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function exportCsv() { window.location.href = '/api/v1/inventory/moves.csv' + qs({ warehouse_id: f.value.warehouse_id, from: f.value.from, to: f.value.to }); }
watch(() => [f.value.warehouse_id, f.value.reason, f.value.from, f.value.to, f.value.q, f.value.variant_id], () => { offset.value = 0; reload(); });
onMounted(async () => {
  try { meta.value = await api.get('/api/v1/inventory/meta'); } catch { /* the ledger still reads without meta */ }
  reload();
});
</script>
